'use strict';

/*
 * Fund accounting, done the way real pooled funds do it: with units.
 *
 * - Everyone's money sits in one trading account (the "fund").
 * - The fund is split into units. When a customer deposits, they buy units
 *   at the current unit price. When they withdraw, they sell units back.
 * - When the admin records the real total value of the trading account,
 *   the unit price changes for everyone equally. Gains and losses are shared
 *   in proportion to how many units each person holds.
 *
 * Nothing here ever invents a return. Balances only move when the admin
 * records a real valuation, or a real deposit or withdrawal.
 */

const { tx } = require('./db');

const START_PRICE = 1; // $1.00 per unit when the fund is empty

class FundError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function fundState(db) {
  const row = db
    .prepare('SELECT fund_value_cents_after AS v, total_units_after AS u, unit_price_after AS p, created_at FROM ledger ORDER BY id DESC LIMIT 1')
    .get();
  if (!row) return { valueCents: 0, units: 0, unitPrice: START_PRICE, updatedAt: null };
  return { valueCents: row.v, units: row.u, unitPrice: row.p, updatedAt: row.created_at };
}

function insertLedger(db, { type, userId = null, amountCents = 0, unitsDelta = 0, valueAfter, unitsAfter, priceAfter, note = null }) {
  const r = db
    .prepare(`INSERT INTO ledger (type, user_id, amount_cents, units_delta, fund_value_cents_after, total_units_after, unit_price_after, note)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(type, userId, amountCents, unitsDelta, valueAfter, unitsAfter, priceAfter, note);
  return Number(r.lastInsertRowid);
}

function assertCents(n, label) {
  if (!Number.isInteger(n) || n <= 0) throw new FundError(`${label} must be a positive amount`);
}

/** Admin records the real total value of the trading account (in cents). */
function recordValuation(db, valueCents, note) {
  if (!Number.isInteger(valueCents) || valueCents < 0) throw new FundError('Value must be zero or more');
  return tx(db, () => {
    const s = fundState(db);
    if (s.units === 0) throw new FundError('There are no customer funds yet. Confirm a deposit first.');
    const price = valueCents / 100 / s.units;
    return insertLedger(db, { type: 'valuation', valueAfter: valueCents, unitsAfter: s.units, priceAfter: price, note });
  });
}

function priceForTrade(s) {
  if (s.units === 0) return START_PRICE;
  if (s.unitPrice <= 0) throw new FundError('Unit price is zero. Record a new valuation before moving money.');
  return s.unitPrice;
}

/** Turns a pending deposit request into units, using the amount actually received. */
function confirmDeposit(db, requestId, receivedCents, adminNote) {
  assertCents(receivedCents, 'Received amount');
  return tx(db, () => {
    const req = db.prepare('SELECT * FROM deposit_requests WHERE id = ?').get(requestId);
    if (!req) throw new FundError('Deposit not found');
    if (req.status !== 'pending') throw new FundError('This deposit was already handled');
    const s = fundState(db);
    const price = priceForTrade(s);
    const units = receivedCents / 100 / price;
    const valueAfter = s.valueCents + receivedCents;
    const unitsAfter = s.units + units;
    const ledgerId = insertLedger(db, {
      type: 'deposit', userId: req.user_id, amountCents: receivedCents, unitsDelta: units,
      valueAfter, unitsAfter, priceAfter: price, note: `Deposit #${req.id}`,
    });
    db.prepare(`UPDATE deposit_requests SET status='confirmed', confirmed_amount_cents=?, ledger_id=?, admin_note=?,
                decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`)
      .run(receivedCents, ledgerId, adminNote || null, req.id);
    return ledgerId;
  });
}

function rejectRequest(db, table, requestId, adminNote) {
  const r = db.prepare(`UPDATE ${table} SET status='rejected', admin_note=?, decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                        WHERE id=? AND status='pending'`).run(adminNote || null, requestId);
  if (r.changes === 0) throw new FundError('Request not found or already handled');
}

function userUnits(db, userId) {
  return db.prepare('SELECT COALESCE(SUM(units_delta), 0) AS u FROM ledger WHERE user_id = ?').get(userId).u;
}

