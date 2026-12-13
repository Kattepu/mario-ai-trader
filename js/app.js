/*
 * Mario AI Trader – app-logikk
 * Kobler sammen data, analyse, chart, risikokalkulator, simulerte handler og logg.
 * Alt lagres kun lokalt i nettleseren din (localStorage). Ingen data sendes ut.
 */
{
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = (n, d = 0) => n == null || !isFinite(n) ? '–' : n.toLocaleString('nb-NO', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d });
  const num = (n, d = 0) => n == null || !isFinite(n) ? '–' : n.toLocaleString('nb-NO', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (n, d = 2) => (n >= 0 ? '+' : '') + num(n, d) + ' %';
  const time = t => new Date(t * 1000).toLocaleString('nb-NO', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const hm = t => new Date(t * 1000).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
  // «søn. 09:00–10:00» – hele candlen (start–slutt), ikke bare starttiden
  const span2 = (t, step) => `${time(t)}–${hm(t + step)}`;
  // Priser: antall desimaler etter størrelse (BTC 44 587 – DOGE 0,0450)
  const dp = n => { const a = Math.abs(n); return a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4; };
  const px = n => n == null || !isFinite(n) ? '–' : num(n, dp(n));
  const eurp = n => n == null || !isFinite(n) ? '–' : eur(n, dp(n));
  const fx = n => n.toFixed(Math.max(1, dp(n) + (Math.abs(n) < 1 ? 1 : 0))); // til input-felt
  const qty = n => num(n, n >= 100 ? 1 : n >= 1 ? 3 : 6); // mengde mynter

  // ---------- lagring ----------
  const store = {
    get(k, def) { try { const v = localStorage.getItem('mat.' + k); return v ? JSON.parse(v) : def; } catch { return def; } },
    set(k, v) { try { localStorage.setItem('mat.' + k, JSON.stringify(v)); } catch { /* privat modus o.l. */ } },
  };

  // Åpnet fra et varsel (?tf=60): bytt til den tidsrammen.
  { const q = +new URLSearchParams(location.search).get('tf'); if ([15, 60, 240].includes(q)) store.set('tf', q); }

  // Tidsramme (minutter). Lagres, og appen lastes på nytt ved bytte.
  const TFM = [15, 60, 240].includes(store.get('tf', 15)) ? store.get('tf', 15) : 15;
  const TF = TFM * 60; // sekunder per candle
  const TF_NAME = { 15: '15m', 60: '1t', 240: '4t' }[TFM];
  const HTF_NAME = { 15: '1t', 60: '4t', 240: '1d' }[TFM]; // høyere tidsramme for trendfilteret
  // Valgt mynt (?coin=ETHEUR fra et varsel, ellers sist valgte). Byttes i myntstripen.
  { const q = new URLSearchParams(location.search).get('coin'); if (q && window.COINS.some(c => c.pair === q)) store.set('coin', q); }
  const COIN = window.COINS.find(c => c.pair === store.get('coin', 'XBTEUR')) || window.COINS[0];
  const ISBTC = COIN.pair === 'XBTEUR';
  // Egen logg og egne lagrede candles per mynt og tidsramme (BTC beholder de gamle navnene).
  const LOGKEY = ISBTC ? (TFM === 15 ? 'log' : 'log-' + TFM) : `log-${COIN.pair}-${TFM}`;
  const CANDLEKEY = ISBTC ? 'candles-' + TFM : `candles-${COIN.pair}-${TFM}`;
  Kraken.setTimeframe(TFM);
  Kraken.setPair(COIN.pair, COIN.ws);
  // Kom vi fra et mynt-/tidsrammebytte? Da hoppes velkomsten over.
  const QUICK = (() => { try { const q = sessionStorage.getItem('mat.quick'); sessionStorage.removeItem('mat.quick'); return q; } catch { return null; } })();
  if (QUICK && $('splash')) { $('splash').classList.add('quick'); $('splash').querySelector('.hello').textContent = `${COIN.name} · ${TF_NAME}`; }
  const tPair = t => t.pair || 'XBTEUR'; // gamle handler var alltid BTC
  const coinOf = pair => window.COINS.find(c => c.pair === pair) || { pair, name: pair, full: pair };
  // Bytt mynt/tidsramme: lagre valget og last appen på nytt (rask oppstart, uten velkomst).
  function reopen(coin, tf, tab) {
    if (coin) store.set('coin', coin);
    if (tf) store.set('tf', tf);
    try { sessionStorage.setItem('mat.quick', tab || 'hjem'); } catch { /* */ }
    location.href = location.pathname;
  }

  const S = {
    candles: [], analysis: null, price: null, changePct: null, demo: false, wsLive: false,
    log: store.get(LOGKEY, []), trades: store.get('trades', []), settings: store.get('settings', {}),
    lastAnalysed: 0, high: null, low: null, bt: null,
  };
  const PX = store.get('px', {}); // siste pris for alle myntene (myntstripen)

  const chart = new TradeChart($('main-canvas'), $('rsi-canvas'), (k, ma, r) => {
    if (!k) { $('ohlc').textContent = 'Dra for å bla · trykk for detaljer'; return; }
    $('ohlc').innerHTML = `${esc(time(k.t))} &nbsp;O <b>${px(k.o)}</b> H <b>${px(k.h)}</b> L <b>${px(k.l)}</b> C <b>${px(k.c)}</b> V <b>${num(k.v, k.v >= 1000 ? 0 : 2)}</b>`;
  });

  const feeRate = () => { const f = parseFloat(document.getElementById('r-fee').value); return isFinite(f) && f >= 0 ? f / 100 : 0.004; };
  const closed = () => { const now = Date.now() / 1000; return S.candles.filter(k => k.t + TF <= now); };

  // ---------- data inn ----------
  function mergeCandle(k) {
    const c = S.candles, last = c[c.length - 1];
    if (last && k.t === last.t) c[c.length - 1] = k;
    else if (!last || k.t > last.t) { c.push(k); if (c.length > 1000) c.shift(); }
    else { const i = c.findIndex(x => x.t === k.t); if (i >= 0) c[i] = k; }
    if (!S.wsLive || S.demo) S.price = k.c;
    checkTrades(); schedule();
  }

  function onTicker(t) {
    S.price = t.last; if (t.changePct != null) S.changePct = t.changePct;
    if (t.high) { S.high = t.high; S.low = t.low; }
    checkTrades(); schedule();
  }

  function setStatus(s) {
    S.wsLive = s === 'live';
    const el = $('status');
    el.className = 'status ' + s;
    el.textContent = { live: 'Live', connecting: 'Kobler til…', offline: 'Frakoblet', demo: 'Demo' }[s] || s;
  }

  async function start() {
    const wantDemo = location.hash === '#demo';
    if (!wantDemo) {
      let ok = true;
      try {
        const { candles, source } = await Kraken.loadCandles();
        S.candles = candles;
        saveCandles();
        console.log('Candles fra Kraken via', source, candles.length);
      } catch (e) {
        console.warn('Kraken utilgjengelig:', e);
        const saved = store.get(CANDLEKEY, null);
        if (saved && saved.candles && saved.candles.length) {
          // Uten nett: vis sist lagrede data, men tydelig merket.
          S.candles = saved.candles; S.stale = true;
          banner(`Ingen kontakt med Kraken. Viser lagrede data fra ${time(saved.saved)}. Ikke ta beslutninger på dette – appen oppdaterer seg selv når nettet er tilbake.`);
        } else {
          ok = false;
          banner(`Fikk ikke kontakt med Kraken (${e.message}). Viser demodata – signalene er IKKE ekte.`);
          startDemo();
        }
      }
      if (ok) {
        S.price = S.candles[S.candles.length - 1].c;
        Kraken.live({ onTicker, onCandle: mergeCandle, onStatus: setStatus });
        setInterval(refresh, 60000);
        setInterval(() => { if (!S.wsLive) Kraken.tickerRest().then(onTicker).catch(() => {}); }, 15000);
        Kraken.tickerRest().then(onTicker).catch(() => {});
      }
    } else { banner('Demomodus: tilfeldig genererte priser. Signalene er IKKE ekte.'); startDemo(); }
    backfillLog();
    runAnalysis(true);
    render();
    hideSplash();
    reconcileTrades();
  }


  // Lagre siste candles på telefonen, så appen har noe å vise uten nett.
  function saveCandles() { store.set(CANDLEKEY, { saved: Math.floor(Date.now() / 1000), candles: S.candles.slice(-720) }); }

  // Oppstartsskjermen («Velkommen tilbake, Super Mario») vises i minst 2 sekunder.
  function hideSplash() {
    const s = $('splash'); if (!s) return;
    setTimeout(() => {
      s.classList.add('gone');
      setTimeout(() => s.remove(), 400);
    }, QUICK ? 0 : Math.max(0, 2000 - performance.now()));
  }

  function startDemo() {
    S.demo = true;
    S.candles = Demo.generate(600, (PX[COIN.pair] && PX[COIN.pair].last) || 90000, TF);
    S.price = S.candles[S.candles.length - 1].c;
    Demo.live({ candles: S.candles, onTicker, onCandle: mergeCandle, onStatus: setStatus, tf: TF });
  }

  async function refresh() {
    try {
      const { candles } = await Kraken.loadCandles();
      S.candles = candles; saveCandles();
      if (S.stale) { S.stale = false; $('banner').hidden = true; runAnalysis(true); }
      schedule();
    } catch (e) { console.warn('Oppdatering feilet', e.message); }
  }

  function banner(t) { const b = $('banner'); b.textContent = t; b.hidden = false; }

  // ---------- analyse ----------
  function runAnalysis(force) {
    const cl = closed();
    if (!cl.length) return;
    const lastT = cl[cl.length - 1].t;
    if (!force && lastT === S.lastAnalysed) return;
    S.lastAnalysed = lastT;
    S.analysis = Analysis.analyze(cl, { fee: feeRate() });
    addLog(S.analysis, cl[cl.length - 1]);
    renderAnalysis();
    renderLog();
    // Fasit på historikken (piler og soner i chartet + «Strategien» i Journal).
    // Kjøres litt etter, så skjermen ikke fryser.
    setTimeout(() => { S.bt = Analysis.backtest(closed(), 1000, { fee: feeRate() }); render(); renderStats(); }, 60);
  }

  function addLog(a, k) {
    if (S.log.some(x => x.t === a.time)) return;
    const L = a.levels;
    S.log.push({ tf: TFM, t: a.time, signal: a.signal, conf: a.confidence, price: k.c, dir: L ? L.dir : 0,
      entry: L && a.signal !== 'WAIT' ? L.entry : null, stop: L && a.signal !== 'WAIT' ? L.stop : null, tp: L && a.signal !== 'WAIT' ? L.tp : null,
      demo: S.demo });
    S.log.sort((a, b) => a.t - b.t);
    if (S.log.length > 700) S.log = S.log.slice(-700);
    store.set(LOGKEY, S.log);
  }

  // Fyll loggen med signaler for de siste 96 candlene første gang appen åpnes.
  function backfillLog() {
    S.log = S.log.filter(x => !!x.demo === S.demo);
    const cl = closed();
    for (let i = Math.max(Analysis.CFG.minCandles, cl.length - 96); i < cl.length; i++) {
      if (S.log.some(x => x.t === cl[i].t)) continue;
      addLog(Analysis.analyze(cl.slice(0, i + 1), { fee: feeRate() }), cl[i]);
    }
  }

  function outcome(e) {
    if (!e.entry) return '–';
    const cl = closed();
    for (const k of cl) {
      if (k.t <= e.t) continue;
      if (e.dir === 1 ? k.l <= e.stop : k.h >= e.stop) return '<span class="dn">Stop-loss</span>';
      if (e.dir === 1 ? k.h >= e.tp : k.l <= e.tp) return '<span class="up">Take-profit</span>';
    }
    return '<span class="muted">Pågår</span>';
  }

  // ---------- tegning ----------
  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; runAnalysis(false); render(); }); }

  function render() {
    if (!S.candles.length) return;
    $('price').textContent = eurp(S.price);
    renderHero();
    const ch = $('change');
    if (S.changePct != null) { ch.textContent = pct(S.changePct) + ' 24t'; ch.className = 'chg ' + (S.changePct >= 0 ? 'up' : 'dn'); }
    document.title = `${COIN.name} ${px(S.price)} € · Mario AI Trader`;
    const closes = S.candles.map(k => k.c);
    const a = S.analysis;
    chart.setData({
      candles: S.candles, tf: TF,
      ma: Indicators.sma(closes, 50),
      rsi: Indicators.rsi(closes, 14),
      levels: a ? { supports: a.ind.supports.slice(0, 2), resistances: a.ind.resistances.slice(0, 2) } : {},
      plan: a && a.signal !== 'WAIT' ? a.levels : null,
      trades: S.bt ? S.bt.trades : [], signalT: a && a.signal !== 'WAIT' ? a.time : null,
      mine: S.trades.filter(t => t.status === 'open' && tPair(t) === COIN.pair && !!t.demo === S.demo),
      fmt: px,
    });
    const r = Indicators.rsi(closes, 14); const rv = r[r.length - 1];
    $('rsi-now').textContent = rv != null ? num(rv, 1) + ' (live)' : '';
    renderTrades();
  }

  function renderAnalysis() {
    const a = S.analysis; if (!a) return;
    const sig = $('signal');
    sig.textContent = a.signal; sig.className = 'signal ' + a.signal.toLowerCase();
    $('conf-val').textContent = a.confidence + ' %';
    const ring = $('ring');
    ring.style.setProperty('--p', a.confidence);
    ring.dataset.sig = a.signal;
    $('sig-sub').textContent = a.signal !== 'WAIT' ? `${a.signal === 'BUY' ? 'Kjøpssignal' : 'Salgssignal'} på ${COIN.name}` : a.candidate ? `Nesten ${a.candidate} – mangler litt` : 'Venter på et godt oppsett';
    document.body.dataset.sig = a.signal;
    const tName = { bullish: 'opp', bearish: 'ned', sideways: 'sidelengs' }[a.trend];
    const mName = { bullish: 'bullish', bearish: 'bearish', neutral: 'nøytral' }[a.momentum];
    $('trend').textContent = 'Trend: ' + tName;
    $('trend').className = 'chip ' + (a.trend === 'bullish' ? 'bull' : a.trend === 'bearish' ? 'bear' : '');
    $('momentum').textContent = 'Momentum: ' + mName;
    $('momentum').className = 'chip ' + (a.momentum === 'bullish' ? 'bull' : a.momentum === 'bearish' ? 'bear' : '');
    const hName = { bullish: 'opp', bearish: 'ned', sideways: 'sidelengs', unknown: 'ukjent' }[a.htfTrend] || '–';
    $('htf').textContent = `Trend ${HTF_NAME}: ${hName}`;
    $('htf').className = 'chip ' + (a.htfTrend === 'bullish' ? 'bull' : a.htfTrend === 'bearish' ? 'bear' : '');
    $('analysed-at').textContent = `Candle ${span2(a.time, TF)} · neste ${hm(a.time + 2 * TF)}`;
    $('analysed-at').title = 'Analysen bruker bare ferdige (lukkede) candles. Neste analyse kommer når den pågående candlen lukker.';

    const show = a.signal !== 'WAIT';
    $('plan').hidden = !show; $('use-plan').hidden = !show;
    robotBtn();
    if (show) {
      $('p-entry').textContent = eurp(a.levels.entry);
      $('p-stop').textContent = eurp(a.levels.stop);
      $('p-tp').textContent = eurp(a.levels.tp);
      $('p-rr').textContent = '1 : ' + num(a.levels.rr, 2);
    }
    $('reasons').innerHTML = a.reasons.map(r => `<li class="${r.k}">${esc(r.t)}</li>`).join('');
    $('watch-wrap').hidden = !a.watch.length;
    $('watch').innerHTML = a.watch.map(w => `<li class="neu">${esc(w)}</li>`).join('');

    const I = a.ind;
    if (!I.rsi) { $('stats').innerHTML = ''; return; }
    const zone = I.rsi > 70 ? 'overkjøpt' : I.rsi < 30 ? 'oversolgt' : I.rsi >= 50 ? 'over 50 (styrke)' : 'under 50 (svakhet)';
    const dist = (I.price - I.ma50) / I.ma50 * 100;
    const s1 = I.supports[0], r1 = I.resistances[0];
    const structName = { bullish: 'Høyere topper/bunner', bearish: 'Lavere topper/bunner', range: 'Sidelengs' }[I.structure];
    const stats = [
      ['RSI (14)', num(I.rsi, 1), zone],
      ['MA50', eurp(I.ma50), `Pris ${pct(dist)} · helning ${pct(I.maSlope)}`],
      ['Volum', num(I.volRatio, 2) + 'x snitt', `${num(I.volLast, I.volLast >= 1000 ? 0 : 2)} ${COIN.name} siste candle`],
      ['ATR (14)', eurp(I.atr), 'typisk bevegelse per ' + TF_NAME + '-candle'],
      ['Nærmeste støtte', s1 ? eurp(s1.price) : '–', s1 ? `${s1.touches} berøringer · ${pct((s1.price - I.price) / I.price * 100)}` : ''],
      ['Nærmeste motstand', r1 ? eurp(r1.price) : '–', r1 ? `${r1.touches} berøringer · ${pct((r1.price - I.price) / I.price * 100)}` : ''],
      ['Prisstruktur', structName, 'siste swing-topper og -bunner'],
    ];
    $('stats').innerHTML = stats.map(s => `<div><span>${esc(s[0])}</span><b>${esc(s[1])}</b><small>${esc(s[2])}</small></div>`).join('');
  }

  function renderLog() {
    const showWait = $('log-wait').checked;
    const rows = S.log.filter(e => showWait || e.signal !== 'WAIT').slice(-60).reverse();
    $('log-body').innerHTML = rows.length ? rows.map(e => `<tr>
      <td data-l="Tid">${esc(time(e.t))}</td>
      <td data-l="Signal"><span class="tag ${esc(e.signal)}">${esc(e.signal)}</span></td>
      <td data-l="Pris">${eurp(e.price)}${e.entry ? `<div class="muted small">SL ${px(e.stop)} · TP ${px(e.tp)}</div>` : ''}</td>
      <td data-l="Sikkerhet">${num(e.conf)} %</td>
      <td data-l="Utfall">${outcome(e)}</td></tr>`).join('')
      : `<tr><td colspan="5" class="muted">Ingen BUY/SELL-signaler ennå. Det er normalt – analysen venter på bekreftede oppsett.</td></tr>`;
  }

  // ---------- risikokalkulator ----------
  const F = ['r-bal', 'r-pct', 'r-dir', 'r-fee', 'r-entry', 'r-stop', 'r-tp'];
  ['bal', 'pct', 'fee'].forEach(k => { if (S.settings[k] != null) $('r-' + k).value = S.settings[k]; });

  function calc() {
    const v = id => parseFloat($(id).value);
    const bal = v('r-bal'), dir = +$('r-dir').value, fee = (v('r-fee') || 0) / 100;
    const entry = v('r-entry'), stop = v('r-stop'), tp = v('r-tp');
    let rp = v('r-pct');
    const out = { ok: false, warn: [] };
    if (rp > 2) { rp = 2; out.warn.push('Risiko er begrenset til maks 2 % per handel.'); }
    if (!(bal > 0) || !(rp > 0) || !(entry > 0) || !(stop > 0)) return out;
    if (dir * (entry - stop) <= 0) { out.warn.push(dir === 1 ? 'For BUY må stop-loss være under inngang.' : 'For SELL må stop-loss være over inngang.'); return out; }
    if (tp > 0 && dir * (tp - entry) <= 0) { out.warn.push(dir === 1 ? 'For BUY må take-profit være over inngang.' : 'For SELL må take-profit være under inngang.'); return out; }
    const riskBudget = bal * rp / 100;
    const perUnit = Math.abs(entry - stop) + fee * (entry + stop);
    let size = riskBudget / perUnit;
    if (size * entry * (1 + fee) > bal) { size = bal / (entry * (1 + fee)); out.warn.push('Posisjonen er begrenset av kontostørrelsen (ingen belåning), så faktisk risiko blir lavere enn 2 %.'); }
    const risk = size * perUnit;
    const reward = tp > 0 ? size * Math.abs(tp - entry) - fee * size * (entry + tp) : null;
    const rr = reward != null ? reward / risk : null;
    if (rr != null && rr < 1.5) out.warn.push(`Risiko/belønning er bare 1:${num(rr, 2)}. Anbefalt minimum er 1:1,5.`);
    if (S.price && Math.abs(entry - S.price) / S.price > 0.01) out.warn.push(`Inngang er mer enn 1 % unna dagens pris (${px(S.price)}). Den simulerte handelen åpnes likevel på din inngangspris.`);
    if (dir === -1) out.warn.push(`SELL på spot: du må allerede eie denne mengden ${COIN.name}.`);
    return Object.assign(out, { ok: tp > 0, bal, rp, dir, fee, entry, stop, tp, size, risk, reward, rr, value: size * entry, fees: fee * size * (entry + (tp || entry)) });
  }

  function renderRisk() {
    const c = calc();
    S.settings = { bal: $('r-bal').value, pct: $('r-pct').value, fee: $('r-fee').value };
    store.set('settings', S.settings);
    const cells = c.size ? [
      ['Maks tap', `${eur(c.risk, 2)} (${num(c.risk / c.bal * 100, 2)} %)`],
      ['Mulig gevinst', c.reward != null ? eur(c.reward, 2) : '–'],
      ['Posisjon', qty(c.size) + ' ' + COIN.name],
      ['Verdi', eur(c.value, 2)],
      ['Risiko/belønning', c.rr != null ? '1 : ' + num(c.rr, 2) : '–'],
      ['Gebyrer (est.)', eur(c.fees, 2)],
    ] : [];
    $('risk-out').innerHTML = cells.map(x => `<div><span>${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('')
      + c.warn.map(w => `<div class="warn">${esc(w)}</div>`).join('')
      + (!c.size && !c.warn.length ? '<div class="warn">Fyll inn inngang, stop-loss og take-profit – eller trykk «Bruk nivåene» under et BUY/SELL-signal.</div>' : '');
    const tot = c.rr ? 1 + c.rr : 0;
    document.querySelector('.rr-bar .rk').style.width = tot ? (100 / tot) + '%' : '0';
    document.querySelector('.rr-bar .rw').style.width = tot ? (100 * c.rr / tot) + '%' : '0';
    $('sim-btn').disabled = !c.ok;
    return c;
  }
  F.forEach(id => $(id).addEventListener('input', renderRisk));
  // Egne endringer i inngang/stop/target: øvingsmerket forsvinner.
  ['r-entry', 'r-stop', 'r-tp', 'r-dir'].forEach(id => $(id).addEventListener('input', () => { $('practice-note').hidden = true; }));

  // Øvingsforslag: dagens pris som inngang, stop-loss bak nærmeste støtte
  // (motstand ved SELL) og take-profit foran nærmeste motstand (støtte ved SELL).
  // Bruker samme regler for avstand som analysen, men er IKKE et signal.
  $('practice').addEventListener('click', () => {
    const a = S.analysis, I = a && a.ind;
    if (!I || !I.atr || !S.price) { $('practice-note').textContent = 'Venter på markedsdata – prøv igjen om et øyeblikk.'; $('practice-note').hidden = false; return; }
    const dir = +$('r-dir').value, entry = S.price, A = I.atr;
    const below = I.supports.map(x => x.price).filter(p => p < entry - 0.3 * A);
    const above = I.resistances.map(x => x.price).filter(p => p > entry + 0.3 * A);
    const fee = feeRate();
    // Stop-loss: bak nærmeste nivå, minst 1 og maks 3 × ATR unna.
    const sNear = dir === 1 ? below[0] : above[0];
    let stop = sNear ? sNear - dir * 0.3 * A : entry - dir * 1.5 * A;
    stop = dir === 1 ? Math.max(Math.min(stop, entry - A), entry - 3 * A) : Math.min(Math.max(stop, entry + A), entry + 3 * A);
    // Take-profit: første nivå som gir minst 1:1,5 ETTER gebyrer.
    const riskNet = Math.abs(entry - stop) + fee * (entry + stop);
    const netRR = t => (Math.abs(t - entry) - fee * (entry + t)) / riskNet;
    const targets = (dir === 1 ? above : below).map(p => p - dir * 0.1 * A);
    let tp = targets.find(t => netRR(t) >= 1.5), lvl = 'nivå';
    const blocking = targets.find(t => netRR(t) < 1.5);
    if (tp == null) { // ingen nivå langt nok unna: sikt mot 1:2 etter gebyrer
      tp = dir === 1 ? (2 * riskNet + entry * (1 + fee)) / (1 - fee) : (entry * (1 - fee) - 2 * riskNet) / (1 + fee);
      lvl = null;
    }
    const sName = dir === 1 ? 'støtte' : 'motstand', tName = dir === 1 ? 'motstand' : 'støtte';
    let why = `Stop-loss ${sNear ? `litt ${dir === 1 ? 'under' : 'over'} ${sName} ${px(sNear)}` : '1,5 × ATR fra prisen'}, `
      + (lvl ? `take-profit like ${dir === 1 ? 'under' : 'over'} ${tName} ${px(tp + dir * 0.1 * A)}.` : 'take-profit satt for å gi 1:2 etter gebyrer.');
    if (blocking != null && dir * (blocking - tp) < 0) why += ` Obs: ${tName} ved ${px(blocking + dir * 0.1 * A)} ligger i veien og kan stoppe prisen før målet.`;
    if (Math.abs(tp - entry) / entry > 0.02 && TFM === 15) why += ' Målet ligger langt unna for 15m – prøv 1t eller 4t.';
    $('r-entry').value = fx(entry); $('r-stop').value = fx(stop); $('r-tp').value = fx(tp);
    renderRisk();
    const sig = a.signal === 'WAIT' ? 'Analysen sier WAIT nå, så dette er bare for å øve.'
      : a.signal === (dir === 1 ? 'BUY' : 'SELL') ? `Analysen har også et ${a.signal}-signal – sammenlign med nivåene der.`
      : `Obs: analysen sier ${a.signal}, altså motsatt retning.`;
    $('practice-note').textContent = `Øvingsforslag, ikke et signal. ${why} ${sig}`;
    $('practice-note').hidden = false;
  });
  $('r-fee').addEventListener('change', () => { S.log = S.log.filter(e => e.t < S.lastAnalysed - 96 * TF); backfillLog(); runAnalysis(true); render(); });

  $('use-plan').addEventListener('click', () => {
    const L = S.analysis && S.analysis.levels; if (!L) return;
    $('r-dir').value = String(L.dir);
    $('r-entry').value = fx(L.entry); $('r-stop').value = fx(L.stop); $('r-tp').value = fx(L.tp);
    renderRisk();
    showView('journal', false);
    $('risiko').scrollIntoView({ behavior: 'smooth' });
  });

  // ---------- manuell godkjenning + simulerte handler ----------
  let pending = null;
  $('sim-btn').addEventListener('click', () => {
    const c = renderRisk(); if (!c.ok) return;
    pending = c;
    $('confirm-body').innerHTML = [
      ['Type', c.dir === 1 ? 'BUY (simulert)' : 'SELL (simulert)'], ['Par', COIN.ws + ' spot'],
      ['Inngang', eurp(c.entry)], ['Stop-loss', eurp(c.stop)], ['Take-profit', eurp(c.tp)],
      ['Mengde', qty(c.size) + ' ' + COIN.name], ['Maks tap', eur(c.risk, 2)], ['Risiko/belønning', '1 : ' + num(c.rr, 2)],
    ].map(x => `<div><span>${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('');
    $('confirm-ok').checked = false; $('confirm-go').disabled = true;
    $('confirm').showModal();
  });
  $('confirm-ok').addEventListener('change', e => { $('confirm-go').disabled = !e.target.checked; });
  $('confirm').addEventListener('close', () => {
    if ($('confirm').returnValue === 'ok' && $('confirm-ok').checked && pending) {
      const c = pending;
      S.trades.unshift({ id: Date.now(), pair: COIN.pair, coin: COIN.name, risk: c.risk, dir: c.dir, entry: c.entry, stop: c.stop, tp: c.tp, size: c.size, fee: c.fee,
        openedAt: Math.floor(Date.now() / 1000), status: 'open', demo: S.demo });
      store.set('trades', S.trades);
      renderTrades(); renderStats(); render();
      toast(`Simulert ${c.dir === 1 ? 'BUY' : 'SELL'} ${COIN.name} åpnet ✓`);
    }
    pending = null;
  });

  function pnl(t, exit) { return t.dir * (exit - t.entry) * t.size - t.fee * t.size * (t.entry + exit); }

  function closeTrade(t, exit, status, at) {
    Object.assign(t, { status, exit, closedAt: at || Math.floor(Date.now() / 1000), pnl: pnl(t, exit) });
    store.set('trades', S.trades);
    if (status !== 'Manuelt') toast(`${t.coin || coinOf(tPair(t)).name}: ${status} truffet (${eur(t.pnl, 2)})`, t.pnl >= 0 ? 'up' : 'dn');
    renderStats();
  }

  // Åpne handler som hører til modusen appen kjører i (ekte data eller demo).
  const openTrades = () => S.trades.filter(t => t.status === 'open' && !!t.demo === S.demo);

  // Mens appen er åpen: sjekk hver nye pris (for mynten som vises).
  function checkTrades() {
    const p = S.price; if (!p) return;
    openTrades().filter(t => tPair(t) === COIN.pair).forEach(t => {
      if (t.dir === 1 ? p <= t.stop : p >= t.stop) closeTrade(t, t.stop, 'Stop-loss');
      else if (t.dir === 1 ? p >= t.tp : p <= t.tp) closeTrade(t, t.tp, 'Take-profit');
    });
  }

  // Når appen har vært lukket: gå gjennom alle candles siden handelen ble åpnet
  // og se om stop-loss eller take-profit ble truffet underveis. Treffes begge i
  // samme candle, regnes det som stop-loss (forsiktig, samme som backtesten).
  // Bruker 15m-candles (de siste ~7 dagene), eller 4t for eldre handler.
  let reconciling = false, lastReconcile = 0;
  async function reconcileTrades() {
    const open = openTrades();
    if (!open.length || reconciling) return;
    reconciling = true; lastReconcile = Date.now();
    try {
      const now = Date.now() / 1000;
      let changed = false;
      for (const pair of [...new Set(open.map(tPair))]) {
      const mine = open.filter(t => tPair(t) === pair);
      const oldest = Math.min(...mine.map(t => t.openedAt));
      const iv = now - oldest < 7 * 86400 ? 15 : 240;
      if (S.demo && pair !== COIN.pair) continue;
      const k = S.demo ? S.candles : await Kraken.candlesPair(pair, iv);
      for (const t of mine) {
        for (const c of k) {
          if (c.t < t.openedAt) continue; // bare candles som startet etter at handelen ble åpnet
          const hitStop = t.dir === 1 ? c.l <= t.stop : c.h >= t.stop;
          const hitTp = t.dir === 1 ? c.h >= t.tp : c.l <= t.tp;
          if (hitStop) { closeTrade(t, t.stop, 'Stop-loss', c.t); changed = true; break; }
          if (hitTp) { closeTrade(t, t.tp, 'Take-profit', c.t); changed = true; break; }
        }
      }
      }
      if (changed) { renderTrades(); render(); }
    } catch (e) { console.warn('Kunne ikke sjekke handler mot historikk', e.message); }
    finally { reconciling = false; }
  }
  // Kjør når appen hentes fram igjen (iPhone pauser appen i bakgrunnen).
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastReconcile > 60000) reconcileTrades();
  });

  // Pris nå for en handel: live for mynten som vises, ellers fra myntstripen.
  const priceOf = t => tPair(t) === COIN.pair ? S.price : (PX[tPair(t)] && PX[tPair(t)].last);
  function renderTrades() {
    const list = S.trades.slice(0, 20);
    let realised = 0, open = 0;
    S.trades.forEach(t => { if (t.status === 'open') { const p = priceOf(t); if (p) open += pnl(t, p); } else realised += t.pnl; });
    $('pnl-total').innerHTML = S.trades.length ? `Realisert <b class="${realised >= 0 ? 'up' : 'dn'}">${eur(realised, 2)}</b> · Åpen <b class="${open >= 0 ? 'up' : 'dn'}">${eur(open, 2)}</b>` : '';
    $('positions').innerHTML = list.length ? list.map(t => {
      const isOpen = t.status === 'open', p = priceOf(t), v = isOpen ? (p ? pnl(t, p) : null) : t.pnl;
      const name = t.coin || coinOf(tPair(t)).name;
      return `<div class="pos ${isOpen ? 'open' : ''}">
        <div><span class="tag ${t.dir === 1 ? 'BUY' : 'SELL'}">${t.dir === 1 ? 'BUY' : 'SELL'}</span> <b>${esc(name)}</b> ${qty(t.size)} @ ${px(t.entry)}
          <div class="meta">SL ${px(t.stop)} · TP ${px(t.tp)} · ${esc(time(t.openedAt))} · ${isOpen ? 'Åpen' : esc(t.status) + ' @ ' + px(t.exit)}</div></div>
        <div class="pl ${v == null ? '' : v >= 0 ? 'up' : 'dn'}">${v == null ? '–' : eur(v, 2)}</div>
        ${isOpen ? (p ? `<button class="btn tiny" data-close="${t.id}">Lukk manuelt til markedspris (${px(p)})</button>` : '') : ''}
      </div>`;
    }).join('') : '<p class="muted small">Ingen simulerte handler ennå. Bruk risikokalkulatoren og godkjenn en handel for å teste.</p>';
  }
  $('positions').addEventListener('click', e => {
    const id = e.target.dataset && e.target.dataset.close; if (!id) return;
    const t = S.trades.find(x => String(x.id) === id);
    const p = t && priceOf(t);
    if (t && p && confirm(`Lukke ${t.coin || coinOf(tPair(t)).name}-handelen til ${px(p)} €?`)) { closeTrade(t, p, 'Manuelt'); renderTrades(); render(); }
  });

  // ---------- logg / backtest / zoom ----------
  $('log-wait').addEventListener('change', renderLog);
  $('clear-log').addEventListener('click', () => { S.log = []; store.set(LOGKEY, S.log); renderLog(); });

  // ---------- backtest ----------
  const sumUp = tr => {
    const w = tr.filter(t => t.outcome === 'win').length, l = tr.filter(t => t.outcome === 'loss').length;
    return { n: tr.length, w, l, hit: w + l ? w / (w + l) * 100 : 0, R: tr.reduce((s, t) => s + t.R, 0) };
  };
  const rCls = v => v >= 0 ? 'up' : 'dn';
  const sumBoxes = (s, buy, sell) => `<div class="bt-sum">
      <div><span>Signaler</span><b>${s.n}</b></div>
      <div><span>Treff (TP)</span><b class="up">${s.w}</b></div>
      <div><span>Bom (SL)</span><b class="dn">${s.l}</b></div>
      <div><span>Treffprosent</span><b>${num(s.hit, 0)} %</b></div>
      <div><span>Sum i R</span><b class="${rCls(s.R)}">${num(s.R, 1)} R</b></div>
      <div><span>BUY (${buy.n})</span><b class="${rCls(buy.R)}">${num(buy.R, 1)} R</b></div>
      <div><span>SELL (${sell.n})</span><b class="${rCls(sell.R)}">${num(sell.R, 1)} R</b></div>
    </div>
    <p class="muted small">1 R = det du risikerer per handel (2 % av kontoen). Gebyrer er trukket fra. <b>BUY</b> er det som gir gevinst med euro på spot. <b>SELL</b> betyr å selge mynten du eier – det beskytter mot fall, men gir ikke gevinst hvis du ikke eier mynten. Få handler gir usikre tall.</p>`;

  $('bt-btn').addEventListener('click', () => {
    $('bt-out').innerHTML = '<p class="muted small">Regner…</p>';
    setTimeout(() => {
      const r = Analysis.backtest(closed(), 1000, { fee: feeRate() });
      const tr = r.trades, last = tr.slice(-8).reverse();
      $('bt-out').innerHTML = sumBoxes(sumUp(tr), sumUp(tr.filter(t => t.signal === 'BUY')), sumUp(tr.filter(t => t.signal === 'SELL')))
      + (last.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Tid</th><th>Signal</th><th>Inngang</th><th>Utfall</th><th>R</th></tr></thead><tbody>
      ${last.map(t => `<tr><td data-l="Tid">${esc(time(t.t))}</td><td data-l="Signal"><span class="tag ${t.signal}">${t.signal}</span></td><td data-l="Inngang">${num(t.entry)}</td>
        <td data-l="Utfall">${t.outcome === 'win' ? '<span class="up">Take-profit</span>' : t.outcome === 'loss' ? '<span class="dn">Stop-loss</span>' : 'Åpen'}</td><td data-l="R">${num(t.R, 2)}</td></tr>`).join('')}
      </tbody></table></div>` : '');
    }, 30);
  });

  // Samme strategi på 10 store mynter: mer testdata = sikrere svar.
  const COINS = window.COINS.map(c => [c.pair, c.name]); // js/coins.js
  const wait = ms => new Promise(r => setTimeout(r, ms));
  $('bt-multi').addEventListener('click', async () => {
    const btn = $('bt-multi'); btn.disabled = true; $('bt-btn').disabled = true;
    const rows = [], all = [];
    try {
      for (let i = 0; i < COINS.length; i++) {
        const [pair, name] = COINS[i];
        $('bt-out').innerHTML = `<p class="muted small">Tester ${esc(name)} (${i + 1} av ${COINS.length})…</p>`;
        try {
          const now = Date.now() / 1000;
          const k = (await Kraken.candlesPair(pair)).filter(c => c.t + TF <= now);
          await wait(30);
          const tr = Analysis.backtest(k, 1000, { fee: feeRate() }).trades;
          all.push(...tr); rows.push([name, sumUp(tr)]);
        } catch (e) { rows.push([name, null]); }
        await wait(900); // vær snill mot Kraken (maks ca. 1 forespørsel i sekundet)
      }
      const days = Math.round(720 * TF / 86400);
      $('bt-out').innerHTML = `<p class="muted small">${TF_NAME}, ca. ${days} dager per mynt.</p>`
        + sumBoxes(sumUp(all), sumUp(all.filter(t => t.signal === 'BUY')), sumUp(all.filter(t => t.signal === 'SELL')))
        + `<div class="scroll"><table class="coins"><thead><tr><th>Mynt</th><th>Signaler</th><th>Treff</th><th>Bom</th><th>Sum R</th></tr></thead><tbody>
        ${rows.map(([n, s]) => s ? `<tr><td data-l="Mynt">${n}</td><td data-l="Signaler">${s.n}</td><td data-l="Treff">${s.w}</td><td data-l="Bom">${s.l}</td><td data-l="Sum R" class="${rCls(s.R)}">${num(s.R, 1)}</td></tr>`
          : `<tr><td data-l="Mynt">${n}</td><td colspan="4" class="muted">Kunne ikke hentes</td></tr>`).join('')}
        </tbody></table></div>`;
    } finally { btn.disabled = false; $('bt-btn').disabled = false; }
  });

  document.querySelectorAll('[data-zoom]').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('[data-zoom]').forEach(x => x.classList.toggle('on', x === b));
    chart.zoom(+b.dataset.zoom);
  }));

  // ---------- tidsramme ----------
  const span = s => s >= 2 * 86400 ? Math.round(s / 86400) + 'd' : Math.round(s / 3600) + 't';
  $('pair').textContent = `${COIN.ws} · ${TF_NAME} · Kraken spot`;
  $('bt-btn').textContent = 'Test på ' + COIN.name;
  document.querySelectorAll('.tf-name').forEach(e => { e.textContent = TF_NAME; });
  $('bt-span').textContent = `~${Math.round(720 * TF / 86400)} dagene`;
  document.querySelectorAll('[data-zoom]').forEach(b => { b.textContent = span(+b.dataset.zoom * TF); });
  document.querySelectorAll('[data-tf]').forEach(b => {
    b.classList.toggle('on', +b.dataset.tf === TFM);
    b.addEventListener('click', () => {
      if (+b.dataset.tf === TFM) return;
      reopen(null, +b.dataset.tf); // last på nytt uten ?tf fra et varsel
    });
  });

  // ---------- app-modus: virker uten nett + melding om ny versjon ----------
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    let reloading = false;
    const fraVarsel = location.href; // husk lenken fra varselet (f.eks. ?ovelse=1) til en evt. oppdatering
    const viaOvelse = /[?&]ovelse=1/.test(location.search);
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
    // Varsel trykket mens appen allerede var åpen: gå til lenken i varselet.
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'open' && e.data.url) location.href = e.data.url; });
    navigator.serviceWorker.register('sw.js').then(reg => {
      const notify = w => {
        // Åpnet fra et øvelsesvarsel og en ny versjon venter: oppdater med en gang, og behold lenken.
        if (viaOvelse) { history.replaceState(null, '', fraVarsel); w.postMessage('skip'); return; }
        $('update').hidden = false;
        $('update-btn').onclick = () => { $('update-btn').textContent = 'Oppdaterer…'; w.postMessage('skip'); };
      };
      if (reg.waiting && navigator.serviceWorker.controller) notify(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) notify(w); });
      });
      setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(e => console.warn('Service worker ble ikke registrert', e));
  }

  // ---------- push-varsler ----------
  // Nøklene lages HER på telefonen. Den private nøkkelen forlater bare telefonen
  // når du selv limer den inn som secret i GitHub.
  const b64u = s => { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  const toB64u = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function makeKeys() {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    return { pub: toB64u(pub), priv: jwk.d };
  }

  async function pushInit() {
    const st = $('push-status');
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      st.textContent = standalone
        ? 'Denne telefonen støtter ikke varsler. Det krever iOS 16.4 eller nyere.'
        : 'På iPhone virker varsler bare når appen er åpnet fra Hjem-skjermen. Trykk Del → Legg til på Hjem-skjerm, og åpne appen derfra.';
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && store.get('vapid', null)) return showSub(sub);
    if (sub) await sub.unsubscribe(); // nøklene er borte – må slås på på nytt
    $('push-setup').hidden = true;
    $('push-on').hidden = false;
    st.textContent = Notification.permission === 'denied'
      ? 'Varsler er blokkert. Slå dem på i iPhone-innstillinger → Varslinger → Mario Trader.'
      : 'Varsler er av.';
  }

  function showSub(sub) {
    $('push-on').hidden = true;
    $('push-setup').hidden = false;
    $('push-status').innerHTML = '<b class="up">Varsler er på.</b>';
    $('push-key').hidden = store.get('pushDone', true) !== false; // vis nøkkelen bare under oppsettet
    // Det du limer inn i GitHub: varsel-adressen + den private nøkkelen.
    $('push-sub').value = JSON.stringify({ sub: sub.toJSON(), key: store.get('vapid', {}).priv });
  }

  $('push-on').addEventListener('click', async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { $('push-status').textContent = 'Du sa nei til varsler. Du kan endre det i iPhone-innstillinger → Varslinger → Mario Trader.'; return; }
      const reg = await navigator.serviceWorker.ready;
      const keys = await makeKeys();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(keys.pub) });
      store.set('vapid', keys);
      store.set('pushDone', false);
      showSub(sub);
    } catch (e) { $('push-status').textContent = 'Kunne ikke slå på varsler: ' + e.message; }
  });

  $('push-copy').addEventListener('click', async () => {
    const t = $('push-sub');
    try { await navigator.clipboard.writeText(t.value); }
    catch { t.focus(); t.select(); document.execCommand && document.execCommand('copy'); }
    $('push-copy').textContent = 'Kopiert ✓';
    store.set('pushDone', true); // etter kopiering skjules nøkkelen neste gang appen åpnes
    setTimeout(() => { $('push-copy').textContent = 'Kopier nøkkel'; }, 2500);
  });

  $('push-test').addEventListener('click', async () => {
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification('Testvarsel', { body: 'Varsler virker på denne telefonen.', icon: 'icons/icon-192.png', tag: 'lokal-test' });
  });

  $('push-off').addEventListener('click', async () => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
    store.set('vapid', null);
    store.set('pushDone', false);
    pushInit();
  });

  pushInit().catch(e => { $('push-status').textContent = 'Varsler: ' + e.message; });

  // ---------- faner ----------
  const VIEWS = ['hjem', 'ai', 'skanner', 'journal', 'innstillinger'];
  let view = 'hjem', booted = false;
  function showView(v, top = true) {
    view = VIEWS.includes(v) ? v : 'hjem';
    document.querySelectorAll('main [data-view]').forEach(el => { el.hidden = el.dataset.view !== view || el.dataset.off === '1'; });
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === view));
    if (top) window.scrollTo(0, 0);
    if (view === 'skanner') $('scan-dot').hidden = true;
    if (view === 'journal') renderStats();
    if (view === 'skanner' || view === 'hjem') booted ? maybeScan() : setTimeout(maybeScan, 2500); // vent litt ved oppstart (snilt mot Kraken)
    booted = true;
  }
  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => showView(b.dataset.tab)));
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => showView(b.dataset.go)));

  // ---------- markedsskanner + AI-radar ----------
  // Henter offentlige candles for hver mynt (én om gangen, snilt mot Kraken),
  // kjører samme analyse som for BTC, og ser etter radar-hendelser på de
  // 3 siste lukkede candlene.
  const TFN = { 60: '1t', 240: '4t' }, HTFN = { 60: '4t', 240: '1d' };
  const qp = new URLSearchParams(location.search);
  let STF = +qp.get('stf') || store.get('stf', 240);
  if (!TFN[STF]) STF = 240;
  store.set('stf', STF);
  const SC = { busy: false, data: store.get('scan-' + STF, null), open: null };
  const fp = n => Analysis.fmt(n);
  const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'akkurat nå' : m < 60 ? `${m} min siden` : time(ms / 1000); };
  const hrs = (t, last) => `${Math.round((last - t) / 3600)} t siden`;
  const arrow = t => t === 'bullish' ? '↑' : t === 'bearish' ? '↓' : '→';
  const trCls = t => t === 'bullish' ? 'bull' : t === 'bearish' ? 'bear' : '';
  const dirCls = d => d > 0 ? 'up' : d < 0 ? 'dn' : '';

  // Henter og analyserer 10 mynter på én tidsramme. Tar også vare på alle
  // signaler og radar-hendelser de siste 7 dagene (brukes av chatten:
  // «var det noen signaler i natt?»). Én skanning om gangen mot Kraken.
  let krakenQ = Promise.resolve();
  const inflight = {};
  let scanProgress = null; // (tf, coin, i, n) – oppdaterer skjermen
  async function fetchScan(tf) {
    const step = tf * 60, rows = [], list = window.COINS;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (scanProgress) scanProgress(tf, c, i, list.length);
      try {
        const all = await Kraken.candlesPair(c.pair, tf);
        const now = Date.now() / 1000, cl = all.filter(k => k.t + step <= now);
        const memo = {}, opts = { fee: feeRate(), memo };
        let ev = [];
        for (let j = 0; j < 3; j++) ev.push(...Analysis.events(cl.slice(0, cl.length - j), opts));
        const a = memo[cl.length] || Analysis.analyze(cl, opts);
        const h = Analysis.history(cl, opts, 7);
        // samme type hendelse vises bare én gang (den nyeste)
        const seen = new Set();
        ev = ev.sort((x, y) => y.t - x.t || y.prio - x.prio).filter(e => { const k = e.kind + e.dir; if (seen.has(k)) return false; seen.add(k); return true; });
        const price = all[all.length - 1].c, back = all[all.length - 1 - Math.round(86400 / step)];
        rows.push({
          pair: c.pair, name: c.name, full: c.full, price, chg: back ? (price - back.c) / back.c * 100 : null,
          signal: a.signal, conf: a.confidence, candidate: a.candidate || null, trend: a.trend, htf: a.htfTrend,
          rsi: a.ind.rsi, vol: a.ind.volRatio, levels: a.levels, reasons: a.reasons.slice(0, 6), watch: a.watch, ev, t: a.time,
          hist: h.sig, evh: h.evs.slice(-150),
        });
      } catch (e) { rows.push({ pair: c.pair, name: c.name, full: c.full, error: true }); }
      if (i < list.length - 1) await wait(700); // maks ca. 1 forespørsel i sekundet
    }
    if (!rows.some(r => !r.error)) throw new Error('Fikk ikke data fra Kraken');
    const d = { at: Date.now(), tf, rows };
    store.set('scan-' + tf, d);
    return d;
  }
  // Gir en skanning som ikke er eldre enn maxAge (ms). Henter ny om nødvendig.
  function getScan(tf, maxAge) {
    const old = tf === STF && SC.data && SC.data.tf === tf ? SC.data : store.get('scan-' + tf, null);
    if (old && old.rows && old.rows[0] && 'hist' in (old.rows.find(r => !r.error) || {}) && Date.now() - old.at < maxAge) return Promise.resolve(old);
    if (!inflight[tf]) {
      const p = krakenQ.then(() => fetchScan(tf));
      krakenQ = p.catch(() => {});
      inflight[tf] = p.finally(() => { delete inflight[tf]; });
    }
    return inflight[tf];
  }

  async function scan(maxAge = 0) {
    if (SC.busy) return;
    SC.busy = true; $('scan-btn').disabled = true;
    const tf = STF;
    try {
      const d = await getScan(tf, maxAge);
      if (tf === STF) {
        SC.data = d;
        const hot = d.rows.some(r => !r.error && (r.signal !== 'WAIT' || r.ev.some(e => e.t === r.t && e.prio >= 4)));
        if (hot && view !== 'skanner') $('scan-dot').hidden = false;
      }
    } catch (e) { /* beholder forrige skanning */ } finally {
      SC.busy = false; $('scan-btn').disabled = false;
      if (tf === STF) { renderScan(); renderRadar(); renderStrip(); } else maybeScan();
    }
  }

  function maybeScan() {
    const d = SC.data;
    if (!d || d.tf !== STF || Date.now() - d.at > 10 * 60 * 1000) scan(10 * 60 * 1000);
  }

  const rank = r => r.error ? -1 : r.signal !== 'WAIT' ? 100 + r.conf
    : 10 * Math.max(0, ...r.ev.filter(e => e.t === r.t).map(e => e.prio)) + (r.candidate ? 5 : 0) + r.conf / 20;

  function renderScan() {
    const d = SC.data;
    if (SC.busy) return;
    if (!d || d.tf !== STF) { $('scan-out').innerHTML = '<div class="empty">Ingen skanning ennå. Trykk «Skann nå».</div>'; $('scan-at').textContent = ''; return; }
    $('scan-at').textContent = `${TFN[d.tf]} · ${ago(d.at)}`;
    $('scan-out').innerHTML = d.rows.slice().sort((a, b) => rank(b) - rank(a)).map(r => r.error
      ? `<div class="coin"><div class="coin-name"><b>${esc(r.name)}</b><span>${esc(r.full)}</span></div><p class="muted small">Kunne ikke hentes nå.</p></div>`
      : coinHtml(r, d.tf)).join('');
  }

  function coinHtml(r, tf) {
    const evs = r.ev.map(e => `<span class="evtag ${dirCls(e.dir)}">${esc(e.short)}${e.t === r.t ? '' : ' · ' + hrs(e.t, r.t)}</span>`).join('');
    return `<div class="coin sig-${r.signal}" data-pair="${esc(r.pair)}" role="button" tabindex="0" aria-expanded="${SC.open === r.pair}">
      <div class="coin-top">
        <div class="coin-name"><b>${esc(r.name)}</b><span>${esc(r.full)}</span></div>
        <div class="coin-sig"><span class="tag ${r.signal}">${r.signal}</span><small>${r.conf} %${r.candidate ? ' · nesten ' + r.candidate : ''}</small></div>
        <div class="coin-px">${fp(r.price)} €<span class="chg ${r.chg >= 0 ? 'up' : 'dn'}">${r.chg == null ? '' : pct(r.chg, 1) + ' 24t'}</span></div>
      </div>
      <div class="coin-meta">
        <span class="chip ${trCls(r.trend)}">${TFN[tf]} ${arrow(r.trend)}</span>
        <span class="chip ${trCls(r.htf)}">${HTFN[tf]} ${arrow(r.htf)}</span>
        <span class="chip ${r.rsi < 30 || r.rsi > 70 ? 'hot' : ''}">RSI ${num(r.rsi, 0)}</span>
        <span class="chip ${r.vol >= 1.5 ? 'hot' : ''}">Volum ${num(r.vol, 1)}×</span>
      </div>
      ${evs ? `<div class="coin-ev">${evs}</div>` : ''}
      ${SC.open === r.pair ? moreHtml(r) : ''}
    </div>`;
  }

  function moreHtml(r) {
    const L = r.levels;
    return `<div class="coin-more">
      ${r.ev.length ? `<h3>AI-radar</h3><ul class="reasons">${r.ev.map(e => `<li class="neu">${esc(e.text)}</li>`).join('')}</ul>` : ''}
      ${r.signal !== 'WAIT' && L ? `<div class="plan"><div><span>Inngang</span><b>${fp(L.entry)}</b></div><div><span>Stop-loss</span><b class="dn">${fp(L.stop)}</b></div>
        <div><span>Take-profit</span><b class="up">${fp(L.tp)}</b></div><div><span>Risiko/belønning</span><b>1 : ${num(L.rr, 2)}</b></div></div>` : ''}
      <h3>Begrunnelse</h3><ul class="reasons">${r.reasons.map(x => `<li class="${x.k}">${esc(x.t)}</li>`).join('')}</ul>
      ${r.watch.length ? `<h3>Hva jeg følger med på</h3><ul class="reasons">${r.watch.map(w => `<li class="neu">${esc(w)}</li>`).join('')}</ul>` : ''}
      <p class="muted small">Analysert på candle ${esc(span2(r.t, STF * 60))} (siste ferdige). Pris i EUR.</p>
      <button class="btn primary open-coin" data-open="${esc(r.pair)}">Åpne ${esc(r.name)} i chartet (${TFN[STF]}) →</button>
    </div>`;
  }

  function renderRadar() {
    const d = SC.data;
    if (!d || d.tf !== STF) { $('radar-list').innerHTML = '<div class="empty">Skanner markedet…</div>'; return; }
    const evs = [];
    d.rows.forEach(r => { if (!r.error) r.ev.forEach(e => evs.push(Object.assign({ coin: r.name, pair: r.pair, last: r.t }, e))); });
    evs.sort((a, b) => (b.t - a.t) || (b.prio - a.prio));
    $('radar-at').textContent = `${TFN[d.tf]} · ${ago(d.at)}`;
    $('radar-list').innerHTML = evs.length
      ? evs.slice(0, 8).map(e => `<div class="ev" data-open="${esc(e.pair)}" role="button"><span class="ic ${dirCls(e.dir)}">${e.dir > 0 ? '▲' : e.dir < 0 ? '▼' : '•'}</span>
          <b>${esc(e.coin)} · ${esc(e.short)}</b><small>${esc(e.text)} · ${e.t === e.last ? 'siste candle' : hrs(e.t, e.last)}</small></div>`).join('')
        + (evs.length > 8 ? `<p class="muted small">+ ${evs.length - 8} til i skanneren.</p>` : '')
      : `<div class="empty">Ingenting spesielt på de siste ${TFN[d.tf]}-candlene. AI-en følger med.</div>`;
  }

  $('scan-out').addEventListener('click', e => {
    const o = e.target.closest('[data-open]'); if (o) { reopen(o.dataset.open, STF); return; }
    const c = e.target.closest('.coin[data-pair]'); if (!c) return;
    SC.open = SC.open === c.dataset.pair ? null : c.dataset.pair;
    renderScan();
  });
  $('scan-btn').addEventListener('click', () => scan(0));
  $('radar-list').addEventListener('click', e => { const o = e.target.closest('[data-open]'); if (o && o.dataset.open !== COIN.pair) reopen(o.dataset.open, STF); else if (o) window.scrollTo({ top: 0, behavior: 'smooth' }); });
  scanProgress = (tf, c, i, n) => {
    if (tf === STF) $('scan-at').innerHTML = `Skanner ${esc(c.name)} (${i + 1}/${n})…<div class="progress"><i style="width:${(i + 1) / n * 100}%"></i></div>`;
    if (CHAT.busy) { CHAT.status = `Sjekker ${c.name} på ${TFN[tf]} (${i + 1}/${n})…`; const el = document.querySelector('.typing .bubble span'); if (el) el.textContent = CHAT.status; }
  };
  document.querySelectorAll('[data-stf]').forEach(b => {
    b.classList.toggle('on', +b.dataset.stf === STF);
    b.addEventListener('click', () => {
      STF = +b.dataset.stf; store.set('stf', STF);
      document.querySelectorAll('[data-stf]').forEach(x => x.classList.toggle('on', x === b));
      SC.data = store.get('scan-' + STF, null); SC.open = null;
      renderScan(); renderRadar(); maybeScan();
    });
  });
  // Skann på nytt hvert 5. minutt mens Hjem eller Skanner er åpen
  setInterval(() => { if (!document.hidden && (view === 'hjem' || view === 'skanner')) { maybeScan(); if (!SC.busy) { renderScan(); renderRadar(); } } }, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && (view === 'hjem' || view === 'skanner')) maybeScan(); });
  $('coin-list').textContent = window.COINS.map(c => c.name).join(', ');

  // ---------- Mario AI (chat) ----------
  // Med Claude: spørsmålet + et sammendrag av appens data sendes til DIN server
  // (worker/ på Cloudflare), som har Claude-nøkkelen. Uten server eller nett:
  // den innebygde assistenten (js/assistant.js) svarer.
  const CHAT = { msgs: store.get('chat', []), busy: false };
  const CL = { url: '', code: store.get('chatKode', '') };
  const claudeOn = () => !!(CL.url && CL.code);
  const md = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  function renderChat() {
    if (!CHAT.msgs.length) CHAT.msgs.push({ who: 'ai', text: 'Hei Mario! 👋 Jeg er **Mario AI**. Spør meg om hva analysen sier nå, hvor mye du kan kjøpe, en mynt i skanneren, eller hva som helst du lurer på om trading.' });
    $('chat-log').innerHTML = CHAT.msgs.map(m => `<div class="msg ${m.who}"><div class="bubble">${m.note ? `<span class="src">${esc(m.note)}</span>` : ''}${md(m.text)}${(m.go || []).map(g => `<button class="btn tiny go" data-chat-go="${esc(g[1])}">${esc(g[0])} →</button>`).join('')}</div></div>`).join('')
      + (CHAT.busy ? `<div class="msg ai typing"><div class="bubble"><i></i><i></i><i></i> <span>${esc(CHAT.status || '')}</span></div></div>` : '');
    $('chat-sugg').innerHTML = Assistant.SUGGEST.map(q => `<button type="button" class="chip-btn">${esc(q)}</button>`).join('');
    $('chat-mode').textContent = 'Claude';
    $('chat-mode').hidden = !claudeOn();
    $('chat-mode').classList.add('on');
    const log = $('chat-log'); log.scrollTop = log.scrollHeight;
  }
  // Historikk til chatten: skanninger for 4t og 1t (oppdateres hvis eldre enn 20 min)
  // + signalloggen for BTC på tidsrammen chartet viser (hvis 15m).
  async function chatHistory() {
    const scans = [];
    for (const tf of [240, 60]) {
      try { scans.push(await getScan(tf, 20 * 60 * 1000)); }
      catch { scans.push(store.get('scan-' + tf, null)); }
    }
    if (SC.data && SC.data.tf === STF) { const fresh = scans.find(d => d && d.tf === STF); if (fresh && fresh.at > SC.data.at) { SC.data = fresh; renderScan(); renderRadar(); } }
    let btcLog = null;
    if (TFM === 15) {
      const cl = closed();
      btcLog = S.log.filter(e => e.signal !== 'WAIT' && e.entry && !!e.demo === S.demo).map(e => {
        let out = 'open';
        for (const k of cl) {
          if (k.t <= e.t) continue;
          if (e.dir === 1 ? k.l <= e.stop : k.h >= e.stop) { out = 'loss'; break; }
          if (e.dir === 1 ? k.h >= e.tp : k.l <= e.tp) { out = 'win'; break; }
        }
        return { t: e.t, tc: e.t + TF, signal: e.signal, conf: e.conf, entry: e.entry, stop: e.stop, tp: e.tp, outcome: out };
      });
    }
    return { scans: scans.filter(Boolean), btcLog, btcTf: TF_NAME, logPair: COIN.pair, logName: COIN.name };
  }
  function localAnswer(q) {
    return Assistant.answer(q, {
      getHistory: chatHistory, candles: S.candles, coin: COIN.name, pair: COIN.pair,
      a: S.analysis, price: S.price, change: S.changePct, tf: TF_NAME, htf: HTF_NAME,
      bal: parseFloat($('r-bal').value), pct: parseFloat($('r-pct').value), fee: feeRate(),
      scan: SC.data, stf: TFN[STF], trades: S.trades.filter(t => !!t.demo === S.demo), log: S.log, fmt: Analysis.fmt,
    });
  }
  // Sammendrag av alt appen vet akkurat nå – sendes med til Claude.
  function chatContext() {
    const f = Analysis.fmt, a = S.analysis, L = [];
    L.push(`Tidspunkt: ${new Date().toLocaleString('nb-NO')}${S.demo ? ' (DEMODATA – ikke ekte priser)' : ''}`);
    if (S.price) L.push(`${COIN.ws} pris nå: ${f(S.price)} €${S.changePct != null ? ` (${pct(S.changePct)} siste 24 t)` : ''}`);
    if (a) {
      L.push(`Analyse ${COIN.ws} ${TF_NAME}, lukket candle ${time(a.time)}: ${a.signal}, sikkerhet ${a.confidence} %${a.candidate ? `, nesten ${a.candidate}` : ''}. Trend ${TF_NAME}: ${a.trend}, trend ${HTF_NAME}: ${a.htfTrend}, momentum: ${a.momentum}.`);
      const I = a.ind;
      if (I && I.rsi != null) L.push(`RSI ${num(I.rsi, 1)}, MA50 ${f(I.ma50)} (helning ${num(I.maSlope, 2)} %), ATR ${f(I.atr)}, volum ${num(I.volRatio, 2)}× snitt, struktur ${I.structure}. Støtte: ${I.supports.map(x => f(x.price)).join(', ') || 'ingen'}. Motstand: ${I.resistances.map(x => f(x.price)).join(', ') || 'ingen'}.`);
      if (a.signal !== 'WAIT' && a.levels) L.push(`Plan: inngang ${f(a.levels.entry)}, stop-loss ${f(a.levels.stop)}, take-profit ${f(a.levels.tp)}, R/R 1:${num(a.levels.rr, 2)} etter gebyrer.`);
      L.push('Begrunnelse: ' + a.reasons.map(r => (r.k === 'pos' ? '+ ' : r.k === 'neg' ? '− ' : '• ') + r.t).join(' | '));
      if (a.watch.length) L.push('Følger med på: ' + a.watch.join(' | '));
    }
    L.push(`Risikokalkulator: konto ${$('r-bal').value} EUR, risiko ${$('r-pct').value} % per handel, gebyr ${$('r-fee').value} % per side.`);
    const d = SC.data;
    if (d) {
      L.push(`Skanner ${TFN[d.tf]} (oppdatert ${ago(d.at)}), trend = ${TFN[d.tf]}/${HTFN[d.tf]}:`);
      d.rows.filter(r => !r.error).forEach(r => L.push(`• ${r.name}: ${r.signal} ${r.conf} %${r.candidate ? ` (nesten ${r.candidate})` : ''}, pris ${f(r.price)} €, 24 t ${r.chg == null ? '–' : num(r.chg, 1) + ' %'}, trend ${r.trend}/${r.htf}, RSI ${num(r.rsi, 0)}, volum ${num(r.vol, 1)}×${r.ev.length ? ', radar: ' + r.ev.map(e => e.short).join('; ') : ''}`));
    }
    const tr = S.trades.filter(t => !!t.demo === S.demo);
    if (tr.length) {
      const done = tr.filter(t => t.status !== 'open');
      L.push(`Papirhandler: ${tr.length} (${tr.length - done.length} åpne). Lukket sum: ${eur(done.reduce((s, t) => s + (t.pnl || 0), 0), 2)}.`);
      tr.slice(0, 5).forEach(t => L.push(`• ${t.dir === 1 ? 'BUY' : 'SELL'} ${qty(t.size)} ${t.coin || coinOf(tPair(t)).name} @ ${f(t.entry)}, SL ${f(t.stop)}, TP ${f(t.tp)}, ${t.status === 'open' ? 'åpen' : t.status + ', ' + eur(t.pnl, 2)}`));
    } else L.push('Papirhandler: ingen ennå.');
    return L.join('\n');
  }
  async function ask(q) {
    q = q.trim(); if (!q || CHAT.busy) return;
    CHAT.msgs.push({ who: 'me', text: q });
    CHAT.busy = true; CHAT.status = ''; renderChat();
    try {
      if (claudeOn() && navigator.onLine !== false) {
        try {
          const history = CHAT.msgs.slice(-16).map(m => ({ role: m.who === 'me' ? 'user' : 'assistant', content: m.text }));
          const r = await fetch(CL.url.replace(/\/$/, '') + '/chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CL.code },
            body: JSON.stringify({ messages: history, context: chatContext() }),
            signal: AbortSignal.timeout ? AbortSignal.timeout(90000) : undefined,
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
          CHAT.msgs.push({ who: 'ai', text: j.text + (j.cut ? '\n\n(Svaret ble kuttet – spør gjerne «fortsett».)' : '') });
        } catch (e) {
          const b = await localAnswer(q);
          CHAT.msgs.push({ who: 'ai', text: b.text, go: b.go, note: `Claude svarte ikke (${e.name === 'TimeoutError' ? 'tidsavbrudd' : e.message}). Innebygd svar:` });
        }
      } else {
        const b = await localAnswer(q);
        CHAT.msgs.push({ who: 'ai', text: b.text, go: b.go });
      }
    } catch (e) {
      console.error(e);
      CHAT.msgs.push({ who: 'ai', text: 'Oi, noe gikk galt da jeg prøvde å svare. Prøv igjen.' });
    } finally { CHAT.busy = false; CHAT.status = ''; }
    CHAT.msgs = CHAT.msgs.slice(-60);
    store.set('chat', CHAT.msgs);
    renderChat();
  }
  $('chat-form').addEventListener('submit', e => { e.preventDefault(); const i = $('chat-in'); ask(i.value); i.value = ''; });
  $('chat-sugg').addEventListener('click', e => { const b = e.target.closest('.chip-btn'); if (b) ask(b.textContent); });
  $('chat-log').addEventListener('click', e => { const b = e.target.closest('[data-chat-go]'); if (b) showView(b.dataset.chatGo); });
  $('chat-clear').addEventListener('click', () => { if (CHAT.busy) return; CHAT.msgs = []; store.set('chat', []); renderChat(); });
  renderChat();

  // ---------- oppsett av Claude-chat (Innstillinger) ----------
  function newCode() {
    const b = crypto.getRandomValues(new Uint8Array(24));
    CL.code = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    store.set('chatKode', CL.code); store.set('chatKodeCopied', false);
  }
  function renderClaude() {
    $('claude').dataset.off = CL.url ? '0' : '1'; // kortet vises bare hvis Claude-serveren er satt opp
    $('claude').hidden = !CL.url || view !== 'innstillinger';
    if (!CL.code) newCode();
    const copied = store.get('chatKodeCopied', false);
    $('cl-code').value = CL.code;
    $('cl-setup').hidden = !!CL.url && copied;
    $('cl-new').hidden = !(CL.url && copied);
    $('cl-status').innerHTML = CL.url && copied ? '<b class="up">Claude er koblet til ✓</b> Chatten i AI-fanen bruker Claude.'
      : CL.url ? 'Serveren er klar. Kopier chat-koden under og legg den inn som <code>CHAT_KODE</code> i GitHub (hvis du ikke har gjort det), og kjør «Claude-chat» på nytt.'
      : 'Ikke satt opp ennå. Følg stegene Claude ga deg i samtalen. Chatten bruker den innebygde assistenten så lenge.';
    renderChat();
  }
  $('cl-copy').addEventListener('click', async () => {
    const t = $('cl-code');
    try { await navigator.clipboard.writeText(t.value); } catch { t.focus(); t.select(); document.execCommand && document.execCommand('copy'); }
    store.set('chatKodeCopied', true);
    $('cl-copy').textContent = 'Kopiert ✓';
    setTimeout(() => { $('cl-copy').textContent = 'Kopier chat-kode'; renderClaude(); }, 2000);
  });
  $('cl-new').addEventListener('click', () => {
    if (!confirm('Lage en ny chat-kode? Da må du lime den inn som CHAT_KODE i GitHub og kjøre «Claude-chat» på nytt før chatten virker igjen.')) return;
    newCode(); renderClaude();
  });
  fetch('chat-config.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).then(c => { CL.url = (c && c.url) || ''; }).catch(() => {}).finally(renderClaude);

  // ---------- hero: mynt, live pris som blinker, 24t-spenn ----------
  let lastPx = null;
  $('h-ic').textContent = COIN.name.slice(0, 1);
  $('h-ic').style.setProperty('--c', COIN.color || 'var(--accent)');
  $('hero').style.setProperty('--hc', COIN.color || 'var(--accent)');
  $('h-name').textContent = COIN.full;
  $('h-pair').textContent = `${COIN.ws} · ${TF_NAME}`;
  function renderHero() {
    const p = S.price; if (p == null) return;
    const el = $('h-price');
    el.textContent = eurp(p);
    if (lastPx != null && p !== lastPx) {
      el.classList.remove('fl-up', 'fl-dn'); void el.offsetWidth; // start animasjonen på nytt
      el.classList.add(p > lastPx ? 'fl-up' : 'fl-dn');
    }
    lastPx = p;
    const ch = $('h-chg');
    if (S.changePct != null) { ch.textContent = `${S.changePct >= 0 ? '▲' : '▼'} ${pct(S.changePct)} 24t`; ch.className = 'pill ' + (S.changePct >= 0 ? 'up' : 'dn'); }
    let hi = S.high, lo = S.low;
    if (!hi) {
      const day = S.candles.filter(k => k.t >= Date.now() / 1000 - 86400);
      if (day.length) { hi = Math.max(...day.map(k => k.h)); lo = Math.min(...day.map(k => k.l)); }
    }
    if (hi && lo && hi > lo) {
      $('h-lo').textContent = px(lo); $('h-hi').textContent = px(hi);
      $('h-dot').style.left = Math.max(0, Math.min(100, (p - lo) / (hi - lo) * 100)) + '%';
      $('h-range').hidden = false;
    }
    if (!S.demo) PX[COIN.pair] = Object.assign({}, PX[COIN.pair], { last: p }, S.changePct != null ? { changePct: S.changePct } : {});
    const st = document.querySelector(`#coins [data-coin="${COIN.pair}"] .cp`); if (st) st.textContent = px(p);
  }

  // ---------- myntstripen: alle 10 mynter, trykk for å bytte ----------
  function renderStrip() {
    const rows = (SC.data && SC.data.rows) || [];
    $('coins').innerHTML = window.COINS.map(c => {
      const q = PX[c.pair] || {}, r = rows.find(x => x.pair === c.pair) || {};
      const sig = r.signal && r.signal !== 'WAIT' ? r.signal : '';
      return `<button class="cb${c.pair === COIN.pair ? ' on' : ''}" data-coin="${c.pair}" style="--c:${c.color}" aria-label="${esc(c.full)}">
        <span class="ci">${esc(c.name.slice(0, 1))}</span>
        <span class="cn">${esc(c.name)}${sig ? `<i class="sd ${sig}" title="${sig}-signal"></i>` : ''}</span>
        <span class="cp">${px(q.last)}</span>
        <span class="cc ${q.changePct >= 0 ? 'up' : 'dn'}">${q.changePct == null ? '&nbsp;' : pct(q.changePct, 1)}</span></button>`;
    }).join('');
  }
  $('coins').addEventListener('click', e => {
    const b = e.target.closest('[data-coin]'); if (!b) return;
    if (b.dataset.coin === COIN.pair) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    b.classList.add('loading'); reopen(b.dataset.coin);
  });
  async function pollTickers() {
    if (document.hidden || location.hash === '#demo') return;
    try { Object.assign(PX, await Kraken.tickers(window.COINS)); store.set('px', PX); renderStrip(); renderTrades(); } catch { /* prøver igjen */ }
  }

  // ---------- nedtelling til neste analyse ----------
  function tickCountdown() {
    const a = S.analysis; if (!a) return;
    const next = a.time + 2 * TF, left = Math.max(0, next - Date.now() / 1000);
    const h = Math.floor(left / 3600), m = Math.floor(left % 3600 / 60), sec = Math.floor(left % 60);
    $('cd').textContent = left <= 0 ? 'nå…' : h ? `${h}t ${String(m).padStart(2, '0')}m` : `${m}:${String(sec).padStart(2, '0')}`;
    $('cd-bar').style.width = Math.min(100, (1 - left / TF) * 100) + '%';
  }
  setInterval(tickCountdown, 1000);

  // ---------- statistikk i Journal ----------
  let EQ = null, eqPts = [];
  const tradeR = t => { const r = t.risk || t.size * (Math.abs(t.entry - t.stop) + (t.fee || 0) * (t.entry + t.stop)); return r ? t.pnl / r : 0; };
  function renderStats() {
    const mine = S.trades.filter(t => t.status !== 'open' && !!t.demo === S.demo).sort((a, b) => a.closedAt - b.closedAt);
    const openN = S.trades.filter(t => t.status === 'open' && !!t.demo === S.demo).length;
    const mode = EQ || (mine.length ? 'me' : 'bt');
    document.querySelectorAll('[data-eq]').forEach(b => b.classList.toggle('on', b.dataset.eq === mode));
    let tiles = [], unit = '€', note = '';
    eqPts = [];
    if (mode === 'me') {
      if (mine.length) {
        const Rs = mine.map(tradeR), tot = mine.reduce((s, t) => s + t.pnl, 0), wins = mine.filter(t => t.pnl > 0).length;
        const best = Math.max(...mine.map(t => t.pnl)), worst = Math.min(...mine.map(t => t.pnl));
        tiles = [['Lukkede handler', mine.length + (openN ? ` (+${openN} åpne)` : '')], ['Treffprosent', num(wins / mine.length * 100, 0) + ' %'],
          ['Snitt per handel', (Rs.reduce((a, b) => a + b, 0) / Rs.length >= 0 ? '+' : '') + num(Rs.reduce((a, b) => a + b, 0) / Rs.length, 2) + ' R', Rs.reduce((a, b) => a + b, 0) >= 0 ? 'up' : 'dn'],
          ['Resultat', eur(tot, 2), tot >= 0 ? 'up' : 'dn'], ['Beste', eur(best, 2), 'up'], ['Verste', eur(worst, 2), worst >= 0 ? 'up' : 'dn']];
        let cum = 0;
        eqPts = [{ t: mine[0].openedAt, v: 0, label: 'Start' }].concat(mine.map(t => { cum += t.pnl; return { t: t.closedAt, v: cum, label: `${t.coin || coinOf(tPair(t)).name} ${t.dir === 1 ? 'BUY' : 'SELL'} · ${t.status} · ${eur(t.pnl, 2)}` }; }));
        note = 'Dine simulerte handler (papirhandel), alle mynter. 1 R = det du risikerte på handelen.';
      } else note = `Ingen lukkede papirhandler ennå${openN ? ` (${openN} åpne)` : ''}. Når du har godkjent og avsluttet noen, ser du kontokurven, treffprosenten og snitt-R her. Se «Strategien» for fasiten på historikken.`;
    } else {
      const tr = ((S.bt && S.bt.trades) || []).filter(t => t.outcome !== 'open');
      const days = S.candles.length ? Math.round((S.candles[S.candles.length - 1].t - S.candles[0].t) / 86400) : 0;
      unit = 'R';
      if (tr.length) {
        const w = tr.filter(t => t.outcome === 'win').length, sum = tr.reduce((s, t) => s + t.R, 0);
        let cum = 0, peak = 0, dd = 0;
        eqPts = [{ t: S.candles[0].t, v: 0, label: 'Start' }].concat(tr.map(t => { cum += t.R; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); return { t: t.exitT || t.t, v: cum, label: `${t.signal} · ${t.outcome === 'win' ? 'Take-profit' : 'Stop-loss'} · ${(t.R >= 0 ? '+' : '') + num(t.R, 2)} R` }; }));
        tiles = [['Signaler', tr.length], ['Treffprosent', num(w / tr.length * 100, 0) + ' %'], ['Sum', (sum >= 0 ? '+' : '') + num(sum, 1) + ' R', sum >= 0 ? 'up' : 'dn'],
          ['Snitt per signal', (sum >= 0 ? '+' : '') + num(sum / tr.length, 2) + ' R', sum >= 0 ? 'up' : 'dn'], ['Største nedtur', '−' + num(dd, 1) + ' R', 'dn'], ['Periode', `~${days} dager`]];
        note = `Fasit for ${COIN.name} på ${TF_NAME}: samme regler som analysen, candle for candle uten å se inn i fremtiden. Gebyrer er trukket fra. Få signaler gir usikre tall. Pilene i chartet viser de samme handlene.`;
      } else note = `Ingen ferdige signaler for ${COIN.name} på ${TF_NAME} de siste ~${days} dagene. Det er normalt: strategien er streng. ${TFM === 240 ? 'Prøv en annen mynt' : 'Prøv 4t'}, eller «Test på 10 mynter» under.`;
    }
    $('stat-tiles').innerHTML = tiles.map(x => `<div><span>${esc(x[0])}</span><b class="${x[2] || ''}">${esc(String(x[1]))}</b></div>`).join('');
    $('stat-note').textContent = note;
    drawEq(unit);
  }
  function drawEq(unit) {
    const box = $('eq'), W = box.clientWidth, H = 150;
    if (eqPts.length < 2 || !W) { box.innerHTML = ''; box.hidden = eqPts.length < 2; return; }
    box.hidden = false;
    const vs = eqPts.map(p => p.v), lo = Math.min(0, ...vs), hi = Math.max(0, ...vs), pad = (hi - lo || 1) * 0.12;
    const L = 8, Rt = 8, T = 18, B = 10;
    const X = i => L + i / (eqPts.length - 1) * (W - L - Rt);
    const Y = v => T + (hi + pad - v) / (hi - lo + 2 * pad) * (H - T - B);
    const end = vs[vs.length - 1], col = end >= 0 ? 'var(--up)' : 'var(--down)';
    const line = eqPts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
    const fmtV = v => unit === 'R' ? (v >= 0 ? '+' : '') + num(v, 1) + ' R' : eur(v, 2);
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kontokurve, slutt ${esc(fmtV(end))}">
      <defs><linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${end >= 0 ? '#22c08a' : '#f2545b'}" stop-opacity=".35"/><stop offset="1" stop-color="${end >= 0 ? '#22c08a' : '#f2545b'}" stop-opacity="0"/></linearGradient></defs>
      <line x1="${L}" x2="${W - Rt}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)" stroke-dasharray="4 4"/>
      <text x="${L}" y="${Y(0) - 5}" class="eq-ax">0</text>
      <path d="${line}L${X(eqPts.length - 1)},${Y(0)}L${X(0)},${Y(0)}Z" fill="url(#eqg)"/>
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${X(eqPts.length - 1)}" cy="${Y(end)}" r="4" fill="${col}" stroke="var(--panel)" stroke-width="2"/>
      <text x="${W - Rt}" y="12" text-anchor="end" class="eq-end">${esc(fmtV(end))}</text>
      <g id="eq-hov" hidden><line y1="${T - 4}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/><circle r="5" fill="var(--ink)" stroke="var(--panel)" stroke-width="2"/></g>
    </svg><div id="eq-tip" class="eq-tip" hidden></div>`;
    const svg = box.querySelector('svg'), hov = $('eq-hov'), tip = $('eq-tip');
    const show = e => {
      const r = svg.getBoundingClientRect(), x = (e.touches ? e.touches[0] : e).clientX - r.left;
      const i = Math.max(0, Math.min(eqPts.length - 1, Math.round((x - L) / (W - L - Rt) * (eqPts.length - 1))));
      const p = eqPts[i];
      hov.hidden = false;
      hov.querySelector('line').setAttribute('x1', X(i)); hov.querySelector('line').setAttribute('x2', X(i));
      hov.querySelector('circle').setAttribute('cx', X(i)); hov.querySelector('circle').setAttribute('cy', Y(p.v));
      tip.hidden = false;
      tip.innerHTML = `<b>${esc(fmtV(p.v))}</b><span>${esc(p.label)}</span><span>${esc(time(p.t))}</span>`;
      tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X(i) - tip.offsetWidth / 2)) + 'px';
    };
    const hide = () => { hov.hidden = true; tip.hidden = true; };
    svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', hide);
  }
  document.querySelectorAll('[data-eq]').forEach(b => b.addEventListener('click', () => { EQ = b.dataset.eq; renderStats(); }));
  window.addEventListener('resize', () => { if (view === 'journal') renderStats(); });

  // ---------- små beskjeder nederst ----------
  function toast(msg, cls = '') {
    const t = $('toast'); t.textContent = msg; t.className = 'toast show ' + cls;
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.className = 'toast'; }, 3500);
  }

  // ---------- guide første gang ----------
  const G = { i: 0, slides: [...document.querySelectorAll('#guide .slide')] };
  function guideGo(i) {
    G.i = Math.max(0, Math.min(G.slides.length - 1, i));
    G.slides.forEach((s, j) => { s.hidden = j !== G.i; });
    $('g-dots').innerHTML = G.slides.map((_, j) => `<i class="${j === G.i ? 'on' : ''}"></i>`).join('');
    $('g-next').textContent = G.i === G.slides.length - 1 ? 'Kom i gang 🚀' : 'Neste';
  }
  function openGuide() { guideGo(0); $('guide').showModal(); }
  function closeGuide() { store.set('guideDone', true); $('guide').close(); }
  $('g-next').addEventListener('click', () => G.i < G.slides.length - 1 ? guideGo(G.i + 1) : closeGuide());
  $('g-skip').addEventListener('click', closeGuide);
  $('guide').addEventListener('cancel', () => store.set('guideDone', true));
  $('guide-open').addEventListener('click', openGuide);
  { let x0 = null; const gd = $('guide');
    gd.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    gd.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 50) guideGo(G.i + (dx < 0 ? 1 : -1)); }); }
  if (!store.get('guideDone', false)) setTimeout(openGuide, QUICK ? 300 : 2300);

  // ---------- robot (steg 2) ----------
  function robotBtn() {
    const a = S.analysis, b = $('robot-btn');
    const ok = a && a.signal === 'BUY' && (TFM === 60 || TFM === 240) && !S.demo && window.Robot && Robot.ready();
    b.hidden = !ok;
    if (ok) b.textContent = Robot.live() ? '🤖 Send EKTE ordre til roboten…' : '🤖 Send til roboten (tørrkjøring)…';
  }
  $('robot-btn').addEventListener('click', () => { const a = S.analysis; if (a) Robot.openOrder(COIN.pair, TFM, a.time, COIN.name); });
  // Øvelse: åpner robot-dialogen med et øvelsessignal (bare tørrkjøring, lekepenger).
  const ovelse = () => Robot.openOrder(COIN.pair, TFM === 60 ? 60 : 240, null, COIN.name, { ovelse: true });
  let ovelseFraVarsel = qp.get('ovelse') === '1';
  if (ovelseFraVarsel) { const u = new URL(location.href); u.searchParams.delete('ovelse'); history.replaceState(null, '', u); }
  Robot.init({ toast, view: () => view, ovelse, onChange: () => {
    robotBtn();
    if (ovelseFraVarsel && Robot.ready()) { ovelseFraVarsel = false; setTimeout(ovelse, 400); }
  } });

  renderStrip();
  pollTickers();
  setInterval(pollTickers, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollTickers(); });
  renderStats();

  renderRisk();
  renderTrades();
  renderScan(); renderRadar();
  start();
  showView(qp.get('tab') || QUICK || 'hjem');
}
