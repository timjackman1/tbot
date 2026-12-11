'use strict';

(() => {
  const tg = window.Telegram && window.Telegram.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#f5f7fa'); tg.setBackgroundColor('#f5f7fa'); } catch {}
  }
  const initData = (tg && tg.initData) || '';
  // Local testing only: open /?dev=1001 with DEV_MODE=1 on the server.
  const devUser = new URLSearchParams(location.search).get('dev');

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (cents) => (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signedUsd = (cents) => (cents > 0 ? '+' : '') + usd(cents);
  const pct = (n) => (n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(2) + '%');
  const cls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
  const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const dateTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

  let state = null;

  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (initData) headers['X-Telegram-Init-Data'] = initData;
    else if (devUser) headers['X-Dev-User'] = devUser;
    const res = await fetch(path, { ...opts, headers });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Something went wrong');
    return body;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2200);
  }

  function haptic(type = 'light') {
    try { tg && tg.HapticFeedback.impactOccurred(type); } catch {}
  }

  // ---------- Navigation ----------
  function go(view, tab) {
    $$('[data-view]').forEach((el) => el.classList.toggle('hidden', el.dataset.view !== view));
    $$('.nav button').forEach((b) => b.classList.toggle('active', b.dataset.go === view));
    $$('.sheet-bg').forEach((s) => s.classList.remove('open'));
    if (tab) setWalletTab(tab);
    if (view === 'activity') loadActivity();
    window.scrollTo(0, 0);
  }

  function setWalletTab(tab) {
    $$('[data-wtab]').forEach((b) => b.classList.toggle('active', b.dataset.wtab === tab));
    $$('[data-wpanel]').forEach((p) => p.classList.toggle('hidden', p.dataset.wpanel !== tab));
  }

  function openLink(url) {
    if (!url) return toast('Coming soon');
    if (tg && /^https:\/\/t\.me\//i.test(url)) tg.openTelegramLink(url);
    else if (tg) tg.openLink(url);
    else window.open(url, '_blank', 'noopener');
  }

  document.addEventListener('click', (e) => {
    const goEl = e.target.closest('[data-go]');
    if (goEl) { e.preventDefault(); haptic(); return go(goEl.dataset.go, goEl.dataset.tab); }
    const wtab = e.target.closest('[data-wtab]');
    if (wtab) return setWalletTab(wtab.dataset.wtab);
    const sheet = e.target.closest('[data-sheet]');
    if (sheet) return $('#sheet-' + sheet.dataset.sheet).classList.add('open');
    if (e.target.closest('[data-close]') || e.target.classList.contains('sheet-bg')) {
      return $$('.sheet-bg').forEach((s) => s.classList.remove('open'));
    }
    const open = e.target.closest('[data-open]');
    if (open && state) return openLink(open.dataset.open === 'support' ? state.settings.support_url : state.settings.community_url);
  });

  // ---------- Rendering ----------
  function renderChart(points) {
    if (points.length < 2) return '';
    const w = 320, h = 140, pad = 8;
    const ps = points.map((p) => p.p);
    const min = Math.min(...ps), max = Math.max(...ps);
    const range = max - min || max * 0.01 || 1;
    const x = (i) => pad + (i / (points.length - 1)) * (w - pad * 2);
    const y = (v) => h - pad - ((v - min) / range) * (h - pad * 2);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.p).toFixed(1)}`).join(' ');
    const area = `${line} L${x(points.length - 1).toFixed(1)},${h} L${x(0).toFixed(1)},${h} Z`;
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Unit price history">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2563eb" stop-opacity=".18"/><stop offset="1" stop-color="#2563eb" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#g)"/><path d="${line}" fill="none" stroke="#2563eb" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
  }

  function renderPerformance(perf) {
    const body = $('#perf-body');
    if (!perf.points.length) {
      body.innerHTML = '<div class="empty">No results yet. Performance will appear here after the first valuation.</div>';
      $('#perf-since').textContent = '';
      return;
    }
    $('#perf-since').textContent = 'Since ' + date(perf.since);
    const r = perf.returns;
    body.innerHTML = renderChart(perf.points) + `
      <div class="returns">
        <div><div class="k">7 days</div><div class="v ${cls(r.d7)}">${pct(r.d7)}</div></div>
        <div><div class="k">30 days</div><div class="v ${cls(r.d30)}">${pct(r.d30)}</div></div>
        <div><div class="k">All time</div><div class="v ${cls(r.all)}">${pct(r.all)}</div></div>
      </div>`;
  }

  function fillMethods(select, options) {
    select.innerHTML = options.map((o, i) => `<option value="${i}">${esc(o.asset)} · ${esc(o.network)}</option>`).join('');
  }

  function render() {
    const { user, summary: s, settings } = state;
    $$('[data-brand]').forEach((el) => (el.textContent = settings.brand_name || 'Clearline'));
    document.title = settings.brand_name || 'Clearline';
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || 'Profile';
    $('#chip-name').textContent = user.firstName || 'Profile';
    $('#avatar').textContent = (name[0] || '·').toUpperCase();

    const funded = s.balanceCents > 0;
    const pending = s.pendingDepositCents > 0;
    $('#status-dot').className = 'dot ' + (funded ? 'on' : pending ? 'wait' : '');
    $('#status-text').textContent = funded ? 'Account active' : pending ? 'Deposit being checked' : 'Not funded yet';

    $('#balance').textContent = usd(s.balanceCents);
    $('#valued-at').textContent = s.valuedAt ? 'Based on account value at ' + dateTime(s.valuedAt) : 'No deposits yet';
    $('#pnl').innerHTML = `<span class="${cls(s.pnlCents)}">${esc(signedUsd(s.pnlCents))}</span>`;
    $('#pnl-pct').innerHTML = `<span class="${cls(s.pnlPercent)}">${esc(pct(s.depositedCents ? s.pnlPercent : 0))}</span>`;
    $('#deposited').textContent = usd(s.depositedCents);
    $('#withdrawn').textContent = usd(s.withdrawnCents);

    const notes = [];
    if (pending) notes.push(`${usd(s.pendingDepositCents)} deposit waiting for confirmation.`);
    if (s.pendingWithdrawals) notes.push('Your withdrawal request is being processed.');
    $('#pending-note').textContent = notes.join(' ');
    $('#pending-note').classList.toggle('hidden', !notes.length);

    renderPerformance(state.performance);

    // Wallet
    const opts = state.depositOptions;
    $('#deposit-empty').classList.toggle('hidden', opts.length > 0);
    $('#deposit-form').classList.toggle('hidden', opts.length === 0);
    fillMethods($('#dep-method'), opts);
    updateDepositAddress();
    fillMethods($('#wd-method'), opts.length ? opts : [{ asset: 'USDT', network: 'TRC20' }]);
    $('#wd-balance').textContent = usd(s.balanceCents);
    $('#wd-note').textContent = settings.withdrawal_note || '';

    // Profile
    $('#p-name').textContent = name;
    $('#p-username').textContent = user.username ? '@' + user.username : '—';
    $('#p-id').textContent = '#' + user.id;
    $('#p-joined').textContent = date(user.joinedAt);
    $('#p-balance').textContent = usd(s.balanceCents);
    $('#p-units').textContent = s.units.toLocaleString('en-US', { maximumFractionDigits: 4 });
    $('#p-price').textContent = '$' + s.unitPrice.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
    $('#p-net').textContent = usd(s.netInvestedCents);
  }

  function updateDepositAddress() {
    const o = state && state.depositOptions[Number($('#dep-method').value)];
    $('#dep-address').textContent = o ? o.address : '—';
  }

  async function loadActivity() {
    const list = $('#activity-list');
    list.innerHTML = '<li class="muted">Loading…</li>';
    try {
      const { items } = await api('/api/me/activity');
      if (!items.length) { list.innerHTML = '<li class="muted">No activity yet.</li>'; return; }
      list.innerHTML = items.map((it) => {
        const isDep = it.kind === 'deposit';
        const amount = isDep ? (it.confirmed_amount_cents ?? it.amount_cents) : (it.paid_cents ?? it.amount_cents);
        const amountText = amount == null ? 'Full balance' : (isDep ? '+' : '-') + usd(amount);
        return `<li>
          <div><b>${isDep ? 'Deposit' : 'Withdrawal'}</b> <span class="badge ${esc(it.status)}">${esc(it.status)}</span>
            <div class="tiny muted">${esc(it.asset)} · ${esc(it.network)} · ${esc(dateTime(it.created_at))}</div>
            ${it.admin_note ? `<div class="tiny muted">${esc(it.admin_note)}</div>` : ''}</div>
          <b>${esc(amountText)}</b></li>`;
      }).join('');
    } catch (err) {
      list.innerHTML = `<li class="muted">${esc(err.message)}</li>`;
    }
  }

  // ---------- Forms ----------
  $('#dep-method').addEventListener('change', updateDepositAddress);
  $('#copy-addr').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#dep-address').textContent); toast('Address copied'); } catch { toast('Copy failed. Press and hold to copy.'); }
  });

  $('#deposit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#dep-error');
    err.textContent = '';
    if (!$('#dep-risk').checked) { err.textContent = 'Please confirm you understand the risks.'; return; }
    const o = state.depositOptions[Number($('#dep-method').value)];
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      await api('/api/deposits', { method: 'POST', body: JSON.stringify({ asset: o.asset, network: o.network, amount: $('#dep-amount').value, txHash: $('#dep-tx').value }) });
      e.target.reset();
      haptic('medium');
      toast('Thanks! We’ll confirm your deposit shortly.');
      await load();
      go('activity');
    } catch (ex) {
      err.textContent = ex.message;
    } finally { if (btn) btn.disabled = false; }
  });

  $('#wd-all').addEventListener('change', (e) => { $('#wd-amount').disabled = e.target.checked; });

  $('#withdraw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#wd-error');
    err.textContent = '';
    const opts = state.depositOptions.length ? state.depositOptions : [{ asset: 'USDT', network: 'TRC20' }];
    const o = opts[Number($('#wd-method').value)];
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      await api('/api/withdrawals', { method: 'POST', body: JSON.stringify({
        all: $('#wd-all').checked, amount: $('#wd-amount').value, asset: o.asset, network: o.network, address: $('#wd-address').value,
      }) });
      e.target.reset();
      $('#wd-amount').disabled = false;
      toast('Withdrawal requested');
      await load();
      go('activity');
    } catch (ex) {
      err.textContent = ex.message;
    } finally { if (btn) btn.disabled = false; }
  });

  async function load() {
    try {
      state = await api('/api/me');
      render();
    } catch (err) {
      $('#status-text').textContent = err.message;
      try {
        const pub = await api('/api/public');
        renderPerformance(pub.performance);
      } catch {}
    }
  }

  load();
})();
