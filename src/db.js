'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_id       TEXT NOT NULL UNIQUE,
  username    TEXT,
  first_name  TEXT,
  last_name   TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- The ledger is the single source of truth for money.
-- Every row records one real event and the fund's state right after it.
--   valuation  : admin records the real total value of the trading account
--   deposit    : a confirmed customer deposit (buys units at the current unit price)
--   withdrawal : a paid customer withdrawal (sells units at the current unit price)
CREATE TABLE IF NOT EXISTS ledger (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  type                    TEXT NOT NULL CHECK (type IN ('valuation','deposit','withdrawal')),
  user_id                 INTEGER REFERENCES users(id),
  amount_cents            INTEGER NOT NULL DEFAULT 0,
  units_delta             REAL NOT NULL DEFAULT 0,
  fund_value_cents_after  INTEGER NOT NULL,
  total_units_after       REAL NOT NULL,
  unit_price_after        REAL NOT NULL,
  note                    TEXT
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id);

CREATE TABLE IF NOT EXISTS deposit_requests (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                 INTEGER NOT NULL REFERENCES users(id),
  asset                   TEXT NOT NULL,
  network                 TEXT NOT NULL,
  amount_cents            INTEGER NOT NULL,
  tx_hash                 TEXT,
  status                  TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  confirmed_amount_cents  INTEGER,
  ledger_id               INTEGER REFERENCES ledger(id),
  admin_note              TEXT,
  created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at              TEXT
);

CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  amount_cents  INTEGER,            -- NULL means "withdraw everything"
  paid_cents    INTEGER,
  asset         TEXT NOT NULL,
  network       TEXT NOT NULL,
  address       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','rejected')),
  tx_hash       TEXT,
  ledger_id     INTEGER REFERENCES ledger(id),
  admin_note    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at    TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
`;

const DEFAULT_SETTINGS = {
  brand_name: 'Clearline',
  support_url: '',
  community_url: '',
  deposit_options: JSON.stringify([
    { asset: 'USDT', network: 'TRC20', address: '' },
    { asset: 'USDT', network: 'ERC20', address: '' },
    { asset: 'BTC', network: 'Bitcoin', address: '' },
  ]),
  withdrawal_note: 'Withdrawals are reviewed by hand and usually paid within 1 to 3 business days.',
};

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insert.run(k, v);
  return db;
}

/** Run fn inside a transaction; roll back on any error. */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDb, tx, DEFAULT_SETTINGS };
