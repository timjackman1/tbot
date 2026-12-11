'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { verifyInitData } = require('../src/auth');

const BOT = '12345:TEST';

function makeInitData(user, botToken = BOT, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'q', user: JSON.stringify(user) });
  const dcs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

test('initData verification', () => {
  const good = makeInitData({ id: 42, first_name: 'A' });
  assert.strictEqual(verifyInitData(good, BOT).id, 42);
  assert.strictEqual(verifyInitData(good, '999:OTHER'), null);
  assert.strictEqual(verifyInitData(good.replace('42', '43'), BOT), null);
  assert.strictEqual(verifyInitData(makeInitData({ id: 1 }, BOT, 1000), BOT), null);
});

test('full flow over HTTP', async (t) => {
  const db = openDb(':memory:');
  const app = createApp({ db, botToken: BOT, adminPassword: 'pw', sessionSecret: 's3cret' });
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const cust = { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': makeInitData({ id: 7, first_name: 'Sam' }) };
  const call = async (path, opts = {}) => {
    const r = await fetch(base + path, opts);
    return { status: r.status, body: await r.json() };
  };

  assert.strictEqual((await call('/api/me')).status, 401);
  assert.strictEqual((await call('/api/admin/overview')).status, 401);
  assert.strictEqual((await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"no"}' })).status, 401);
  const { body: { token } } = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"pw"}' });
  const adm = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  // No addresses configured yet: deposit refused.
  let r = await call('/api/deposits', { method: 'POST', headers: cust, body: JSON.stringify({ asset: 'USDT', network: 'TRC20', amount: '100', txHash: 'abc' }) });
  assert.strictEqual(r.status, 400);

  r = await call('/api/admin/settings', { method: 'PUT', headers: adm, body: JSON.stringify({ deposit_options: [{ asset: 'USDT', network: 'TRC20', address: 'TXYZ' }] }) });
  assert.strictEqual(r.status, 200);
  r = await call('/api/admin/settings', { method: 'PUT', headers: adm, body: JSON.stringify({ support_url: 'javascript:alert(1)' }) });
  assert.strictEqual(r.status, 400);

  r = await call('/api/deposits', { method: 'POST', headers: cust, body: JSON.stringify({ asset: 'USDT', network: 'TRC20', amount: '1,000', txHash: 'abc' }) });
  assert.strictEqual(r.status, 201);
  const depId = r.body.id;

  r = await call('/api/me', { headers: cust });
  assert.strictEqual(r.body.summary.balanceCents, 0);
  assert.strictEqual(r.body.summary.pendingDepositCents, 100000);

  r = await call(`/api/admin/deposits/${depId}/confirm`, { method: 'POST', headers: adm, body: JSON.stringify({ amount: '1000' }) });
  assert.strictEqual(r.status, 200);
  r = await call('/api/admin/valuation', { method: 'POST', headers: adm, body: JSON.stringify({ value: '1050' }) });
  assert.strictEqual(r.status, 200);

  r = await call('/api/me', { headers: cust });
  assert.strictEqual(r.body.summary.balanceCents, 105000);
  assert.strictEqual(r.body.summary.pnlCents, 5000);

  r = await call('/api/withdrawals', { method: 'POST', headers: cust, body: JSON.stringify({ amount: '2000', asset: 'USDT', network: 'TRC20', address: 'T1' }) });
  assert.strictEqual(r.status, 400);
  r = await call('/api/withdrawals', { method: 'POST', headers: cust, body: JSON.stringify({ amount: '50', asset: 'USDT', network: 'TRC20', address: 'T1' }) });
  assert.strictEqual(r.status, 201);
  r = await call(`/api/admin/withdrawals/${r.body.id}/pay`, { method: 'POST', headers: adm, body: JSON.stringify({ txHash: 'out' }) });
  assert.strictEqual(r.status, 200);

  r = await call('/api/me', { headers: cust });
  assert.strictEqual(r.body.summary.balanceCents, 100000);
  r = await call('/api/me/activity', { headers: cust });
  assert.strictEqual(r.body.items.length, 2);
  r = await call('/api/admin/overview', { headers: adm });
  assert.strictEqual(r.body.customers.length, 1);
  assert.strictEqual(r.body.ledger.length, 3);
});
