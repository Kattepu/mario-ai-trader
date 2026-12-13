/*
 * Mario AI Trader – chat-assistent («Mario AI»)
 * --------------------------------
 * Svarer på spørsmål om trading, appen og markedet akkurat nå.
 * Den kjører HELT på telefonen: ingen API-nøkler, ingen data sendes ut.
 *
 * Slik virker den:
 *  1. Spørsmålet gjøres om til små bokstaver uten tegnsetting.
 *  2. Hvert tema under har nøkkelord. Temaet med flest treff vinner.
 *  3. «Live»-temaer (analysen nå, pris, skanner, dine handler …) svarer med
 *     ekte tall fra appen. «Kunnskap»-temaer forklarer begreper.
 * Legg gjerne til flere temaer i KB-listen nederst.
 */
(function (root) {
  'use strict';

  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9æøåéü%\s/.,-]/g, ' ').replace(/[.,](?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Nøkkelord som starter med = må være et helt ord (f.eks. «=sl», så «slik» ikke treffer).
  const has = (q, k) => k[0] === '=' ? new RegExp('(^|[\\s/-])' + esc(k.slice(1)) + '($|[\\s/-])').test(q) : new RegExp('(^|[\\s/-])' + esc(k)).test(q);
  const n0 = (n, d = 0) => n == null || !isFinite(n) ? '–' : n.toLocaleString('nb-NO', { minimumFractionDigits: d, maximumFractionDigits: d });
  const eur = (n, d = 2) => n0(n, d) + ' €';
  const TR = { bullish: 'opp', bearish: 'ned', sideways: 'sidelengs', unknown: 'ukjent' };
  const EXPLAIN = ['hva er', 'hva betyr', 'forklar', 'hvordan fungerer', 'hvordan virker', 'hva menes', 'lær meg', 'hva vil det si', 'definisjon'];
  const LIVE = ['nå', 'akkurat', 'i dag', 'nåværende', 'for øyeblikket', 'status', 'siste'];

  // ---------- mynter ----------
  const COIN_WORDS = {
    XBTEUR: ['btc', 'bitcoin', 'xbt'], ETHEUR: ['eth', 'ethereum', 'ether'], SOLEUR: ['sol', 'solana'],
    XRPEUR: ['xrp', 'ripple'], ADAEUR: ['ada', 'cardano'], DOTEUR: ['dot', 'polkadot'], LINKEUR: ['link', 'chainlink'],
    LTCEUR: ['ltc', 'litecoin'], XDGEUR: ['doge', 'dogecoin', 'xdg'], AVAXEUR: ['avax', 'avalanche'],
  };
  const findCoin = q => Object.keys(COIN_WORDS).find(p => COIN_WORDS[p].some(w => new RegExp('(^|\\s)' + w + '($|\\s)').test(q)));

  // ---------- tid: «i natt», «i dag», «siste 6 timene» … ----------
  const NUMS = { en: 1, ett: 1, én: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, sju: 7, syv: 7, åtte: 8, ni: 9, ti: 10, tolv: 12 };
  function timeRange(q, now = new Date()) {
    const at = (d, h) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.getTime() / 1000; };
    const t = now.getTime() / 1000, H = now.getHours();
    const n = q.match(/(\d+|en|ett|én|to|tre|fire|fem|seks|sju|syv|åtte|ni|ti|tolv)\s*(timer|timene|time|t|døgn|døgnene|dager|dagene|dag)\b/);
    if (n) {
      const v = /\d/.test(n[1]) ? +n[1] : NUMS[n[1]], hrs = /^t/.test(n[2]) ? v : v * 24;
      return { from: t - hrs * 3600, to: t, label: hrs < 24 ? `de siste ${v} ${v === 1 ? 'timen' : 'timene'}` : `de siste ${hrs / 24} ${hrs === 24 ? 'døgnet' : 'dagene'}` };
    }
    if (/siden i går/.test(q)) return { from: at(-1, 0), to: t, label: 'siden i går' };
    if (/i natt|natten|natta|i natt|over natten|mens jeg sov/.test(q)) {
      const end = H < 12 ? Math.min(at(0, 8), t) : at(0, 8);
      return { from: H < 12 ? at(-1, 22) : at(-1, 22), to: end, label: 'i natt (22:00–08:00)' };
    }
    if (/i morges|i morgen tidlig/.test(q)) return { from: at(0, 5), to: Math.min(at(0, 11), t), label: 'i morges (05–11)' };
    if (/i kveld/.test(q)) return { from: at(0, 18), to: t, label: 'i kveld' };
    if (/i går|igår/.test(q)) return { from: at(-1, 0), to: at(0, 0), label: 'i går' };
    if (/i dag|idag/.test(q)) return { from: at(0, 0), to: t, label: 'i dag' };
    if (/denne uk|i uk|denne veka/.test(q)) { const d = (now.getDay() + 6) % 7; return { from: at(-d, 0), to: t, label: 'denne uken' }; }
    if (/siste uk|forrige uk|siste sju|siste syv|siste 7|uke/.test(q)) return { from: t - 7 * 86400, to: t, label: 'de siste 7 dagene' };
    if (/siste døgn|siste 24/.test(q)) return { from: t - 86400, to: t, label: 'det siste døgnet' };
    return null;
  }
  const HIST_WORDS = /(signal|buy|sell|kjøp|salg|selg|varsel|varsl|skjedd|skjedde|skjedd|hendelse|radar|handel|muligh)/;
  const HIST_ASK = /(har det (vært|kommet|skjedd)|kom det|var det|fikk jeg|har jeg fått|har vi fått|siste signal|forrige signal|når kom|når var|sist det|tidligere signal|signallogg|loggen|i natt|natten|i går)/;
  const when = t => new Date(t * 1000).toLocaleString('nb-NO', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const OUT = { win: 'Traff take-profit ✅', loss: 'Traff stop-loss ❌', open: 'Fortsatt åpen ⏳' };

  async function historyAnswer(c, q, range) {
    if (!c.getHistory) return 'Jeg har ikke tilgang til historikken akkurat nå.';
    const H = await c.getHistory();
    const t = Date.now() / 1000;
    const latestOnly = !range && /siste signal|forrige signal|når kom|når var|sist det/.test(q);
    const r = range || { from: t - (latestOnly ? 7 * 86400 : 86400), to: t, label: latestOnly ? 'de siste 7 dagene' : 'det siste døgnet' };
    if (r.from < t - 7.2 * 86400) { r.from = t - 7 * 86400; r.label += ' (jeg har bare 7 dager bakover)'; }
    const pair = findCoin(q);
    const buy = /buy|kjøp/.test(q), sell = /sell|salg|selg/.test(q);
    const want = s => (buy === sell) || (buy && s === 'BUY') || (sell && s === 'SELL');
    const f = c.fmt, items = [], evs = [], tfs = [], stale = [];
    const list = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' og ' + a[a.length - 1] : a[0];
    for (const d of H.scans) {
      if (!d) continue;
      const name = { 60: '1t', 240: '4t' }[d.tf] || d.tf + 'm';
      tfs.push(name);
      if (Date.now() - d.at > 60 * 60 * 1000) stale.push(`${name} fra ${when(d.at / 1000)}`);
      d.rows.forEach(row => {
        if (row.error || (pair && row.pair !== pair)) return;
        (row.hist || []).forEach(x => { if (x.tc > r.from && x.tc <= r.to && want(x.signal)) items.push(Object.assign({ coin: row.name, tf: name }, x)); });
        if (d.tf === 240 || pair) (row.evh || []).forEach(e => { if (e.tc > r.from && e.tc <= r.to) evs.push(Object.assign({ coin: row.name, tf: name }, e)); });
      });
    }
    const lp = H.logPair || 'XBTEUR', ln = H.logName || 'BTC';
    (H.btcLog || []).forEach(x => { if ((!pair || pair === lp) && x.tc > r.from && x.tc <= r.to && want(x.signal)) items.push(Object.assign({ coin: ln, tf: H.btcTf }, x)); });
    if (H.btcLog && !tfs.includes(H.btcTf)) tfs.push(H.btcTf + ` (bare ${ln})`);
    if (!tfs.length) return { text: 'Jeg fikk ikke hentet data fra Kraken. Sjekk nettet og prøv igjen.', go: [['Åpne Skanner', 'skanner']] };
    items.sort((a, b) => a.tc - b.tc);

    const what = buy && !sell ? 'BUY-signaler' : sell && !buy ? 'SELL-signaler' : 'BUY- eller SELL-signaler';
    const who = pair ? (Object.entries(COIN_WORDS).find(([p]) => p === pair)[1][0]).toUpperCase() : '10 mynter';
    let txt;
    if (latestOnly) {
      const last = items.slice(-3).reverse();
      txt = last.length ? `**Siste signaler** (${who}, ${list(tfs)}):\n` + last.map(x => `• ${x.signal === 'BUY' ? '▲' : '▼'} **${x.signal} ${x.coin}** (${x.tf}) ${when(x.tc)} – ${x.conf} %, inngang ${f(x.entry)}. ${OUT[x.outcome]}`).join('\n')
        : `Ingen ${what} de siste 7 dagene (${who}, ${list(tfs)}).`;
    } else if (items.length) {
      txt = `**${items.length} ${items.length === 1 ? what.replace('signaler', 'signal').replace('BUY- eller SELL-signal', 'signal') : what} ${r.label}** (${who}, ${list(tfs)}):\n`
        + items.slice(-8).map(x => `• ${x.signal === 'BUY' ? '▲' : '▼'} **${x.signal} ${x.coin}** (${x.tf}) ${when(x.tc)} – ${x.conf} %, inngang ${f(x.entry)}, stop ${f(x.stop)}, mål ${f(x.tp)}. ${OUT[x.outcome]}`).join('\n')
        + (items.length > 8 ? `\n+ ${items.length - 8} eldre.` : '');
    } else {
      txt = `**Ingen ${what} ${r.label}** (${who}, ${list(tfs)}). Det er helt normalt – strategien er streng og venter heller enn å gjette.`;
    }
    // Samme hendelse på samme mynt telles én gang (den nyeste)
    const seenEv = new Set();
    evs.sort((a, b) => b.tc - a.tc);
    const uniq = evs.filter(e => { const k = e.coin + e.kind + e.dir; if (seenEv.has(k)) return false; seenEv.add(k); return true; });
    evs.length = 0; evs.push(...uniq);
    if (!latestOnly && evs.length) {
      evs.sort((a, b) => b.prio - a.prio || b.tc - a.tc);
      txt += `\n\n**AI-radaren la merke til** (${evs.length}):\n` + evs.slice(0, 5).map(e => `• ${e.dir > 0 ? '▲' : e.dir < 0 ? '▼' : '•'} ${e.coin}: ${e.short} (${when(e.tc)})`).join('\n');
    }
    // Hvordan gikk mynten i chartet i perioden?
    const k = c.candles || [];
    if (!latestOnly && (!pair || pair === (c.pair || 'XBTEUR')) && k.length) {
      const a = k.find(x => x.t >= r.from), b = [...k].reverse().find(x => x.t <= r.to);
      if (a && b && b.t > a.t) txt += `\n\n${c.coin || 'BTC'} gikk fra ${f(a.o)} til ${f(b.c)} € (${b.c >= a.o ? '+' : ''}${n0((b.c - a.o) / a.o * 100, 2)} %).`;
    }
    if (stale.length) txt += `\n\n(Data: ${stale.join(', ')} – kunne ikke oppdatere nå.)`;
    txt += '\n\nSignalene er de samme som varslene sender (1t og 4t).';
    return { text: txt, go: [['Åpne Skanner', 'skanner']] };
  }

  // ---------- live-svar (bruker data fra appen) ----------
  function analysisText(c, intro) {
    const a = c.a;
    if (!a) return 'Analysen er ikke klar ennå – den venter på markedsdata. Prøv igjen om noen sekunder.';
    const L = a.levels, f = c.fmt;
    let t = `${intro || ''}**${c.coin || 'BTC'}/EUR ${c.tf}: ${a.signal}** – sikkerhet ${a.confidence} %. Trend ${TR[a.trend]}, trend ${c.htf} ${TR[a.htfTrend] || 'ukjent'}.\n`;
    if (a.signal !== 'WAIT' && L) {
      t += `\n• Inngang **${f(L.entry)} €**\n• Stop-loss **${f(L.stop)} €**\n• Take-profit **${f(L.tp)} €**\n• Risiko/belønning 1 : ${n0(L.rr, 2)} etter gebyrer\n`;
      t += '\nKontroller nivåene, regn ut størrelsen i Journal, og godkjenn selv. Appen handler aldri for deg.';
    } else {
      const why = a.reasons.filter(r => r.k !== 'neu' || /mulig|ingen bekreftet/i.test(r.t)).slice(0, 4);
      if (why.length) t += '\nHvorfor:\n' + why.map(r => `${r.k === 'pos' ? '+' : r.k === 'neg' ? '−' : '•'} ${r.t}`).join('\n') + '\n';
      if (a.watch.length) t += '\nDet jeg venter på:\n' + a.watch.map(w => '• ' + w).join('\n');
    }
    return t;
  }

  const live = {
    analysis(c, q) {
      const ask = /(bør|skal) jeg (kjøpe|selge|gå inn)|kjøpe nå|selge nå|lurt å kjøpe/.test(q);
      let t = analysisText(c, ask ? 'Jeg kan ikke ta beslutningen for deg, men her er hva analysen sier:\n\n' : '');
      if (ask && c.a && c.a.signal === 'WAIT') t += '\n\nSå svaret fra strategien er: **vent**. Å vente er også en posisjon – du taper ingenting på å stå utenfor.';
      return { text: t, go: [['Se chartet', 'hjem']] };
    },
    price(c) {
      if (!c.price) return 'Jeg har ikke fått prisen ennå. Sjekk at du har nett.';
      return `${c.coin || 'BTC'} koster nå **${c.fmt ? c.fmt(c.price) : n0(c.price)} €**${c.change != null ? ` (${c.change >= 0 ? '+' : ''}${n0(c.change, 2)} % siste 24 t)` : ''}. Prisen kommer live fra Kraken.`;
    },
    indicators(c, q) {
      const a = c.a; if (!a || !a.ind || a.ind.rsi == null) return 'Indikatorene er ikke klare ennå.';
      const I = a.ind, f = c.fmt, out = [];
      const all = !['rsi', 'ma50', 'ma 50', 'volum', 'trend', 'støtte', 'motstand', 'atr'].some(k => has(q, k));
      if (all || has(q, 'rsi')) out.push(`**RSI (14): ${n0(I.rsi, 1)}** – ${I.rsi > 70 ? 'overkjøpt' : I.rsi < 30 ? 'oversolgt' : I.rsi >= 50 ? 'over 50, kjøperne har litt overtaket' : 'under 50, selgerne har litt overtaket'}.`);
      if (all || has(q, 'ma50') || has(q, 'ma 50')) out.push(`**MA50: ${f(I.ma50)} €** – prisen er ${I.price > I.ma50 ? 'over' : 'under'} snittet, og snittet ${I.maSlope > 0.1 ? 'stiger' : I.maSlope < -0.1 ? 'faller' : 'er flatt'}.`);
      if (all || has(q, 'volum')) out.push(`**Volum: ${n0(I.volRatio, 1)}×** snittet – ${I.volRatio >= 1.5 ? 'sterkt' : I.volRatio >= 1.2 ? 'over snitt' : 'svakt'}.`);
      if (all || has(q, 'trend')) out.push(`**Trend ${c.tf}: ${TR[a.trend]}**, trend ${c.htf}: ${TR[a.htfTrend] || 'ukjent'}. Momentum: ${a.momentum === 'neutral' ? 'nøytralt' : a.momentum}.`);
      if (all || has(q, 'støtte') || has(q, 'motstand')) out.push(`**Støtte:** ${I.supports.map(x => f(x.price)).join(' · ') || 'ingen nær'}\n**Motstand:** ${I.resistances.map(x => f(x.price)).join(' · ') || 'ingen nær'}`);
      if (has(q, 'atr')) out.push(`**ATR (14): ${f(I.atr)} €** – en vanlig candle beveger seg omtrent så mye.`);
      return `${c.coin || 'BTC'}/EUR ${c.tf} akkurat nå:\n\n` + out.join('\n\n');
    },
    size(c) {
      const bal = c.bal || 1000, pct = Math.min(c.pct || 2, 2), fee = c.fee != null ? c.fee : 0.004;
      const risk = bal * pct / 100, a = c.a, f = c.fmt;
      let entry, stop, src;
      if (a && a.signal !== 'WAIT' && a.levels) { entry = a.levels.entry; stop = a.levels.stop; src = 'nivåene fra signalet'; }
      else if (a && a.ind && a.ind.atr && c.price) { entry = c.price; stop = c.price - 1.5 * a.ind.atr; src = 'et eksempel med stop-loss 1,5 ATR under prisen'; }
      else return `Regelen er enkel: du risikerer maks **${pct} %** av kontoen per handel. Med ${eur(bal, 0)} er det **${eur(risk)}**. Størrelsen = risiko ÷ (avstand til stop-loss + gebyrer). Bruk risikokalkulatoren i Journal.`;
      const per = Math.abs(entry - stop) + fee * (entry + stop);
      let size = risk / per, capped = false;
      if (size * entry > bal) { size = bal / entry; capped = true; }
      return `Med konto **${eur(bal, 0)}** og **${n0(pct, 1)} %** risiko kan du tape maks **${eur(risk)}** på handelen.\n\nMed ${src} (inngang ${f(entry)}, stop-loss ${f(stop)}):\n• Kjøp ca. **${n0(size, size >= 100 ? 1 : size >= 1 ? 3 : 6)} ${c.coin || 'BTC'}** (≈ ${eur(size * entry, 0)})\n• Treffer stop-loss, taper du ca. ${eur(size * per)} inkl. gebyrer.` +
        (capped ? '\n\nObs: størrelsen er begrenset av kontoen din (ingen belåning), så du risikerer litt mindre enn 2 %.' : '') +
        '\n\nRegn det nøyaktig i risikokalkulatoren før du handler.';
    },
    scan(c) {
      const d = c.scan;
      if (!d) return { text: 'Skanneren har ikke kjørt ennå. Åpne Skanner-fanen, så sjekker jeg 10 mynter.', go: [['Åpne Skanner', 'skanner']] };
      const ok = d.rows.filter(r => !r.error);
      const sig = ok.filter(r => r.signal !== 'WAIT');
      const ev = [];
      ok.forEach(r => r.ev.forEach(e => ev.push(`${e.dir > 0 ? '▲' : e.dir < 0 ? '▼' : '•'} ${r.name}: ${e.short}`)));
      let t = `Skanneren (${c.stf}, ${ok.length} mynter):\n\n`;
      t += sig.length ? `**Signaler:** ${sig.map(r => `${r.name} ${r.signal} (${r.conf} %)`).join(', ')}\n\n` : '**Ingen BUY/SELL-signaler** akkurat nå.\n\n';
      t += ev.length ? `**AI-radar:**\n${ev.slice(0, 6).join('\n')}` : 'Radaren ser ingenting spesielt på de siste candlene.';
      const up = ok.filter(r => r.trend === 'bullish' && r.htf === 'bullish').map(r => r.name);
      t += `\n\n**Opptrend på begge tidsrammer:** ${up.length ? up.join(', ') : 'ingen'}.`;
      return { text: t, go: [['Åpne Skanner', 'skanner']] };
    },
    coin(c, q, pair) {
      if (pair === 'XBTEUR' && !/skanner|4t|1t/.test(q)) return live.analysis(c, q);
      const d = c.scan, row = d && d.rows.find(r => r.pair === pair && !r.error);
      if (!row) return { text: 'Den mynten har jeg ikke data på ennå. Åpne Skanner, så henter jeg den.', go: [['Åpne Skanner', 'skanner']] };
      const f = c.fmt, L = row.levels;
      let t = `**${row.name} (${row.full}) – ${c.stf}: ${row.signal}**, sikkerhet ${row.conf} %${row.candidate ? ` (nesten ${row.candidate})` : ''}.\n\n`;
      t += `• Pris ${f(row.price)} €${row.chg != null ? ` (${row.chg >= 0 ? '+' : ''}${n0(row.chg, 1)} % 24 t)` : ''}\n• Trend ${c.stf} ${TR[row.trend]}, større trend ${TR[row.htf] || 'ukjent'}\n• RSI ${n0(row.rsi, 0)} · volum ${n0(row.vol, 1)}×`;
      if (row.signal !== 'WAIT' && L) t += `\n\nInngang ${f(L.entry)} · stop-loss ${f(L.stop)} · take-profit ${f(L.tp)}.`;
      if (row.ev.length) t += `\n\n**AI-radar:**\n${row.ev.map(e => '• ' + e.text).join('\n')}`;
      const neg = row.reasons.filter(r => r.k === 'neg').slice(0, 2);
      if (row.signal === 'WAIT' && neg.length) t += `\n\nDet som mangler:\n${neg.map(r => '− ' + r.t).join('\n')}`;
      return { text: t, go: [['Åpne Skanner', 'skanner']] };
    },
    trades(c) {
      const tr = c.trades || [];
      if (!tr.length) return { text: 'Du har ingen simulerte handler ennå. Når analysen gir BUY: trykk «Bruk nivåene i risikokalkulatoren», sjekk tallene og godkjenn. Da følger appen handelen for deg.', go: [['Åpne Journal', 'journal']] };
      const open = tr.filter(t => t.status === 'open'), done = tr.filter(t => t.status !== 'open');
      const wins = done.filter(t => t.pnl > 0).length, sum = done.reduce((s, t) => s + (t.pnl || 0), 0);
      let t = `Du har **${tr.length}** simulerte handler: ${open.length} åpne og ${done.length} lukket.`;
      if (done.length) t += `\n\nLukket: ${wins} med gevinst, ${done.length - wins} med tap. Sum: **${eur(sum)}**.`;
      if (done.length < 20) t += `\n\nDet er for få handler til å si om strategien virker. Målet er 20–30 papirhandler før du vurderer ekte penger.`;
      return { text: t, go: [['Åpne Journal', 'journal']] };
    },
    log(c) {
      const l = (c.log || []).filter(e => e.signal !== 'WAIT').slice(-5).reverse();
      if (!l.length) return `Ingen BUY/SELL-signaler i loggen for ${c.tf} ennå. Det er helt normalt – strategien er streng og venter heller enn å gjette.`;
      return `Siste signaler (${c.tf}):\n` + l.map(e => `• ${new Date(e.t * 1000).toLocaleString('nb-NO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: **${e.signal}** ved ${c.fmt(e.price)} € (${e.conf} %)`).join('\n');
    },
  };

  // ---------- kunnskapsbase ----------
  // k = nøkkelord (treffer starten av et ord, så «støtte» treffer også «støttenivå»)
  // live = svar med data fra appen · a = fast svar
  const KB = [
    // --- live ---
    { k: ['analyse', 'signal', 'hva sier', 'bør jeg kjøpe', 'skal jeg kjøpe', 'bør jeg selge', 'skal jeg selge', 'kjøpe nå', 'selge nå', 'gå inn', 'wait', 'hvorfor vent', 'hvorfor wait', 'markedet nå', 'hvordan ser', 'situasjon'], live: 'analysis' },
    { k: ['pris', 'koster', 'kurs', 'verdt', 'hva står'], live: 'price' },
    { k: ['indikator', 'rsi nå', 'rsi er', 'volumet nå', 'trenden nå', 'nivåer', 'støtte nå', 'motstand nå', 'ma50 nå', 'atr nå'], live: 'indicators' },
    { k: ['hvor mye skal jeg kjøpe', 'hvor mye bør jeg kjøpe', 'hvor mye kan jeg', 'hvor mye skal jeg', 'posisjonsstørrelse', 'størrelse', 'hvor stor', 'hvor mange btc', 'innsats'], live: 'size' },
    { k: ['skanner', 'mynter', 'hvilke mynter', 'beste mynt', 'hvilken mynt', 'radar', 'altcoin', 'andre coins', 'interessant'], live: 'scan' },
    { k: ['mine handler', 'handlene mine', 'papirhandel', 'resultat', 'hvordan går det', 'gevinst', 'tjent', 'tapt', 'min statistikk'], live: 'trades' },
    
    // --- appen ---
    { k: ['hei', 'hallo', 'heisann', 'god morgen', 'god kveld', '=yo'], a: 'Hei Mario! 👋 Jeg er Mario AI. Spør meg om markedet akkurat nå, om et trading-begrep, eller om hvordan appen virker. Trykk på et av forslagene under for å starte.' },
    { k: ['takk', 'tusen takk', 'flott', 'supert'], a: 'Bare hyggelig! Husk: tålmodighet og risikostyring slår alt annet i trading. 🙌' },
    { k: ['hva kan du', 'hjelp', 'hvem er du', 'hva gjør du'], a: 'Jeg kan:\n• fortelle hva **analysen sier nå** og hvorfor\n• vise **indikatorer**, støtte og motstand\n• regne ut **hvor mye du kan kjøpe** med 2 %-regelen\n• oppsummere **skanneren** og AI-radaren, eller én mynt («hva med ETH?»)\n• vise **dine simulerte handler**\n• forklare **trading-begreper**: RSI, stop-loss, R/R, gebyrer, ordretyper, psykologi, skatt …\n\nJeg kjører på telefonen din og kan ikke handle for deg.' },
    { k: ['hvordan bruker jeg', 'bruker jeg appen', 'bruke appen', 'bruk appen', 'komme i gang', 'hvordan begynner', 'starte'], a: 'Slik bruker du appen:\n1. **Hjem**: se chart og AI-analysen. WAIT betyr vent – det er det vanligste.\n2. Får du et **BUY-varsel**, åpne appen og les begrunnelsen.\n3. Trykk **«Bruk nivåene i risikokalkulatoren»**. Da fylles inngang, stop-loss og take-profit ut i Journal.\n4. Sjekk størrelsen og **godkjenn** den simulerte handelen.\n5. Appen følger handelen og sier fra når stop-loss eller take-profit treffes.\n\nGjør dette i 20–30 handler før du vurderer ekte penger.' },
    { k: ['varsel', 'buy varsel', 'får et varsel', 'når jeg får', 'notifikasjon'], a: 'Når du får et **BUY-varsel**:\n1. Åpne appen og les begrunnelsen. Stemmer det med det du ser på chartet?\n2. Bruk nivåene i risikokalkulatoren (Journal). Den regner ut hvor mye du kan kjøpe med maks 2 % risiko.\n3. Godkjenn som **papirhandel** først.\n4. Senere, med ekte penger på Kraken Pro: kjøp med en limit-ordre nær inngangen, og legg **straks** inn stop-loss og take-profit.\n\n**AI-radar-varsler** er ikke kjøpssignaler – de sier bare «følg med her».' },
    { k: ['strategi', 'hvordan virker strategien', 'hvordan fungerer strategien', 'hvordan virker analysen', 'hvordan fungerer analysen', 'hvordan bestemmer', 'regler', 'hvordan finner', 'appens'], a: 'Strategien krever at **mange ting stemmer samtidig**:\n• en bekreftet **trigger**: brudd gjennom et nivå med sterkt volum, eller en reversering ved støtte/motstand\n• **trend** i samme retning på både denne og høyere tidsramme\n• RSI i sunn sone og momentum som ikke peker motsatt\n• minst 1,5 i **risiko/belønning etter gebyrer**\n• sikkerhet over 60 %\n\nMangler noe, blir det **WAIT**. Take-profit er 3 × risikoen (testet på 10 mynter). En grønn eller rød candle alene gir aldri signal.' },
    { k: ['hvorfor bare sell', 'mest sell', 'mange sell', 'sell signal', 'hva betyr sell', 'short'], a: 'På **spot uten belåning** kan du ikke tjene på fall uten å eie mynten. SELL betyr derfor «selg BTC du allerede eier» – det beskytter mot videre fall. Det er ikke shorting.\n\nI et fallende marked gir strategien flere SELL enn BUY. Har du ikke mynten, kan du se på SELL som «ikke kjøp nå».' },
    { k: ['hvorfor så få', 'sjelden signal', 'aldri signal', 'ingen signal', 'alltid wait', 'bare wait'], a: 'Det er med vilje. Strategien er streng, fordi de fleste tap kommer av å handle for ofte. På 4t ga den ca. 2 signaler per mynt i måneden i testen. Varslene og skanneren over 10 mynter gir deg flere muligheter uten å senke kravene.' },
    { k: ['backtest', 'test på historikk', 'historisk test', 'treffprosent', 'teste strategien'], a: '**Backtest** kjører strategien candle for candle på gamle data, uten å se inn i fremtiden, og teller hvor ofte stop-loss eller take-profit ble truffet først.\n\nI testen på 10 mynter (4t) ga den ca. +21 R over ca. 120 dager. Men perioden var kort og falt stort sett, så **papirhandel** er den ekte testen. Du finner testen i Journal.' },
    { k: ['tidsramme', '15m', '15 min', '1t', '4t', 'hvilken tidsramme', 'timeframe'], a: '**Tidsrammen** er hvor lang tid én candle varer.\n• **15m**: mange signaler, men gebyrene spiser mye av gevinsten.\n• **1t**: en god mellomting.\n• **4t**: færrest og best signaler i testene. Anbefalt for deg.\n\nStrategien sjekker alltid også trenden på en høyere tidsramme (4t → 1 dag).' },
    { k: ['sikkerhet', 'confidence', 'prosent', 'sikkerhetsprosent'], a: '**Sikkerhet** er en poengsum (0–100 %) for hvor mange av reglene som stemmer: trend, MA50, struktur, RSI, volum, trigger og risiko/belønning. Det kreves minst 60 % for BUY/SELL. Det er **ikke** sannsynligheten for å vinne.' },

    // --- indikatorer ---
    { k: ['rsi', 'relative strength', 'overkjøpt', 'oversolgt'], a: '**RSI (Relative Strength Index)** måler hvor sterkt prisen har steget eller falt de siste 14 candlene, på en skala fra 0 til 100.\n• **Over 70**: overkjøpt – mye har steget fort, risiko for tilbakefall.\n• **Under 30**: oversolgt – mye har falt fort, mulig rekyl opp.\n• **Rundt 50**: nøytralt.\n\nRSI alene er et svakt signal. I en sterk trend kan RSI holde seg over 70 lenge. Appen bruker den bare sammen med trend, volum og nivåer.' },
    { k: ['ma50', 'ma 50', 'glidende snitt', 'moving average', 'gjennomsnitt', 'sma', 'ema'], a: '**MA50** er gjennomsnittsprisen for de siste 50 candlene (den gule linjen).\n• Pris **over** en stigende MA50 = opptrend.\n• Pris **under** en fallende MA50 = nedtrend.\n• MA50 fungerer ofte som «dynamisk» støtte eller motstand.\n\nEMA er en variant som legger mer vekt på de nyeste candlene.' },
    { k: ['volum', 'volume', 'omsetning'], a: '**Volum** er hvor mye som ble handlet i en candle (de grå stolpene). Volum viser hvor **ekte** en bevegelse er:\n• Brudd med **sterkt volum** (over 1,5× snittet) holder oftere.\n• Brudd med **svakt volum** er ofte falske.\n\nAppen krever volum som bekreftelse før den gir signal.' },
    { k: ['støtte', 'motstand', 'support', 'resistance', 'nivå'], a: '**Støtte** er et prisnivå der kjøpere tidligere har stoppet fallet (grønn linje). **Motstand** er et nivå der selgere har stoppet stigningen (rød linje).\n• Jo flere ganger et nivå er testet, jo viktigere er det.\n• Brytes motstand med volum, blir den ofte ny støtte – og omvendt.\n\nSpør «hva er støtte og motstand nå?» for tallene akkurat nå.' },
    { k: ['trend', 'opptrend', 'nedtrend', 'sidelengs', 'høyere topper', 'struktur'], a: '**Trend** er hovedretningen:\n• **Opptrend**: høyere topper og høyere bunner, pris over stigende MA50.\n• **Nedtrend**: lavere topper og lavere bunner.\n• **Sidelengs**: ingen klar retning – her taper de fleste penger på å handle.\n\n«The trend is your friend»: appen handler bare med trenden, og trenden på høyere tidsramme må være enig.' },
    { k: ['momentum'], a: '**Momentum** er hvor mye fart prisen har. Appen ser på om RSI og prisen har steget eller falt de siste candlene. Et BUY blokkeres hvis momentumet peker ned, fordi det ofte betyr at bevegelsen ikke er ferdig.' },
    { k: ['atr', 'average true range', 'volatilitet', 'svingninger'], a: '**ATR (Average True Range)** er hvor mye prisen i snitt svinger per candle. Appen bruker ATR til å sette stop-loss: ikke for nær (da blir du stoppet ut av vanlig støy), og ikke for langt unna (da blir risikoen for stor).\n\n**Volatilitet** = hvor mye prisen svinger. Krypto er svært volatilt, og derfor er risikostyring viktig.' },
    { k: ['macd'], a: '**MACD** viser forskjellen mellom to glidende snitt (12 og 26) og en signallinje (9). Når MACD krysser over signallinjen, regnes det som bullish. Appen bruker ikke MACD, fordi den i stor grad sier det samme som trend og momentum som allerede er med.' },
    { k: ['bollinger'], a: '**Bollinger Bands** er et glidende snitt med et bånd på ± 2 standardavvik. Når båndene blir smale (lav volatilitet), kommer det ofte en stor bevegelse. Ikke med i appen ennå.' },
    { k: ['fibonacci', '=fib'], a: '**Fibonacci-retracement** tegner nivåer (38,2 %, 50 %, 61,8 %) mellom en topp og en bunn. Mange tradere ser etter tilbakefall til disse nivåene. Det er mer skjønn enn regel, så appen bruker heller ekte støtte og motstand fra tidligere vendepunkter.' },
    { k: ['candle', 'candlestick', 'lysestake', 'veke', 'wick', 'grønn candle', 'rød candle'], a: 'En **candle** viser åpning, høyeste, laveste og slutt for en periode. Grønn = steg, rød = falt. **Vekene** viser hvor langt prisen var innom.\n\nLang nedre veke ved støtte = kjøpere slo tilbake. Men **én grønn candle er aldri nok** – appen krever trend, volum og nivå i tillegg.' },
    { k: ['brudd', 'breakout', 'falsk brudd', 'fakeout'], a: 'Et **brudd (breakout)** er når en candle **lukker** gjennom støtte eller motstand. Bekreftet brudd: sterkt volum og en solid candle. **Falske brudd** (fakeouts) skjer ofte når volumet er svakt – derfor venter appen på lukket candle og sjekker volumet.' },
    { k: ['reversering', 'reversal', 'vending', 'snur'], a: 'En **reversering** er når prisen snur ved et nivå, f.eks. en candle med lang nedre veke ved støtte, eller en «engulfing»-candle. Appen krever i tillegg at RSI snur og at volumet er over snitt.' },

    // --- risiko ---
    { k: ['stop-loss', 'stop loss', 'stoploss', 'stopp', '=sl'], a: '**Stop-loss** er prisen der du selger for å begrense tapet hvis handelen går feil. Bestem den **før** du kjøper, og flytt den aldri lenger unna.\n\nAppen setter stop-loss rett bak nivået som ga signalet, minst 0,8 og maks 3 ATR unna. Uten stop-loss kan ett tap ødelegge mange gevinster.' },
    { k: ['take-profit', 'take profit', '=tp', 'gevinstmål', 'mål', 'når skal jeg selge'], a: '**Take-profit** er prisen der du tar gevinsten. Appen bruker **3 × risikoen** (3 R): risikerer du 20 €, er målet 60 € før gebyrer. Det var bedre enn både «selg ved nærmeste motstand» og trailing stop i testene på 10 mynter.' },
    { k: ['risiko/belønning', 'risk reward', 'r/r', 'rr', 'risiko belønning'], a: '**Risiko/belønning (R/R)** sammenligner det du kan tape med det du kan vinne. 1 : 3 betyr at du risikerer 1 for å vinne 3.\n\nMed 1 : 3 trenger du bare å vinne **ca. 1 av 4** handler for å gå i null. Appen regner R/R **etter gebyrer** og krever minst 1,5.' },
    { k: ['=r', '1 r', '3 r', 'r-multiple', 'r-enhet'], a: '**1 R** = det du risikerer på én handel. Med 1000 € og 2 % risiko er 1 R = 20 €. Ved +3 R har du tjent 60 €, ved −1 R tapt 20 €. Å regne i R gjør det lett å sammenligne handler.' },
    { k: ['2 %', '2%', 'to prosent', '2 prosent', 'risikoregel', 'hvor mye risikere', 'risikostyring', 'money management'], a: '**2 %-regelen**: Tap aldri mer enn 2 % av kontoen på én handel. Med 1000 € er det maks 20 €.\n\nSelv 10 tap på rad gir da bare ca. 18 % ned – du overlever og kan fortsette. Det er det viktigste i trading: **overleve lenge nok til at fordelen din virker**. Mange erfarne tradere bruker 0,5–1 %.' },
    { k: ['trailing', 'trailing stop', 'flytte stop'], a: '**Trailing stop** følger etter prisen når den går din vei. Jeg testet trailing stop etter +2 R mot fast mål på 3 R: fast mål ga mer (+22,6 R mot +18,7 R) og var mer stabilt. Derfor bruker appen fast 3 R.' },
    { k: ['gebyr', 'fee', 'avgift', 'maker', 'taker', 'kostnad'], a: '**Gebyrer** på Kraken Pro er ca. **0,40 %** per side for taker (markedsordre) og 0,25 % for maker (limit-ordre som ligger i ordreboken), litt lavere ved høyt volum.\n\nTur-retur er det 0,5–0,8 % – derfor er 15m vanskelig: bevegelsene er så små at gebyrene spiser gevinsten. Appen trekker gebyrene fra i alle beregninger.' },
    { k: ['belåning', 'leverage', 'giring', 'margin', 'futures', 'derivat'], a: '**Belåning** (leverage) betyr å handle for mer enn du har. Med 10× belåning er et fall på 10 % nok til å miste alt.\n\nAppen bruker **bare spot uten belåning** – med vilje. De fleste nybegynnere som taper alt, gjør det med futures og belåning.' },
    { k: ['spot'], a: '**Spot** betyr at du kjøper selve mynten og eier den. Du kan ikke tape mer enn du har satt inn, og ingen kan tvangsselge deg. Det er det tryggeste måten å trade krypto på.' },

    // --- ordre og Kraken ---
    { k: ['ordretype', 'limit', 'markedsordre', 'market order', 'ordre', 'stop-ordre'], a: '**Ordretyper**:\n• **Market**: kjøp/selg med en gang til beste pris. Rask, men taker-gebyr og mulig slippage.\n• **Limit**: kjøp/selg bare til din pris eller bedre. Billigere (maker), men kan bli liggende.\n• **Stop-loss**: blir en salgsordre når prisen faller til stopp-nivået.\n• **Take-profit**: selger når prisen når målet.\n\nTips: bruk limit for å kjøpe, og legg inn stop-loss rett etterpå.' },
    { k: ['kraken', 'kraken pro', 'hvordan kjøper jeg', 'kjøpe på kraken', 'legge inn ordre'], a: 'På **Kraken Pro** (når du en dag går over fra papirhandel):\n1. Velg paret, f.eks. BTC/EUR.\n2. Velg **Buy** → **Limit**, skriv inn prisen og mengden fra risikokalkulatoren.\n3. Når kjøpet er gjennomført: legg inn en **Stop loss**-ordre (Sell) på stop-loss-prisen.\n4. Legg inn take-profit som en **Take profit**- eller limit-salgsordre.\n\nSjekk i Kraken om du kan bruke begge samtidig på samme mynter. Hvis ikke: prioriter alltid stop-loss.\n\nAppen kobler seg aldri til kontoen din og bruker ingen API-nøkler.' },
    { k: ['slippage', 'spread', 'ordrebok', 'likviditet', 'bid', 'ask'], a: '**Spread** er forskjellen mellom beste kjøps- og salgspris. **Slippage** er når en markedsordre fylles til en dårligere pris enn du så. **Likviditet** er hvor mye som kan handles uten at prisen flytter seg. BTC/EUR har god likviditet. Små mynter kan ha stor spread.' },

    // --- psykologi ---
    { k: ['fomo', 'psykologi', 'følelser', 'grådig', 'redd', 'panikk', 'disiplin', 'tålmodighet'], a: '**Trading-psykologi** er ofte viktigere enn strategien:\n• **FOMO**: å hoppe inn fordi prisen stiger fort. Vent på oppsettet.\n• **Hevnhandel**: å handle mer etter et tap. Ta pause.\n• **Flytte stop-loss** for å «gi den litt mer plass» er det vanligste store tapet.\n• Følg planen, også når det er kjedelig. WAIT er en god beslutning.' },
    { k: ['journal', 'tradingjournal', 'dagbok', 'notere'], a: 'En **tradingjournal** er der du skriver ned hver handel: hvorfor, nivåer, resultat og hva du følte. Det er den raskeste måten å bli bedre på. Journal-fanen viser simulerte handler og signalloggen. Etter 20–30 handler ser vi på dem sammen.' },
    { k: ['tap', 'tapte', 'taper', 'mange tap', 'tapsrekke'], a: 'Tap er en **normal del** av trading. Med 3 R mål kan du tape 6 av 10 handler og likevel tjene penger. Det viktige er at hvert tap er lite (maks 2 %), og at du følger reglene.\n\nEtter 3 tap på rad: ta en pause og sjekk at du fulgte planen.' },
    { k: ['hvor mye kan jeg tjene', 'bli rik', 'avkastning', 'tjene penger', 'leve av', 'gevinst i måneden'], a: 'Ærlig svar: det vet ingen. De fleste som trader taper penger. Målet de første månedene bør være å **lære og ikke tape**, ikke å tjene mye.\n\nMed 2 % risiko og f.eks. 2 signaler i måneden som i snitt gir +0,5 R, blir det ca. 2 % i måneden – men det kan like gjerne bli minus i en periode. Bruk aldri penger du trenger.' },
    { k: ['papir', 'simulert', 'øve', 'demo', 'øving', 'ekte penger', 'når kan jeg'], a: '**Papirhandel** betyr å handle med liksom-penger etter reglene, for å se om strategien og du selv fungerer. Plan:\n1. 20–30 papirhandler på 4t.\n2. Sammenlign resultatet med backtesten.\n3. Er det positivt og du fulgte reglene: start med et **lite** beløp ekte penger.' },

    // --- krypto ---
    { k: ['bitcoin', 'hva er btc'], a: '**Bitcoin (BTC)** er den første og største kryptovalutaen, laget i 2009. Det vil aldri finnes mer enn 21 millioner BTC. Den har mest likviditet og regnes som minst risikabel av kryptovalutaene – men svinger fortsatt mye.' },
    { k: ['ethereum', 'hva er eth'], a: '**Ethereum (ETH)** er nest størst. Det er en plattform for smarte kontrakter og apper (DeFi, NFT). Den følger ofte bitcoin, men svinger litt mer.' },
    { k: ['altcoin', 'shitcoin', 'memecoin', 'små mynter'], a: '**Altcoins** er alle mynter utenom bitcoin. Mindre mynter kan stige mye, men også falle 90 % og forsvinne. De følger ofte BTC, men sterkere. Skanneren holder seg til 10 store, likvide mynter.' },
    { k: ['stablecoin', 'usdt', 'usdc', 'tether'], a: '**Stablecoins** (USDT, USDC) er mynter som skal være verdt 1 dollar. Tradere bruker dem som «kontanter» mellom handler. Du handler i EUR, så du trenger dem ikke.' },
    { k: ['halving', 'halvering'], a: '**Halving** skjer ca. hvert 4. år: belønningen til bitcoin-minerne halveres, så det kommer færre nye BTC. Den siste var i april 2024. Historisk har det kommet store oppganger 1–1,5 år etter, men det er ingen garanti.' },
    { k: ['bull', 'bear', 'oksemarked', 'bjørnemarked', 'bullish', 'bearish'], a: '**Bullish / bull market** = stigende marked. **Bearish / bear market** = fallende marked. I appen betyr «bullish» at indikatorene peker opp på den tidsrammen.' },
    { k: ['dca', 'spareavtale', 'fast beløp', 'langsiktig', 'hodl', 'holde'], a: '**DCA (Dollar Cost Averaging)** betyr å kjøpe for et fast beløp hver måned, uansett pris. Det krever ingen timing, og historisk har det fungert godt for BTC over mange år. Mange kombinerer: DCA for langsiktig sparing, og en liten del til trading.' },
    { k: ['skatt', 'skattemelding', 'formuesskatt', 'skatteetaten', 'rapportere'], a: '**Skatt på krypto i Norge** (forenklet):\n• **Gevinst** er skattepliktig (22 %), og **tap** gir fradrag.\n• Verdien per 31. desember er med i **formuen**.\n• Du må føre det i skattemeldingen selv. Hver handel er en realisasjon.\n\nHandler du mye, kan et verktøy som henter historikk fra Kraken hjelpe. Sjekk Skatteetaten for detaljer – jeg er ikke skatterådgiver.' },
    { k: ['lommebok', 'wallet', 'sikkerhet konto', 'hack', '2fa', 'svindel', 'scam'], a: '**Sikkerhet**:\n• Slå på **2FA** (helst med app eller sikkerhetsnøkkel) på Kraken.\n• Gi aldri bort passord, gjenopprettingsord eller API-nøkler.\n• Ingen seriøs aktør lover garantert avkastning. «Signalgrupper» og «bots» som krever penger er ofte svindel.\n• Lag aldri API-nøkler med **uttaksrett**.' },
    { k: ['bot', 'automatisk handel', 'auto trade', 'handle automatisk', 'robot'], a: 'Appen handler **aldri automatisk** – det er en av sikkerhetsreglene dine. Den analyserer, varsler og simulerer. Du godkjenner alt selv. Det beskytter deg mot feil i koden og mot å miste kontrollen.' },
    { k: ['nyheter', 'fundamental', 'makro', 'renten', 'fed', 'etf'], a: 'Appen bruker bare **teknisk analyse** (pris og volum). Nyheter som rentebeslutninger, ETF-strømmer eller regulering kan flytte markedet kraftig. Vær ekstra forsiktig rundt store hendelser – stop-loss er beskyttelsen din.' },
    { k: ['aksje', 'aksjer', 'nasdaq', 's&p', 'forex', 'gull', 'xauusd', 'eurusd'], a: 'Appen henter bare krypto fra Kraken. Den samme tekniske analysen virker i prinsippet på aksjer, gull og valuta, men de har andre åpningstider, gebyrer og meglere. Hold deg til én ting til du kan den godt.' },
  ];

  const SUGGEST = ['Var det noen signaler i natt?', 'Hva sier analysen nå?', 'Hvor mye kan jeg kjøpe?', 'Hvilke mynter er interessante?', 'Hva er RSI?', 'Hva gjør jeg når jeg får BUY-varsel?', 'Forklar stop-loss', 'Hvordan virker strategien?', 'Hvordan går papirhandelen?'];

  async function answer(input, ctx) {
    const q = norm(input);
    if (!q) return { text: 'Skriv et spørsmål, så skal jeg prøve å svare.' };
    // Spørsmål om hva som har skjedd («var det noen signaler i natt?»)
    const range = timeRange(q);
    if ((range && HIST_WORDS.test(q)) || (HIST_ASK.test(q) && HIST_WORDS.test(q)) || /siste signal|forrige signal|når kom (det )?(et )?signal/.test(q)) {
      const r = await historyAnswer(ctx, q, range);
      return typeof r === 'string' ? { text: r } : r;
    }
    const explain = EXPLAIN.some(k => q.includes(k));
    const now = LIVE.some(k => has(q, k));
    let best = null, bestScore = 0;
    for (const e of KB) {
      let s = 0;
      for (const k of e.k) if (has(q, k)) s += 1 + (k.length >= 5 ? 1 : 0) + (k.includes(' ') ? 1 : 0);
      if (!s) continue;
      if (e.live && now) s += 2;
      if (!e.live && explain && !now) s += 2;
      if (e.live && explain && !now) s -= 1;
      if (s > bestScore) { best = e; bestScore = s; }
    }
    // Spør om en bestemt mynt («hva med ETH?») – med mindre det er et forklaringsspørsmål.
    const pair = findCoin(q);
    if (pair && !(explain && best && !best.live && bestScore >= 3)) {
      const r = live.coin(ctx, q, pair);
      return typeof r === 'string' ? { text: r } : r;
    }
    if (!best) {
      return { text: 'Det er jeg ikke sikker på. 🤔 Jeg er en innebygd assistent og kjenner trading-begreper, strategien i appen og markedsdataene her – men ikke alt.\n\nPrøv å spørre litt annerledes, for eksempel «hva er volum?», «hva sier analysen nå?» eller «hva med SOL?».' };
    }
    if (best.live) {
      const r = live[best.live](ctx, q);
      return typeof r === 'string' ? { text: r } : r;
    }
    return { text: best.a };
  }

  root.Assistant = { answer, timeRange, SUGGEST, KB };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Assistant;
})(typeof window !== 'undefined' ? window : globalThis);
