'use strict';

const path = require('node:path');
const express = require('express');
const fund = require('./fund');
const { verifyInitData, signAdminToken, verifyAdminToken, safeEqual } = require('./auth');

const PUBLIC_SETTINGS = ['brand_name', 'support_url', 'community_url', 'withdrawal_note'];

function toCents(value) {
  const n = typeof value === 'string' ? Number(value.replace(/[,$\s]/g, '')) : Number(value);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function cleanText(v, max = 200) {
  if (v == null) return '';
  return String(v).trim().slice(0, max);
}

function getSettings(db) {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  try {
    out.deposit_options = JSON.parse(out.deposit_options || '[]');
  } catch {
    out.deposit_options = [];
  }
  return out;
}

function createApp({ db, botToken, adminPassword, sessionSecret, devMode = false }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  // ---------- Customer auth (Telegram) ----------
  const findUser = db.prepare('SELECT * FROM users WHERE tg_id = ?');
  const updateUser = db.prepare('UPDATE users SET username=?, first_name=?, last_name=? WHERE id=?');
  const insertUser = db.prepare('INSERT INTO users (tg_id, username, first_name, last_name) VALUES (?, ?, ?, ?) RETURNING *');
  function upsertUser(tgId, username, firstName, lastName) {
    const existing = findUser.get(tgId);
    if (!existing) return insertUser.get(tgId, username, firstName, lastName);
    updateUser.run(username, firstName, lastName, existing.id);
    return { ...existing, username, first_name: firstName, last_name: lastName };
  }

  function customer(req, res, next) {
    let tgUser = verifyInitData(req.get('X-Telegram-Init-Data'), botToken);
    if (!tgUser && devMode && req.get('X-Dev-User')) {
      tgUser = { id: cleanText(req.get('X-Dev-User'), 20), first_name: 'Test', username: 'test_user' };
    }
    if (!tgUser) return res.status(401).json({ error: 'Please open this app from Telegram.' });
    req.user = upsertUser(String(tgUser.id), tgUser.username || null, tgUser.first_name || null, tgUser.last_name || null);
    next();
  }

  // ---------- Admin auth ----------
  function admin(req, res, next) {
    const auth = req.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!verifyAdminToken(token, sessionSecret)) return res.status(401).json({ error: 'Please log in again.' });
    next();
  }

  // ---------- Public ----------
  app.get('/api/public', (req, res) => {
    const s = getSettings(db);
    const pub = {};
    for (const k of PUBLIC_SETTINGS) pub[k] = s[k];
    res.json({ settings: pub, performance: fund.performance(db) });
  });

  // ---------- Customer API ----------
  app.get('/api/me', customer, (req, res) => {
    const u = req.user;
    const s = getSettings(db);
    const pub = {};
    for (const k of PUBLIC_SETTINGS) pub[k] = s[k];
    res.json({
      user: { id: u.id, tgId: u.tg_id, username: u.username, firstName: u.first_name, lastName: u.last_name, joinedAt: u.created_at },
      summary: fund.userSummary(db, u.id),
      performance: fund.performance(db),
      depositOptions: s.deposit_options.filter((o) => o.address),
      settings: pub,
    });
  });

  app.get('/api/me/activity', customer, (req, res) => {
    const deposits = db.prepare(`SELECT id, 'deposit' AS kind, asset, network, amount_cents, confirmed_amount_cents, tx_hash, status, admin_note, created_at, decided_at
      FROM deposit_requests WHERE user_id = ?`).all(req.user.id);
    const withdrawals = db.prepare(`SELECT id, 'withdrawal' AS kind, asset, network, address, amount_cents, paid_cents, tx_hash, status, admin_note, created_at, decided_at
      FROM withdrawal_requests WHERE user_id = ?`).all(req.user.id);
    const items = [...deposits, ...withdrawals].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    res.json({ items });
  });

  app.post('/api/deposits', customer, (req, res) => {
    const s = getSettings(db);
    const asset = cleanText(req.body.asset, 20);
    const network = cleanText(req.body.network, 30);
    const opt = s.deposit_options.find((o) => o.asset === asset && o.network === network && o.address);
    if (!opt) return res.status(400).json({ error: 'Please choose one of the listed deposit methods.' });
    const amountCents = toCents(req.body.amount);
    if (!Number.isInteger(amountCents) || amountCents <= 0) return res.status(400).json({ error: 'Enter the USD value you sent.' });
    const txHash = cleanText(req.body.txHash, 200);
    if (!txHash) return res.status(400).json({ error: 'Paste the transaction ID so we can find your transfer.' });
    const r = db.prepare('INSERT INTO deposit_requests (user_id, asset, network, amount_cents, tx_hash) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, asset, network, amountCents, txHash);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  app.post('/api/withdrawals', customer, (req, res) => {
    const asset = cleanText(req.body.asset, 20);
    const network = cleanText(req.body.network, 30);
    const address = cleanText(req.body.address, 200);
    if (!asset || !network || !address) return res.status(400).json({ error: 'Choose a coin, a network and paste your wallet address.' });
    const all = req.body.all === true;
    const amountCents = all ? null : toCents(req.body.amount);
    if (!all && (!Number.isInteger(amountCents) || amountCents <= 0)) return res.status(400).json({ error: 'Enter an amount.' });
    const summary = fund.userSummary(db, req.user.id);
    if (summary.pendingWithdrawals > 0) return res.status(400).json({ error: 'You already have a withdrawal in progress.' });
    if (summary.balanceCents <= 0) return res.status(400).json({ error: 'You have no balance to withdraw.' });
    if (!all && amountCents > summary.balanceCents) return res.status(400).json({ error: 'That is more than your current balance.' });
    const r = db.prepare('INSERT INTO withdrawal_requests (user_id, amount_cents, asset, network, address) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, amountCents, asset, network, address);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  // ---------- Admin API ----------
  const loginAttempts = new Map();
  app.post('/api/admin/login', (req, res) => {
    const ip = req.ip;
    const now = Date.now();
    const a = loginAttempts.get(ip) || { n: 0, until: 0 };
    if (a.until > now) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    if (!adminPassword || !safeEqual(req.body.password || '', adminPassword)) {
      a.n += 1;
      if (a.n >= 5) { a.until = now + 5 * 60 * 1000; a.n = 0; }
      loginAttempts.set(ip, a);
      return res.status(401).json({ error: 'Wrong password.' });
    }
    loginAttempts.delete(ip);
    res.json({ token: signAdminToken(sessionSecret) });
  });

  app.get('/api/admin/overview', admin, (req, res) => {
    const state = fund.fundState(db);
    const pendingDeposits = db.prepare(`SELECT d.*, u.tg_id, u.username, u.first_name FROM deposit_requests d JOIN users u ON u.id = d.user_id
      WHERE d.status='pending' ORDER BY d.id`).all();
    const pendingWithdrawals = db.prepare(`SELECT w.*, u.tg_id, u.username, u.first_name FROM withdrawal_requests w JOIN users u ON u.id = w.user_id
      WHERE w.status='pending' ORDER BY w.id`).all();
    for (const w of pendingWithdrawals) w.balance_cents = fund.userSummary(db, w.user_id).balanceCents;
    const customers = db.prepare('SELECT id, tg_id, username, first_name, last_name, created_at FROM users ORDER BY id DESC').all()
      .map((u) => ({ ...u, ...fund.userSummary(db, u.id) }));
    const ledger = db.prepare('SELECT * FROM ledger ORDER BY id DESC LIMIT 100').all();
    res.json({ state, pendingDeposits, pendingWithdrawals, customers, ledger, settings: getSettings(db), performance: fund.performance(db) });
  });

  app.post('/api/admin/valuation', admin, (req, res) => {
    const cents = toCents(req.body.value);
    fund.recordValuation(db, cents, cleanText(req.body.note, 300) || null);
    res.json({ ok: true, state: fund.fundState(db) });
  });

  app.post('/api/admin/deposits/:id/confirm', admin, (req, res) => {
    fund.confirmDeposit(db, Number(req.params.id), toCents(req.body.amount), cleanText(req.body.note, 300));
    res.json({ ok: true });
  });

  app.post('/api/admin/deposits/:id/reject', admin, (req, res) => {
    fund.rejectRequest(db, 'deposit_requests', Number(req.params.id), cleanText(req.body.note, 300));
    res.json({ ok: true });
  });

  app.post('/api/admin/withdrawals/:id/pay', admin, (req, res) => {
    fund.payWithdrawal(db, Number(req.params.id), cleanText(req.body.txHash, 200), cleanText(req.body.note, 300));
    res.json({ ok: true });
  });

  app.post('/api/admin/withdrawals/:id/reject', admin, (req, res) => {
    fund.rejectRequest(db, 'withdrawal_requests', Number(req.params.id), cleanText(req.body.note, 300));
    res.json({ ok: true });
  });

  app.put('/api/admin/settings', admin, (req, res) => {
    const b = req.body || {};
    const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const k of ['brand_name', 'support_url', 'community_url', 'withdrawal_note']) {
      if (b[k] !== undefined) {
        const v = cleanText(b[k], 500);
        if ((k === 'support_url' || k === 'community_url') && v && !/^https:\/\//i.test(v)) {
          return res.status(400).json({ error: 'Links must start with https://' });
        }
        set.run(k, v);
      }
    }
    if (Array.isArray(b.deposit_options)) {
      const opts = b.deposit_options.slice(0, 20).map((o) => ({
        asset: cleanText(o.asset, 20), network: cleanText(o.network, 30), address: cleanText(o.address, 200),
      })).filter((o) => o.asset && o.network);
      set.run('deposit_options', JSON.stringify(opts));
    }
    res.json({ ok: true, settings: getSettings(db) });
  });

  // ---------- Static pages ----------
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

  app.use((err, req, res, next) => {
    if (err instanceof fund.FundError) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
}

module.exports = { createApp, toCents };
