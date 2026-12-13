/*
 * Mario AI Trader – robot (steg 2): kobling til DIN ordre-server.
 * --------------------------------
 * Telefonen lager en egen nøkkel (kan ikke kopieres ut av telefonen) og signerer
 * hver forespørsel. Serveren godtar bare denne telefonen + PIN-koden din.
 * Kraken-nøkkelen ligger bare på serveren – aldri her.
 * Standard er TØRRKJØRING: ordren sjekkes, men sendes ikke til markedet.
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n, d = 2) => n == null || !isFinite(n) ? '–' : n.toLocaleString('nb-NO', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmt = n => root.Analysis ? root.Analysis.fmt(n) : num(n);
  const time = t => new Date(t * 1000).toLocaleString('nb-NO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const b64u = u8 => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const enc = new TextEncoder();

  // ---------- nøkkel i IndexedDB (privat del kan ikke eksporteres) ----------
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('mario-robot', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('k');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idbGet(k) { const d = await idb(); return new Promise((res, rej) => { const q = d.transaction('k').objectStore('k').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
  async function idbPut(k, v) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('k', 'readwrite'); t.objectStore('k').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }

  const R = { url: '', key: null, status: null, ctx: null, plan: null };

  async function newKey(pin) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
    const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(salt + pin)))].map(x => x.toString(16).padStart(2, '0')).join('');
    const secret = JSON.stringify({ pub, salt, pin: h });
    await idbPut('ordre', { priv: kp.privateKey, pub, secret, laget: Date.now() });
    R.key = await idbGet('ordre');
  }

  // ---------- signert kall til serveren ----------
  async function api(path, body) {
    if (!R.url) throw new Error('Ordre-serveren er ikke satt opp ennå.');
    if (!R.key) throw new Error('Lag ordre-nøkkelen først (Innstillinger → Robot).');
    const text = JSON.stringify(body || {}), tid = Date.now(), id = b64u(crypto.getRandomValues(new Uint8Array(18)));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, R.key.priv, enc.encode(`POST\n${path}\n${tid}\n${id}\n${text}`));
    const r = await fetch(R.url.replace(/\/$/, '') + path, {
      method: 'POST', body: text, cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Tid': String(tid), 'X-Id': id, 'X-Sign': b64u(sig) },
    });
    const j = await r.json().catch(() => ({ feil: 'HTTP ' + r.status }));
    if (r.status === 401) throw new Error(j.feil || 'Ikke godkjent');
    return j;
  }

  const live = () => R.status && R.status.modus === 'ekte';
  const modusTag = m => m === 'ekte' ? '<span class="rb-tag ekte">EKTE</span>' : '<span class="rb-tag dry">TØRRKJØRING</span>';

  // ---------- Innstillinger-kortet ----------
  function renderCard() {
    const el = $('rb-status'); if (!el) return;
    const harKey = !!R.key, S = R.status;
    $('rb-setup').hidden = harKey;
    $('rb-keybox').hidden = !harKey || !!(S && !S.feil);
    $('rb-ctrl').hidden = !(S && !S.feil);
    if (!(S && !S.feil)) $('rb-ovelse').hidden = true;
    if (harKey) $('rb-secret').value = R.key.secret;
    let t;
    if (!harKey) t = 'Steg 1: velg en PIN-kode og lag ordre-nøkkelen for denne telefonen.';
    else if (!R.url) t = 'Steg 2: legg ordre-nøkkelen inn som secret <code>ORDRE_NOKKEL</code> på GitHub, og kjør «Ordre-server». Se README.';
    else if (!S) t = 'Kobler til serveren…';
    else if (S.feil) t = `<span class="dn">Serveren svarte: ${esc(S.feil)}</span> Har du lagt inn ORDRE_NOKKEL og kjørt «Ordre-server» på nytt?`;
    else {
      t = `${modusTag(S.modus)} ${S.stoppet && S.stoppet.on ? `<b class="dn">Stoppet</b> – ${esc(S.stoppet.grunn || '')}` : '<b class="up">Klar</b>'}<br>`
        + (S.kraken ? `Kraken koblet til ✓${S.saldo != null ? ` · saldo ${num(S.saldo)} €` : ''}${S.saldoFeil ? ` · <span class="dn">${esc(S.saldoFeil)}</span>` : ''}` : `Kraken-nøkkel ikke lagt inn – tørrkjøring med simulert saldo ${num(S.grenser.simSaldo, 0)} €.`)
        + `<br><span class="muted small">Grenser: maks ${num(S.grenser.maksEur, 0)} € per handel · maks ${num(S.grenser.risiko, 0)} % risiko · maks ${S.grenser.maksApne} åpne · stopper etter ${S.grenser.stoppEtterTap} tap på rad.</span>`;
      $('rb-ovelse').hidden = S.modus === 'ekte';
      $('rb-stop').hidden = !!(S.stoppet && S.stoppet.on);
      $('rb-start').hidden = !(S.stoppet && S.stoppet.on);
    }
    el.innerHTML = t;
    renderTrades();
    if (R.ctx) R.ctx.onChange();
  }

  // ---------- handler i Journal ----------
  function renderTrades() {
    const box = $('rb-trades'); if (!box) return;
    const card = $('robot-journal');
    const S = R.status, list = (S && S.handler) || [];
    card.dataset.off = R.key && R.url ? '0' : '1';
    if (R.ctx && R.ctx.view() === 'journal') card.hidden = card.dataset.off === '1';
    if (!S || S.feil) { box.innerHTML = '<p class="muted small">Ingen kontakt med ordre-serveren.</p>'; return; }
    const done = list.filter(h => h.status === 'lukket' && !h.ovelse);
    const sum = done.reduce((s, h) => s + (h.pnl || 0), 0), sumR = done.reduce((s, h) => s + (h.R || 0), 0);
    $('rb-sum').innerHTML = done.length ? `${done.length} lukket · <b class="${sum >= 0 ? 'up' : 'dn'}">${sum >= 0 ? '+' : ''}${num(sum)} €</b> · ${sumR >= 0 ? '+' : ''}${num(sumR, 1)} R` : '';
    box.innerHTML = list.length ? list.map(h => {
      const open = h.status !== 'lukket';
      return `<details class="rb-h ${open ? 'open' : h.pnl >= 0 ? 'win' : 'loss'}">
        <summary><span class="tag BUY">BUY</span> <b>${esc(h.coin)}</b> ${modusTag(h.modus)}${h.ovelse ? ' <span class="rb-tag ovelse">ØVELSE</span>' : ''}
          <span class="rb-res ${open ? '' : h.pnl >= 0 ? 'up' : 'dn'}">${open ? (h.status === 'kjøper' ? 'Kjøper…' : 'Åpen') : `${h.pnl >= 0 ? '+' : ''}${num(h.pnl)} €`}</span>
          <div class="meta">${num(h.vol, h.vol >= 1 ? 3 : 6)} @ ${fmt(h.pris)} · SL ${fmt(h.stop)} · TP ${fmt(h.tp)} · ${num(h.belop)} € · ${esc(time(h.apnet))}${open ? '' : ` · ${esc(h.grunn)}`}</div>
        </summary>
        <ul class="rb-log">${(h.logg || []).map(l => `<li><span>${esc(time(l.t))}</span> ${esc(l.m)}</li>`).join('')}</ul>
        ${open ? `<button class="btn tiny" data-rb-close="${esc(h.id)}">Lukk til markedspris…</button>` : ''}
      </details>`;
    }).join('') : '<p class="muted small">Ingen robot-handler ennå. Når det kommer et BUY-signal på 1t eller 4t, trykker du «Send til roboten» under AI-analysen.</p>';
  }

  // ---------- godkjenningsdialogen ----------
  async function openOrder(pair, tf, t, coin, opt) {
    const ovelse = !!(opt && opt.ovelse);
    const d = $('rb-dlg');
    $('rb-dlg').querySelector('h2').textContent = ovelse ? '🧪 Øvelse: godkjenn ordre' : 'Godkjenn ordre';
    $('rb-dlg-body').innerHTML = '<p class="muted">🤖 Roboten regner ut signalet og ordren på nytt…</p>';
    $('rb-pin').value = ''; $('rb-ok').checked = false; $('rb-go').disabled = true; $('rb-go').hidden = true; $('rb-form').hidden = true;
    d.showModal();
    try {
      const f = await api('/forslag', ovelse ? { pair, tf, ovelse } : { pair, tf, t });
      R.plan = f;
      if (f.feil && !f.plan) { $('rb-dlg-body').innerHTML = `<p class="dn">${esc(f.feil)}</p>`; return; }
      const p = f.plan, ekte = f.modus === 'ekte';
      const tf2 = f.tf === 60 ? '1t' : '4t', v = `${num(p.vol, p.vol >= 1 ? 3 : 6)} ${f.coin}`;
      const forklar = `<div class="rb-explain"><div class="rb-bot">🤖</div><div>
        <b>Dette skal jeg gjøre:</b>
        <ol>
          <li>Kjøpe <b>${esc(v)}</b> til markedspris, ca. <b>${fmt(p.pris)} €</b> (${num(p.belop)} € totalt).</li>
          <li>Med en gang legge inn en <b>stop-loss på ${fmt(p.stop)} €</b>. Faller prisen dit, selger jeg alt – da taper du maks <b class="dn">${num(p.maksTap)} €</b> (${num(p.risikoPct)} % av saldoen).</li>
          <li>Følge med på prisen <b>hvert minutt</b>, døgnet rundt.</li>
          <li>Når prisen når <b>${fmt(p.tp)} €</b> (take-profit), selger jeg – da tjener du ca. <b class="up">+${num(p.gevinst)} €</b>.</li>
          <li>Du kan når som helst lukke handelen selv i Journal, eller stoppe meg i Innstillinger.</li>
        </ol>
        ${ekte ? '' : `<p class="muted small">${f.ovelse ? '🧪 Dette er en <b>øvelse</b> med lekepenger: ingen ekte ordre sendes, og den teller ikke i saldoen.' : 'Tørrkjøring: ingen ekte penger brukes.'}</p>`}
        <p class="small">Godkjenner du? Skriv PIN-koden din og huk av nedenfor.</p></div></div>`;
      $('rb-dlg-body').innerHTML = `<p>${modusTag(f.modus)}${f.ovelse ? ' <span class="rb-tag ovelse">ØVELSE</span>' : ''} <b>BUY ${esc(f.coin)}/EUR</b> (${f.tf === 60 ? '1t' : '4t'}) · sikkerhet ${f.conf} %</p>
        ${f.ok ? forklar : ''}
        <div class="confirm-body">
          ${[['Kjøp (markedspris)', `${num(p.vol, p.vol >= 1 ? 3 : 6)} ${f.coin}`], ['Pris nå', fmt(p.pris) + ' €'], ['Beløp', num(p.belop) + ' €'],
            ['Stop-loss (hos Kraken)', fmt(p.stop) + ' €'], ['Take-profit', fmt(p.tp) + ' €'], ['Maks tap', `${num(p.maksTap)} € (${num(p.risikoPct)} %)`],
            ['Mulig gevinst', num(p.gevinst) + ' €'], ['Saldo', `${num(p.saldo)} € (${p.saldoKilde})`]].map(x => `<div><span>${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('')}
        </div>
        ${p.begrenset ? '<p class="muted small">Beløpet er begrenset av maksgrensen, så du risikerer mindre enn 2 %.</p>' : ''}
        <ul class="reasons rb-checks">${f.sjekk.map(s => `<li class="${s.ok ? 'pos' : 'neg'}">${esc(s.t)}</li>`).join('')}</ul>
        ${ekte ? '<p class="rb-warn">⚠️ Dette er en EKTE ordre med ekte penger.</p>' : ''}`;
      $('rb-go').textContent = ekte ? 'Send EKTE ordre' : f.ovelse ? 'Godkjenn øvelse' : 'Send (tørrkjøring)';
      $('rb-go').classList.toggle('danger', ekte);
      $('rb-form').hidden = !f.ok; $('rb-go').hidden = !f.ok;
      if (!f.ok) $('rb-dlg-body').insertAdjacentHTML('beforeend', '<p class="dn">Ordren kan ikke sendes nå (se røde punkter).</p>');
    } catch (e) { $('rb-dlg-body').innerHTML = `<p class="dn">${esc(e.message)}</p>`; }
  }
  async function send() {
    const f = R.plan; if (!f) return;
    $('rb-go').disabled = true; $('rb-go').textContent = 'Sender…';
    try {
      const r = await api('/ordre', f.ovelse ? { pair: f.pair, tf: f.tf, ovelse: true, pin: $('rb-pin').value } : { pair: f.pair, tf: f.tf, t: f.t, pin: $('rb-pin').value });
      if (r.feil) { $('rb-dlg-body').insertAdjacentHTML('beforeend', `<p class="dn">${esc(r.feil)}</p>`); $('rb-go').disabled = false; $('rb-go').textContent = 'Prøv igjen'; return; }
      $('rb-dlg').close();
      R.ctx.toast(r.melding, 'up');
      await refresh();
    } catch (e) { $('rb-dlg-body').insertAdjacentHTML('beforeend', `<p class="dn">${esc(e.message)}</p>`); $('rb-go').disabled = false; }
  }

  // Adressen til serveren (skrevet av GitHub). ?t= hindrer at en gammel kopi brukes.
  async function loadConfig() {
    try { const c = await (await fetch('ordre-config.json?t=' + Date.now(), { cache: 'no-store' })).json(); R.url = (c && c.url) || R.url || ''; } catch { /* beholder forrige */ }
  }
  let busy = false;
  async function refresh(manual) {
    if (busy) return;
    busy = true;
    const b = $('rb-refresh');
    if (manual === true && b) { b.disabled = true; b.textContent = 'Oppdaterer…'; }
    try {
      if (!R.url) await loadConfig();
      if (!R.url || !R.key) { R.status = null; return; }
      try { R.status = await api('/status', {}); } catch (e) { R.status = { feil: e.message }; }
    } finally {
      busy = false;
      if (b) { b.disabled = false; b.textContent = 'Oppdater'; }
      renderCard();
      if (manual === true && R.ctx) R.ctx.toast(R.status && !R.status.feil ? 'Roboten er oppdatert ✓' : !R.url ? 'Fant ikke serveren ennå – prøv igjen om et par minutter.' : !R.key ? 'Lag ordre-nøkkelen først.' : 'Fikk ikke kontakt med serveren.');
    }
  }

  // ---------- oppstart ----------
  async function init(ctx) {
    R.ctx = ctx;
    try { R.key = await idbGet('ordre'); } catch { R.key = null; }
    await loadConfig();
    $('rb-make').addEventListener('click', async () => {
      const a = $('rb-pin1').value.trim(), b = $('rb-pin2').value.trim();
      if (!/^\d{4,8}$/.test(a)) { $('rb-msg').textContent = 'PIN må være 4–8 siffer.'; return; }
      if (a !== b) { $('rb-msg').textContent = 'PIN-kodene er ikke like.'; return; }
      await newKey(a); $('rb-pin1').value = $('rb-pin2').value = ''; $('rb-msg').textContent = '';
      renderCard(); refresh();
    });
    $('rb-copy').addEventListener('click', async () => {
      const t = $('rb-secret');
      try { await navigator.clipboard.writeText(t.value); } catch { t.focus(); t.select(); document.execCommand && document.execCommand('copy'); }
      $('rb-copy').textContent = 'Kopiert ✓'; setTimeout(() => { $('rb-copy').textContent = 'Kopier ordre-nøkkel'; }, 2000);
    });
    $('rb-new').addEventListener('click', async () => {
      if (!confirm('Lage ny ordre-nøkkel og PIN? Da må du lime den inn som ORDRE_NOKKEL på GitHub og kjøre «Ordre-server» på nytt.')) return;
      await idbPut('ordre', null); R.key = null; R.status = null; renderCard();
    });
    $('rb-stop').addEventListener('click', async () => { try { const r = await api('/stopp', { stopp: true }); if (r.feil) alert(r.feil); else ctx.toast('Roboten er stoppet 🛑'); } catch (e) { alert(e.message); } refresh(); });
    $('rb-start').addEventListener('click', async () => {
      const pin = prompt('PIN-kode for å slå på roboten:'); if (!pin) return;
      try { const r = await api('/stopp', { stopp: false, pin }); if (r.feil) alert(r.feil); else ctx.toast('Roboten er på igjen ✓', 'up'); } catch (e) { alert(e.message); }
      refresh();
    });
    $('rb-trades').addEventListener('click', async e => {
      const b = e.target.closest('[data-rb-close]'); if (!b) return;
      const pin = prompt('Lukke handelen til markedspris? Skriv PIN-koden:'); if (!pin) return;
      try { const r = await api('/lukk', { id: b.dataset.rbClose, pin }); if (r.feil) alert(r.feil); else ctx.toast('Handelen er lukket'); } catch (err) { alert(err.message); }
      refresh();
    });
    $('rb-ok').addEventListener('change', e => { $('rb-go').disabled = !e.target.checked; });
    $('rb-go').addEventListener('click', send);
    $('rb-cancel').addEventListener('click', () => $('rb-dlg').close());
    $('rb-refresh').addEventListener('click', () => refresh(true));
    $('rb-ovelse').addEventListener('click', () => ctx.ovelse());
    renderCard();
    refresh();
    setInterval(() => { if (!document.hidden && R.status && R.status.handler && R.status.handler.some(h => h.status !== 'lukket')) refresh(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }

  root.Robot = {
    init, openOrder, refresh,
    ready: () => !!(R.url && R.key && R.status && !R.status.feil),
    live,
  };
})(window);
