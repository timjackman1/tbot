'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../src/db');
const fund = require('../src/fund');

function setup() {
  const db = openDb(':memory:');
  const a = db.prepare("INSERT INTO users (tg_id) VALUES ('1') RETURNING id").get().id;
  const b = db.prepare("INSERT INTO users (tg_id) VALUES ('2') RETURNING id").get().id;
  const dep = (user, cents) => Number(db.prepare("INSERT INTO deposit_requests (user_id, asset, network, amount_cents, tx_hash) VALUES (?, 'USDT', 'TRC20', ?, 'x')").run(user, cents).lastInsertRowid);
  const wd = (user, cents) => Number(db.prepare("INSERT INTO withdrawal_requests (user_id, amount_cents, asset, network, address) VALUES (?, ?, 'USDT', 'TRC20', 'addr')").run(user, cents).lastInsertRowid);
  return { db, a, b, dep, wd };
}

test('new account shows zero and nothing invented', () => {
  const { db, a } = setup();
  const s = fund.userSummary(db, a);
  assert.strictEqual(s.balanceCents, 0);
  assert.strictEqual(s.pnlCents, 0);
  assert.deepStrictEqual(fund.performance(db).points, []);
});

test('pending deposits do not count toward balance', () => {
  const { db, a, dep } = setup();
  dep(a, 50000);
  const s = fund.userSummary(db, a);
  assert.strictEqual(s.balanceCents, 0);
  assert.strictEqual(s.pendingDepositCents, 50000);
});

test('gains and losses are shared in proportion', () => {
  const { db, a, b, dep } = setup();
  fund.confirmDeposit(db, dep(a, 100000), 100000); // A: $1,000
  fund.confirmDeposit(db, dep(b, 300000), 300000); // B: $3,000
  fund.recordValuation(db, 440000); // account up 10%
  assert.strictEqual(fund.userSummary(db, a).balanceCents, 110000);
  assert.strictEqual(fund.userSummary(db, b).balanceCents, 330000);
  assert.strictEqual(fund.userSummary(db, a).pnlCents, 10000);
  fund.recordValuation(db, 360000); // account down to -10% overall
  assert.strictEqual(fund.userSummary(db, a).balanceCents, 90000);
  assert.strictEqual(fund.userSummary(db, a).pnlCents, -10000);
  assert.ok(Math.abs(fund.performance(db).returns.all - -10) < 1e-9);
});

test('late depositor buys at the current price and does not get earlier gains', () => {
  const { db, a, b, dep } = setup();
  fund.confirmDeposit(db, dep(a, 100000), 100000);
  fund.recordValuation(db, 120000); // +20%
  fund.confirmDeposit(db, dep(b, 120000), 120000);
  assert.strictEqual(fund.userSummary(db, b).balanceCents, 120000);
  assert.strictEqual(fund.userSummary(db, b).pnlCents, 0);
  assert.strictEqual(fund.userSummary(db, a).balanceCents, 120000);
});

test('confirmed amount is what was actually received', () => {
  const { db, a, dep } = setup();
  fund.confirmDeposit(db, dep(a, 100000), 99000);
  assert.strictEqual(fund.userSummary(db, a).balanceCents, 99000);
});

test('withdrawals reduce balance and cannot exceed it', () => {
  const { db, a, b, dep, wd } = setup();
  fund.confirmDeposit(db, dep(a, 100000), 100000);
  fund.confirmDeposit(db, dep(b, 100000), 100000);
  fund.recordValuation(db, 180000); // -10%
  assert.throws(() => fund.payWithdrawal(db, wd(a, 95000)), /less than/);
  fund.payWithdrawal(db, wd(a, 40000), 'tx');
  assert.strictEqual(fund.userSummary(db, a).balanceCents, 50000);
  assert.strictEqual(fund.userSummary(db, b).balanceCents, 90000);
  assert.strictEqual(fund.fundState(db).valueCents, 140000);
});

test('withdraw everything empties the account exactly', () => {
  const { db, a, dep } = setup();
  fund.confirmDeposit(db, dep(a, 100000), 100000);
  fund.recordValuation(db, 105000);
  const id = Number(db.prepare("INSERT INTO withdrawal_requests (user_id, amount_cents, asset, network, address) VALUES (?, NULL, 'USDT', 'TRC20', 'addr')").run(a).lastInsertRowid);
  fund.payWithdrawal(db, id);
  const s = fund.userSummary(db, a);
  assert.strictEqual(s.balanceCents, 0);
  assert.strictEqual(s.withdrawnCents, 105000);
  assert.strictEqual(s.pnlCents, 5000);
});

test('requests cannot be handled twice', () => {
  const { db, a, dep } = setup();
  const id = dep(a, 1000);
  fund.confirmDeposit(db, id, 1000);
  assert.throws(() => fund.confirmDeposit(db, id, 1000), /already/);
  assert.throws(() => fund.rejectRequest(db, 'deposit_requests', id), /already/);
});

test('valuation without customers is refused', () => {
  const { db } = setup();
  assert.throws(() => fund.recordValuation(db, 1000), /no customer funds/);
});
