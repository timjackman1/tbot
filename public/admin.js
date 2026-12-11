'use strict';

(() => {
  const $ = (s, root = document) => root.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (cents) => (cents == null ? 'Full balance' : (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const who = (r) => esc(r.first_name || '') + (r.username ? ` <span class="muted">@${esc(r.username)}</span>` : '') + ` <span class="muted">#${esc(r.user_id ?? r.id)}</span>`;

  let token = sessionStorage.getItem('adminToken') || '';
  let data = null;

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2400);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/api/admin/login') { logout(); throw new Error(body.error || 'Please log in'); }
    if (!res.ok) throw new Error(body.error || 'Something went wrong');
    return body;
  }

  function logout() {
    token = '';
    sessionStorage.removeItem('adminToken');
    $('#panel').classList.add('hidden');
    $('#login').classList.remove('hidden');
  }

  $('#logout').addEventListener('click', logout);

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#pw').value }) });
      token = r.token;
      sessionStorage.setItem('adminToken', token);
      $('#pw').value = '';
      await load();
    } catch (err) {
      $('#login-error').textContent = err.message;
    }
  });

  function renderOptions(opts) {
    $('#opts').innerHTML = opts.map((o) => `
      <div class="opt-row">
        <input data-k="asset" value="${esc(o.asset)}" placeholder="USDT" />
        <input data-k="network" value="${esc(o.network)}" placeholder="TRC20" />
        <input data-k="address" value="${esc(o.address)}" placeholder="Your wallet address" class="mono" />
        <button type="button" data-remove title="Remove">×</button>
      </div>`).join('');
  }

  function render() {
    const { state, performance, pendingDeposits, pendingWithdrawals, customers, ledger, settings } = data;
    $('#brand').textContent = settings.brand_name || 'Clearline';
    $('#m-value').textContent = usd(state.valueCents);
    $('#m-price').textContent = '$' + state.unitPrice.toFixed(4);
    $('#m-units').textContent = state.units.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const all = performance.returns && performance.returns.all;
    $('#m-return').textContent = all == null ? '—' : (all > 0 ? '+' : '') + all.toFixed(2) + '%';
    $('#m-updated').textContent = when(state.updatedAt);

    $('#dep-count').textContent = pendingDeposits.length;
    $('#dep-list').innerHTML = pendingDeposits.length ? pendingDeposits.map((d) => `
      <div class="req" data-dep="${d.id}">
        <div><b>${who(d)}</b></div>
        <div class="small muted">${esc(d.asset)} · ${esc(d.network)} · ${esc(when(d.created_at))}</div>
        <div class="small">Customer says: <b>${usd(d.amount_cents)}</b></div>
        <div class="small mono">${esc(d.tx_hash)}</div>
        <label>Amount actually received (USD)</label>
        <input data-amount value="${(d.amount_cents / 100).toFixed(2)}" inputmode="decimal" />
        <input data-note placeholder="Note to customer (optional)" style="margin-top:6px" />
        <div class="actions"><button class="btn btn-primary" data-act="confirm">Confirm</button><button class="btn btn-ghost" data-act="reject">Reject</button></div>
      </div>`).join('') : '<div class="empty">Nothing waiting.</div>';

    $('#wd-count').textContent = pendingWithdrawals.length;
    $('#wd-list').innerHTML = pendingWithdrawals.length ? pendingWithdrawals.map((w) => `
      <div class="req" data-wd="${w.id}">
        <div><b>${who(w)}</b></div>
        <div class="small muted">${esc(w.asset)} · ${esc(w.network)} · ${esc(when(w.created_at))}</div>
        <div class="small">Requested: <b>${usd(w.amount_cents)}</b> · Current balance: <b>${usd(w.balance_cents)}</b></div>
        <div class="small mono">${esc(w.address)}</div>
        <label>Payout transaction ID (after you send it)</label>
        <input data-tx placeholder="Paste tx hash" />
        <input data-note placeholder="Note to customer (optional)" style="margin-top:6px" />
        <div class="actions"><button class="btn btn-primary" data-act="pay">Mark as paid</button><button class="btn btn-ghost" data-act="reject">Reject</button></div>
      </div>`).join('') : '<div class="empty">Nothing waiting.</div>';

    $('#cust-body').innerHTML = customers.map((c) => `<tr>
      <td>#${c.id}</td><td>${esc([c.first_name, c.last_name].filter(Boolean).join(' '))}</td>
      <td>${c.username ? '@' + esc(c.username) : '<span class="muted">' + esc(c.tg_id) + '</span>'}</td>
      <td class="num">${usd(c.balanceCents)}</td><td class="num">${usd(c.depositedCents)}</td><td class="num">${usd(c.withdrawnCents)}</td>
      <td class="num ${c.pnlCents > 0 ? 'pos' : c.pnlCents < 0 ? 'neg' : ''}">${usd(c.pnlCents)}</td><td>${esc(when(c.created_at))}</td></tr>`).join('')
      || '<tr><td colspan="8" class="muted">No customers yet.</td></tr>';

    $('#ledger-body').innerHTML = ledger.map((l) => `<tr>
      <td>${l.id}</td><td>${esc(when(l.created_at))}</td><td>${esc(l.type)}</td><td>${l.user_id ? '#' + l.user_id : ''}</td>
      <td class="num">${l.type === 'valuation' ? '' : (l.type === 'withdrawal' ? '-' : '+') + usd(l.amount_cents)}</td>
      <td class="num">${usd(l.fund_value_cents_after)}</td><td class="num">$${l.unit_price_after.toFixed(4)}</td><td>${esc(l.note)}</td></tr>`).join('')
      || '<tr><td colspan="8" class="muted">No entries yet.</td></tr>';

    $('#s-brand').value = settings.brand_name || '';
    $('#s-support').value = settings.support_url || '';
    $('#s-community').value = settings.community_url || '';
    $('#s-wdnote').value = settings.withdrawal_note || '';
    renderOptions(settings.deposit_options || []);
  }

  async function load() {
    data = await api('/api/admin/overview');
    $('#login').classList.add('hidden');
    $('#panel').classList.remove('hidden');
    render();
  }

  async function act(fn, okMsg) {
    try { await fn(); toast(okMsg); await load(); } catch (err) { toast(err.message); }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) {
      const dep = btn.closest('[data-dep]');
      const wd = btn.closest('[data-wd]');
      const note = (dep || wd).querySelector('[data-note]').value;
      if (dep) {
        const id = dep.dataset.dep;
        if (btn.dataset.act === 'confirm') {
          const amount = dep.querySelector('[data-amount]').value;
          if (!confirm(`Confirm deposit #${id} for $${amount}? This adds it to the customer's balance.`)) return;
          return act(() => api(`/api/admin/deposits/${id}/confirm`, { method: 'POST', body: JSON.stringify({ amount, note }) }), 'Deposit confirmed');
        }
        if (!confirm(`Reject deposit #${id}?`)) return;
        return act(() => api(`/api/admin/deposits/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) }), 'Deposit rejected');
      }
      if (wd) {
        const id = wd.dataset.wd;
        if (btn.dataset.act === 'pay') {
          const txHash = wd.querySelector('[data-tx]').value;
          if (!txHash && !confirm('No transaction ID entered. Mark as paid anyway?')) return;
          if (!confirm(`Mark withdrawal #${id} as paid? This removes it from the customer's balance.`)) return;
          return act(() => api(`/api/admin/withdrawals/${id}/pay`, { method: 'POST', body: JSON.stringify({ txHash, note }) }), 'Withdrawal marked paid');
        }
        if (!confirm(`Reject withdrawal #${id}?`)) return;
        return act(() => api(`/api/admin/withdrawals/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) }), 'Withdrawal rejected');
      }
    }
    if (e.target.closest('[data-remove]')) e.target.closest('.opt-row').remove();
  });

  $('#add-opt').addEventListener('click', () => {
    $('#opts').insertAdjacentHTML('beforeend', `<div class="opt-row"><input data-k="asset" placeholder="USDT" /><input data-k="network" placeholder="TRC20" /><input data-k="address" placeholder="Your wallet address" class="mono" /><button type="button" data-remove>×</button></div>`);
  });

  $('#valuation-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#val-error').textContent = '';
    const value = $('#val-value').value;
    if (!confirm(`Set the total account value to $${value}? Every customer's balance will update.`)) return;
    try {
      await api('/api/admin/valuation', { method: 'POST', body: JSON.stringify({ value, note: $('#val-note').value }) });
      e.target.reset();
      toast('Valuation saved');
      await load();
    } catch (err) {
      $('#val-error').textContent = err.message;
    }
  });

  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#set-error').textContent = '';
    const deposit_options = [...document.querySelectorAll('.opt-row')].map((row) => ({
      asset: row.querySelector('[data-k=asset]').value,
      network: row.querySelector('[data-k=network]').value,
      address: row.querySelector('[data-k=address]').value,
    }));
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({
        brand_name: $('#s-brand').value, support_url: $('#s-support').value, community_url: $('#s-community').value,
        withdrawal_note: $('#s-wdnote').value, deposit_options,
      }) });
      toast('Settings saved');
      await load();
    } catch (err) {
      $('#set-error').textContent = err.message;
    }
  });

  if (token) load().catch(() => logout());
})();
