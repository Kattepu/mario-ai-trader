/*
 * Mario AI Trader – analysemotor
 * --------------------------------
 * Vurderer flere indikatorer samtidig og gir BUY, SELL eller WAIT.
 *
 * Grunnregler:
 *  - Bare LUKKEDE candles analyseres (candlen som fortsatt pågår kan endre seg).
 *  - Én grønn eller rød candle gir aldri et signal alene.
 *  - BUY/SELL krever en bekreftet "trigger" (brudd eller reversering),
 *    volum som bekrefter, og nok samsvar mellom trend, struktur, MA50 og RSI.
 *  - Risiko/belønning må være minst 1,5. Ellers: WAIT.
 *  - Er noe usikkert, blir svaret WAIT.
 */
(function (root) {
  'use strict';
  const I = root.Indicators || (typeof require !== 'undefined' ? require('./indicators.js') : null);

  const CFG = {
    minCandles: 80,
    minConfidence: 60, // prosent som kreves for BUY/SELL
    minRR: 1.5,        // minste risiko/belønning
    volConfirm: 1.2,   // volum må være 1,2x snittet
    volStrong: 1.5,
    fee: 0.004,        // gebyr per side (0,40 % = Kraken Pro taker). Endres fra appen.
    // --- valg som testes med tools/forskning.js (se README: «Strategiforskning») ---
    requireTrend: true,  // aldri handle i sidelengs marked
    htf: true,           // krev samme trend på høyere tidsramme (15m→1t, 1t→4t, 4t→1d)
    stopMin: 0.8,        // minste avstand til stop-loss, i ATR
    stopMax: 3,          // største avstand til stop-loss, i ATR
    longOnly: false,     // true = bare BUY (spot)
    tpR: 3,              // take-profit = 3 × risikoen (testet: bedre enn mål ved nærmeste motstand)
  };

  // Pris med passe mange desimaler: BTC 74 512 · SOL 81,10 · ADA 0,2489
  const fmt = n => { const a = Math.abs(n), d = a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 4;
    return n.toLocaleString('nb-NO', { minimumFractionDigits: d, maximumFractionDigits: d }); };
  const d1 = (n, d = 1) => n.toFixed(d).replace('.', ',');

  function analyze(closed, opts = {}) {
    const fee = opts.fee != null ? opts.fee : CFG.fee;
    const O = Object.assign({}, CFG, opts);
    const n = closed.length;
    const res = {
      signal: 'WAIT', confidence: 0, trend: 'sideways', momentum: 'neutral',
      reasons: [], watch: [], levels: null, ind: {}, time: n ? closed[n - 1].t : 0,
    };
    if (n < CFG.minCandles) {
      res.reasons.push({ k: 'neu', t: `For lite data (${n} candles). Trenger minst ${CFG.minCandles}.` });
      return res;
    }

    const closes = closed.map(k => k.c);
    const last = closed[n - 1], prev = closed[n - 2];
    const ma = I.sma(closes, 50);
    const rs = I.rsi(closes, 14);
    const at = I.atr(closed, 14);
    const A = at[n - 1];
    const maNow = ma[n - 1], maOld = ma[n - 11];
    const slope = (maNow - maOld) / maOld * 100; // % endring over 10 candles
    const r = rs[n - 1], rPrev = rs[n - 2], r3 = rs[n - 4];
    const vol = I.volume(closed, 20);
    const struct = I.structure(I.pivots(closed.slice(-150), 3));
    // Nivåer regnet ut FØR siste candle, slik at vi kan se om den brøt gjennom.
    const lvBefore = I.levels(closed.slice(0, n - 1), prev.c, at[n - 2]);
    const lvNow = I.levels(closed, last.c, A);

    res.ind = {
      price: last.c, rsi: r, ma50: maNow, maSlope: slope, atr: A,
      volRatio: vol.ratio, volAvg: vol.avg, volLast: vol.last, structure: struct,
      supports: lvNow.supports.slice(0, 3), resistances: lvNow.resistances.slice(0, 3),
    };

    // ---------- 1. Markedsretning (trend) ----------
    let ts = 0;
    ts += last.c > maNow ? 1 : -1;
    if (slope > 0.1) ts++; else if (slope < -0.1) ts--;
    if (struct === 'bullish') ts++; else if (struct === 'bearish') ts--;
    res.trend = ts >= 2 ? 'bullish' : ts <= -2 ? 'bearish' : 'sideways';
    res.htfTrend = htfTrend(closed);

    // ---------- 2. Momentum ----------
    const c4 = closed[n - 4].c;
    if (r > 50 && r > r3 && last.c > c4) res.momentum = 'bullish';
    else if (r < 50 && r < r3 && last.c < c4) res.momentum = 'bearish';

    // ---------- 3. Triggere: brudd og reversering ----------
    const body = Math.abs(last.c - last.o), range = Math.max(last.h - last.l, 1e-9);
    const strongClose = body / range >= 0.5;
    const lowerWick = Math.min(last.o, last.c) - last.l;
    const upperWick = last.h - Math.max(last.o, last.c);
    const bullCandle = last.c > last.o && (lowerWick >= 2 * body || (prev.c < prev.o && last.c > prev.o && last.o <= prev.c));
    const bearCandle = last.c < last.o && (upperWick >= 2 * body || (prev.c > prev.o && last.c < prev.o && last.o >= prev.c));

    // MA50 regnes som en "dynamisk" støtte/motstand.
    const sup = lvBefore.supports.map(x => x.price).concat(maNow < last.c + A ? [maNow] : []);
    const resi = lvBefore.resistances.map(x => x.price).concat(maNow > last.c - A ? [maNow] : []);

    const brokeUp = lvBefore.resistances.find(x => prev.c <= x.price && last.c > x.price + 0.1 * A);
    const brokeDown = lvBefore.supports.find(x => prev.c >= x.price && last.c < x.price - 0.1 * A);
    const bullBreakout = brokeUp && strongClose && last.c > last.o && vol.ratio >= CFG.volStrong;
    const bearBreakout = brokeDown && strongClose && last.c < last.o && vol.ratio >= CFG.volStrong;

    const touchedSup = sup.find(s => last.l <= s + 0.3 * A && last.c > s);
    const touchedRes = resi.find(s => last.h >= s - 0.3 * A && last.c < s);
    const bullReversal = touchedSup && bullCandle && rPrev < 50 && r > rPrev && vol.ratio >= 1.0;
    const bearReversal = touchedRes && bearCandle && rPrev > 50 && r < rPrev && vol.ratio >= 1.0;

    // Ufullstendige brudd forklares, men gir ikke signal.
    if (brokeUp && !bullBreakout) res.reasons.push({ k: 'neu', t: `Pris over motstand ${fmt(brokeUp.price)}, men bruddet mangler bekreftelse (volum/candle).` });
    if (brokeDown && !bearBreakout) res.reasons.push({ k: 'neu', t: `Pris under støtte ${fmt(brokeDown.price)}, men bruddet mangler bekreftelse (volum/candle).` });

    // ---------- 4. Poeng for hver retning ----------
    function score(dir) {
      const bull = dir === 1;
      const why = [];
      let p = 0;
      const tr = bull ? 'bullish' : 'bearish';
      if (res.trend === tr) { p += 2; why.push({ k: 'pos', t: `Trenden er ${bull ? 'opp' : 'ned'} (MA50, helning og struktur stemmer).` }); }
      else if (res.trend === 'sideways') { p += 1; why.push({ k: 'neu', t: 'Markedet går sidelengs – ingen klar trend.' }); }
      else why.push({ k: 'neg', t: `Signalet går mot hovedtrenden (${bull ? 'ned' : 'opp'}).` });

      if (bull ? last.c > maNow : last.c < maNow) { p += 1; why.push({ k: 'pos', t: `Pris ${bull ? 'over' : 'under'} MA50 (${fmt(maNow)}).` }); }
      else why.push({ k: 'neg', t: `Pris ${bull ? 'under' : 'over'} MA50 (${fmt(maNow)}).` });

      if (struct === tr) { p += 1; why.push({ k: 'pos', t: bull ? 'Høyere topper og høyere bunner.' : 'Lavere topper og lavere bunner.' }); }

      const rsiOk = bull ? (r >= 40 && r <= 68 && r > rPrev) : (r >= 32 && r <= 60 && r < rPrev);
      if (rsiOk) { p += 1; why.push({ k: 'pos', t: `RSI ${d1(r, 1)} ${bull ? 'stiger' : 'faller'} i sunn sone.` }); }
      if (bull && r > 70) why.push({ k: 'neg', t: `RSI ${d1(r, 1)} er overkjøpt – høy risiko for tilbakefall.` });
      if (!bull && r < 30) why.push({ k: 'neg', t: `RSI ${d1(r, 1)} er oversolgt – høy risiko for rekyl opp.` });

      if (vol.ratio >= CFG.volStrong) { p += 2; why.push({ k: 'pos', t: `Sterkt volum (${d1(vol.ratio, 1)}x snittet).` }); }
      else if (vol.ratio >= CFG.volConfirm) { p += 1; why.push({ k: 'pos', t: `Volum over snitt (${d1(vol.ratio, 1)}x).` }); }
      else why.push({ k: 'neg', t: `Svakt volum (${d1(vol.ratio, 1)}x snittet) – lite bekreftelse.` });

      const brk = bull ? bullBreakout : bearBreakout;
      const rev = bull ? bullReversal : bearReversal;
      if (brk) { p += 2; why.push({ k: 'pos', t: `Bekreftet brudd ${bull ? 'over motstand' : 'under støtte'} ${fmt((bull ? brokeUp : brokeDown).price)} med volum.` }); }
      else if (rev) { p += 2; why.push({ k: 'pos', t: `Bekreftet reversering ved ${bull ? 'støtte' : 'motstand'} ${fmt(bull ? touchedSup : touchedRes)} (candle + RSI).` }); }
      return { p, why, trigger: brk ? 'breakout' : rev ? 'reversal' : null };
    }

    const bull = score(1), bear = score(-1);

    // Velg retning bare hvis den ene siden har en trigger og den andre ikke.
    let dir = 0, pick = null;
    if (bull.trigger && !bear.trigger) { dir = 1; pick = bull; }
    else if (bear.trigger && !bull.trigger) { dir = -1; pick = bear; }

    if (!pick) {
      res.reasons.push({ k: 'neu', t: 'Ingen bekreftet brudd eller reversering på siste lukkede candle.' });
      res.reasons.push(...(bull.p >= bear.p ? bull.why : bear.why).filter(w => w.k !== 'neu').slice(0, 4));
      res.confidence = Math.round(Math.max(bull.p, bear.p) * 10);
      addWatch(res, lvNow, last.c);
      res.confidence = Math.min(res.confidence, 50);
      return res;
    }

    res.reasons.push(...pick.why);
    res.trigger = pick.trigger;
    let points = pick.p;

    // ---------- 5. Nivåer: inngang, stop-loss og take-profit ----------
    const entry = last.c;
    let stop;
    if (dir === 1) {
      const base = pick.trigger === 'breakout' ? brokeUp.price - 0.5 * A : Math.min(last.l, touchedSup) - 0.3 * A;
      stop = Math.min(base, entry - O.stopMin * A);
      stop = Math.max(stop, entry - O.stopMax * A);
    } else {
      const base = pick.trigger === 'breakout' ? brokeDown.price + 0.5 * A : Math.max(last.h, touchedRes) + 0.3 * A;
      stop = Math.max(base, entry + O.stopMin * A);
      stop = Math.min(stop, entry + O.stopMax * A);
    }
    const risk = Math.abs(entry - stop);
    const next = dir === 1
      ? lvNow.resistances.find(x => x.price > entry + 0.5 * A)
      : lvNow.supports.find(x => x.price < entry - 0.5 * A);
    let tp;
    if (next) {
      const lvl = next.price - dir * 0.1 * A; // litt foran nivået
      tp = dir === 1 ? Math.min(lvl, entry + 3 * risk) : Math.max(lvl, entry - 3 * risk);
    } else tp = entry + dir * 2.5 * risk;
    // «Rom» = risiko/belønning ETTER gebyrer fram til nærmeste motstand (støtte ved SELL).
    // Brukes som filter: er det for lite rom, blir det WAIT.
    const netRR = t => (Math.abs(t - entry) - fee * (entry + t)) / (risk + fee * (entry + stop));
    const rr = netRR(tp);
    // Selve målet: fast 3 × risikoen (CFG.tpR). Testet på 10 mynter: bedre enn å selge ved motstanden.
    const target = O.tpR ? entry + dir * O.tpR * risk : tp;
    if (O.tpR && next && dir * (next.price - target) < 0) res.reasons.push({ k: 'neu', t: `${dir === 1 ? 'Motstand' : 'Støtte'} ved ${fmt(next.price)} ligger før målet – prisen kan stoppe der.` });
    res.levels = { entry, stop, tp: target, rr: netRR(target), room: rr, dir, fee };

    if (rr >= 2) { points += 1; res.reasons.push({ k: 'pos', t: `God risiko/belønning (1:${d1(rr, 1)}).` }); }
    res.confidence = Math.min(100, Math.round(points / 10 * 100));

    // ---------- 6. Siste sikkerhetssjekker ----------
    const blockers = [];
    if (rr <= 0) blockers.push(`Gebyrene (${d1(fee * 200, 2)} % tur-retur) er større enn den mulige gevinsten.`);
    else if (rr < CFG.minRR) blockers.push(`Risiko/belønning etter gebyrer bare 1:${d1(rr, 2)} – ${dir === 1 ? 'motstand' : 'støtte'} for nær eller gebyrene for høye.`);
    if (dir === 1 && r > 70) blockers.push('RSI overkjøpt.');
    if (dir === -1 && r < 30) blockers.push('RSI oversolgt.');
    if (vol.ratio < CFG.volConfirm && pick.trigger === 'reversal') blockers.push('Reverseringen mangler volum.');
    if ((dir === 1 && res.momentum === 'bearish') || (dir === -1 && res.momentum === 'bullish')) blockers.push('Momentum peker motsatt vei – venter på bekreftelse.');
    if ((dir === 1 && res.trend === 'bearish') || (dir === -1 && res.trend === 'bullish')) blockers.push('Signal mot hovedtrenden.');
    if (O.requireTrend && res.trend !== (dir === 1 ? 'bullish' : 'bearish')) blockers.push('Ingen klar trend i signalets retning.');
    if (O.htf && res.htfTrend !== (dir === 1 ? 'bullish' : 'bearish')) blockers.push(`Trenden på høyere tidsramme er ${res.htfTrend === 'bullish' ? 'opp' : res.htfTrend === 'bearish' ? 'ned' : 'uklar'}.`);
    if (O.longOnly && dir === -1) blockers.push('Bare kjøp er aktivert (spot).');
    if (res.confidence < CFG.minConfidence) blockers.push(`Sikkerhet ${res.confidence}% er under kravet på ${CFG.minConfidence}%.`);

    if (blockers.length) {
      blockers.forEach(b => res.reasons.unshift({ k: 'neg', t: b }));
      res.reasons.unshift({ k: 'neu', t: `Mulig ${dir === 1 ? 'BUY' : 'SELL'}-oppsett, men det er ikke godt nok:` });
      res.confidence = Math.min(res.confidence, 55);
      res.candidate = dir === 1 ? 'BUY' : 'SELL';
      addWatch(res, lvNow, last.c);
      return res;
    }
    res.signal = dir === 1 ? 'BUY' : 'SELL';
    return res;
  }

  // Trend på høyere tidsramme: slår sammen candles (15m→1t, 1t→4t, 4t→1d)
  // og ser om prisen er over/under MA20 som stiger/faller.
  function htfTrend(closed) {
    const step = closed[1].t - closed[0].t;
    const f = step <= 3600 ? 4 : 6;
    const big = [];
    for (let i = 0; i < closed.length; i++) {
      const k = closed[i], slot = Math.floor(k.t / (step * f));
      const b = big[big.length - 1];
      if (b && b.slot === slot) { b.h = Math.max(b.h, k.h); b.l = Math.min(b.l, k.l); b.c = k.c; b.n++; }
      else big.push({ slot, o: k.o, h: k.h, l: k.l, c: k.c, n: 1 });
    }
    if (big.length && big[big.length - 1].n < f) big.pop(); // siste store candle er ikke ferdig
    if (big.length < 25) return 'unknown';
    const m = I.sma(big.map(b => b.c), 20), n = big.length;
    const c = big[n - 1].c, now = m[n - 1], old = m[n - 4];
    if (c > now && now > old) return 'bullish';
    if (c < now && now < old) return 'bearish';
    return 'sideways';
  }

  function addWatch(res, lv, price) {
    const r1 = lv.resistances[0], s1 = lv.supports[0];
    if (r1) res.watch.push(`Bullish hvis en candle lukker over ${fmt(r1.price)} med sterkt volum.`);
    if (s1) res.watch.push(`Bearish hvis en candle lukker under ${fmt(s1.price)} med sterkt volum.`);
    if (!r1 && !s1) res.watch.push(`Ingen tydelige nivåer nær ${fmt(price)}.`);
  }

  // Test strategien på historiske data: kjør analysen candle for candle
  // (uten å se inn i fremtiden) og sjekk om stop eller target nås først.
  function backtest(closed, maxBars = 48, opts = {}) {
    const fee = opts.fee != null ? opts.fee : CFG.fee;
    const trades = [];
    let i = CFG.minCandles;
    while (i < closed.length - 1) {
      const a = analyze(closed.slice(0, i + 1), { fee });
      if (a.signal === 'WAIT') { i++; continue; }
      const { entry, stop, tp, dir } = a.levels;
      let outcome = 'open', exit = closed[Math.min(i + maxBars, closed.length - 1)].c, j = i + 1;
      for (; j < closed.length && j <= i + maxBars; j++) {
        const k = closed[j];
        const hitStop = dir === 1 ? k.l <= stop : k.h >= stop;
        const hitTp = dir === 1 ? k.h >= tp : k.l <= tp;
        if (hitStop) { outcome = 'loss'; exit = stop; break; } // stop sjekkes først (forsiktig)
        if (hitTp) { outcome = 'win'; exit = tp; break; }
      }
      // Resultat i R, inkludert gebyrer
      const R = (dir * (exit - entry) - fee * (entry + exit)) / Math.abs(entry - stop);
      trades.push({ t: closed[i].t, signal: a.signal, entry, stop, tp, exit, outcome, R, exitT: outcome === 'open' ? null : closed[j].t });
      i = j + 1; // én handel om gangen
    }
    const done = trades.filter(t => t.outcome !== 'open');
    const wins = done.filter(t => t.outcome === 'win').length;
    return {
      trades, count: trades.length, wins, losses: done.length - wins,
      winRate: done.length ? wins / done.length * 100 : 0,
      totalR: trades.reduce((s, t) => s + t.R, 0),
    };
  }

  // ---------- AI-radar ----------
  // Ting på siste lukkede candle som er verdt å følge med på: RSI-nivåer,
  // brudd gjennom motstand/støtte, kraftig volum, trendskifte og oppsett som
  // nærmer seg. Dette er IKKE kjøpssignaler – bare et «se her»-varsel.
  // Bare kind 'signal' betyr at hele analysen sier BUY/SELL.
  const PRIO = { signal: 6, setup: 5, breakout: 4, trend: 3, volume: 2, rsi: 2 };
  function events(closed, opts = {}) {
    const n = closed.length, out = [];
    if (n < CFG.minCandles + 3) return out;
    const memo = opts.memo || {};
    const an = len => memo[len] || (memo[len] = analyze(len === n ? closed : closed.slice(0, len), opts));
    const a = an(n), last = closed[n - 1], prev = closed[n - 2], t = last.t;
    const add = (kind, dir, short, text) => out.push({ kind, dir, short, text, t, prio: PRIO[kind] });
    const up = a.trend === 'bullish', down = a.trend === 'bearish';

    if (a.signal !== 'WAIT') {
      const L = a.levels;
      add('signal', L.dir, `${a.signal}-signal (${a.confidence} %)`, `${a.signal}: inngang ${fmt(L.entry)}, stop-loss ${fmt(L.stop)}, take-profit ${fmt(L.tp)}.`);
    }

    // RSI krysser 30/70 (bare selve krysset, ikke hver candle den ligger der)
    const rs = I.rsi(closed.map(k => k.c), 14), r = rs[n - 1], rp = rs[n - 2];
    if (r < 30 && rp >= 30) add('rsi', -1, `RSI under 30 (${d1(r)})`, `RSI falt under 30 (${d1(r)}) – oversolgt. Kan gi en rekyl opp, men vent på bekreftelse.`);
    else if (r > 70 && rp <= 70) add('rsi', 1, `RSI over 70 (${d1(r)})`, `RSI steg over 70 (${d1(r)}) – overkjøpt. Ikke jag prisen; risiko for tilbakefall.`);
    else if (rp < 30 && r >= 30) add('rsi', 1, 'RSI tilbake over 30', `RSI er tilbake over 30 (${d1(r)}) – salgspresset avtar.`);
    else if (rp > 70 && r <= 70) add('rsi', -1, 'RSI tilbake under 70', `RSI er tilbake under 70 (${d1(r)}) – kjøpspresset avtar.`);

    // Brudd: candlen lukket gjennom et nivå den startet på feil side av
    const at = I.atr(closed, 14), A = at[n - 1];
    const lv = I.levels(closed.slice(0, n - 1), prev.c, at[n - 2]);
    const vr = a.ind.volRatio, strong = vr >= CFG.volStrong;
    // Bare brudd med klar avstand (0,2 ATR) og sterkt volum teller – ellers er det bare støy.
    const bu = strong && last.c > last.o && lv.resistances.find(x => prev.c <= x.price && last.c > x.price + 0.2 * A);
    const bd = strong && last.c < last.o && lv.supports.find(x => prev.c >= x.price && last.c < x.price - 0.2 * A);
    if (bu) add('breakout', 1, `Brudd over ${fmt(bu.price)}`, `Lukket over motstand ${fmt(bu.price)} med sterkt volum (${d1(vr)}×). Følg med på om prisen holder seg over.`);
    if (bd) add('breakout', -1, `Brudd under ${fmt(bd.price)}`, `Lukket under støtte ${fmt(bd.price)} med sterkt volum (${d1(vr)}×). Følg med på om prisen holder seg under.`);

    // Kraftig volum
    if (vr >= 2.5) add('volume', last.c >= last.o ? 1 : -1, `Volum ${d1(vr)}×`, `Volumet er ${d1(vr)}× snittet, og ${last.c >= last.o ? 'kjøperne' : 'selgerne'} vant candlen. Noe skjer – følg med.`);

    // Trendskifte: ny trend som ikke var der de to forrige candlene
    if ((up || down) && an(n - 1).trend !== a.trend && an(n - 2).trend !== a.trend)
      add('trend', up ? 1 : -1, `Trend snudd ${up ? 'opp' : 'ned'}`, `Trenden har snudd ${up ? 'OPP' : 'NED'} (MA50, helning og struktur peker samme vei).`);

    // Oppsett som nærmer seg (bare når trenden på høyere tidsramme er enig)
    if (a.signal === 'WAIT') {
      const same = (up || down) && a.htfTrend === a.trend, dir = up ? 1 : -1;
      const r1 = a.ind.resistances[0], s1 = a.ind.supports[0];
      const pd = x => d1(Math.abs(x - last.c) / last.c * 100, 2);
      if (a.candidate && a.candidate === (dir === 1 ? 'BUY' : 'SELL') && same) {
        const why = (a.reasons.find(x => x.k === 'neg') || {}).t || '';
        add('setup', dir, `Nesten ${a.candidate}`, `Mulig ${a.candidate}-oppsett, men ikke godt nok ennå. ${why}`.trim());
      } else if (same && up && r1 && r1.price - last.c <= 0.4 * A) {
        add('setup', 1, `Nær motstand ${fmt(r1.price)}`, `Opptrend på begge tidsrammer, og prisen er bare ${pd(r1.price)} % under motstand ${fmt(r1.price)}. Lukker en candle over med sterkt volum, kan det bli BUY.`);
      } else if (same && up && s1 && last.c - s1.price <= 0.25 * A) {
        add('setup', 1, `Tilbake ved støtte ${fmt(s1.price)}`, `Opptrend på begge tidsrammer, og prisen er tilbake ved støtte ${fmt(s1.price)}. En bekreftet reversering her kan bli BUY.`);
      } else if (same && down && s1 && last.c - s1.price <= 0.4 * A) {
        add('setup', -1, `Nær støtte ${fmt(s1.price)}`, `Nedtrend på begge tidsrammer, og prisen er bare ${pd(s1.price)} % over støtte ${fmt(s1.price)}. Lukker en candle under med sterkt volum, kan det bli SELL.`);
      } else if (same && down && r1 && r1.price - last.c <= 0.25 * A) {
        add('setup', -1, `Tilbake ved motstand ${fmt(r1.price)}`, `Nedtrend på begge tidsrammer, og prisen er tilbake ved motstand ${fmt(r1.price)}. En bekreftet reversering her kan bli SELL.`);
      }
    }
    return out.sort((x, y) => y.prio - x.prio);
  }

  // Samme slags hendelse (type + retning) varsles ikke på nytt før det har gått
  // `cool` candles. Brukes av varslene og radaren i appen.
  function quiet(list, seen, step, cool = 6) {
    return list.filter(e => {
      const k = e.kind + (e.dir > 0 ? '+' : e.dir < 0 ? '-' : '');
      if (seen[k] != null && e.t - seen[k] < cool * step && e.kind !== 'signal') return false;
      seen[k] = e.t; return true;
    });
  }

  // Historikk: alle BUY/SELL-signaler og radar-hendelser de siste `days` dagene,
  // regnet ut på nytt candle for candle (samme kode som varslene bruker).
  // Utfall: om stop-loss eller take-profit ble nådd først i candlene etterpå.
  function history(closed, opts = {}, days = 7) {
    const n = closed.length, sig = [], evs = [];
    if (n < CFG.minCandles + 4) return { sig, evs };
    const step = closed[1].t - closed[0].t, from = closed[n - 1].t - days * 86400;
    const o = Object.assign({}, opts, { memo: opts.memo || {} });
    for (let i = n - 1; i >= CFG.minCandles + 3 && closed[i].t >= from; i--) {
      const len = i + 1;
      const list = events(len === n ? closed : closed.slice(0, len), o);
      const a = o.memo[len];
      if (a && a.signal !== 'WAIT' && a.levels) {
        const L = a.levels;
        let outcome = 'open';
        for (let j = i + 1; j < n; j++) {
          const k = closed[j];
          if (L.dir === 1 ? k.l <= L.stop : k.h >= L.stop) { outcome = 'loss'; break; }
          if (L.dir === 1 ? k.h >= L.tp : k.l <= L.tp) { outcome = 'win'; break; }
        }
        sig.push({ t: a.time, tc: a.time + step, signal: a.signal, conf: a.confidence, entry: L.entry, stop: L.stop, tp: L.tp, outcome });
      }
      list.filter(e => e.kind !== 'signal').forEach(e => evs.push({ t: e.t, tc: e.t + step, kind: e.kind, dir: e.dir, short: e.short, prio: e.prio }));
    }
    return { sig: sig.reverse(), evs: evs.reverse() };
  }

  const api = { analyze, backtest, events, quiet, history, fmt, CFG };
  root.Analysis = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