/** Marks a withdrawal as paid and sells the matching units at the current price. */
function payWithdrawal(db, requestId, txHash, adminNote) {
  return tx(db, () => {
    const req = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(requestId);
    if (!req) throw new FundError('Withdrawal not found');
    if (req.status !== 'pending') throw new FundError('This withdrawal was already handled');
    const s = fundState(db);
    const price = priceForTrade(s);
    const held = userUnits(db, req.user_id);
    const balanceCents = Math.floor(held * price * 100 + 1e-6);
    let amountCents;
    let units;
    if (req.amount_cents == null) {
      amountCents = balanceCents;
      units = held;
    } else {
      amountCents = req.amount_cents;
      if (amountCents > balanceCents) {
        throw new FundError(`Customer balance is now $${(balanceCents / 100).toFixed(2)}, less than the $${(amountCents / 100).toFixed(2)} requested. Reject it and ask them to request again.`);
      }
      units = Math.min(held, amountCents / 100 / price);
    }
    if (amountCents <= 0) throw new FundError('Nothing to withdraw');
    const unitsAfter = Math.max(0, s.units - units);
    const valueAfter = Math.max(0, s.valueCents - amountCents);
    const priceAfter = unitsAfter > 1e-9 ? valueAfter / 100 / unitsAfter : START_PRICE;
    const ledgerId = insertLedger(db, {
      type: 'withdrawal', userId: req.user_id, amountCents, unitsDelta: -units,
      valueAfter, unitsAfter: unitsAfter > 1e-9 ? unitsAfter : 0, priceAfter: unitsAfter > 1e-9 ? priceAfter : price,
      note: `Withdrawal #${req.id}`,
    });
    db.prepare(`UPDATE withdrawal_requests SET status='paid', paid_cents=?, tx_hash=?, ledger_id=?, admin_note=?,
                decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`)
      .run(amountCents, txHash || null, ledgerId, adminNote || null, req.id);
    return ledgerId;
  });
}

/** Everything a customer sees about their own money, all derived from the ledger. */
function userSummary(db, userId) {
  const s = fundState(db);
  const units = userUnits(db, userId);
  const sums = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN type='deposit' THEN amount_cents END), 0) AS dep,
      COALESCE(SUM(CASE WHEN type='withdrawal' THEN amount_cents END), 0) AS wd
    FROM ledger WHERE user_id = ?`).get(userId);
  const balanceCents = Math.round(units * s.unitPrice * 100);
  const pnlCents = balanceCents + sums.wd - sums.dep;
  const pending = db.prepare(`SELECT
      (SELECT COALESCE(SUM(amount_cents),0) FROM deposit_requests WHERE user_id=? AND status='pending') AS dep,
      (SELECT COUNT(*) FROM withdrawal_requests WHERE user_id=? AND status='pending') AS wdCount`).get(userId, userId);
  return {
    balanceCents,
    depositedCents: sums.dep,
    withdrawnCents: sums.wd,
    netInvestedCents: sums.dep - sums.wd,
    pnlCents,
    pnlPercent: sums.dep > 0 ? (pnlCents / sums.dep) * 100 : 0,
    units,
    unitPrice: s.unitPrice,
    valuedAt: s.updatedAt,
    pendingDepositCents: pending.dep,
    pendingWithdrawals: pending.wdCount,
  };
}

/** Unit price history, so customers can see how the fund has actually done. */
function performance(db) {
  const rows = db.prepare('SELECT created_at AS t, unit_price_after AS p FROM ledger ORDER BY id').all();
  if (rows.length === 0) return { points: [], returns: {} };
  const last = rows[rows.length - 1];
  const now = Date.parse(last.t);
  const priceAt = (ms) => {
    let p = null;
    for (const r of rows) {
      if (Date.parse(r.t) <= ms) p = r.p;
      else break;
    }
    return p;
  };
  const ret = (from) => (from && from > 0 ? (last.p / from - 1) * 100 : null);
  const day = 86400000;
  return {
    points: rows.map((r) => ({ t: r.t, p: r.p })),
    returns: {
      d7: ret(priceAt(now - 7 * day)),
      d30: ret(priceAt(now - 30 * day)),
      all: ret(START_PRICE),
    },
    since: rows[0].t,
  };
}

module.exports = {
  FundError, fundState, recordValuation, confirmDeposit, payWithdrawal, rejectRequest,
  userUnits, userSummary, performance, START_PRICE,
};
