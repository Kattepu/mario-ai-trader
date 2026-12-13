/*
 * Mario AI Trader – varsler
 * --------------------------------
 * Kjøres automatisk av GitHub Actions (se .github/workflows/varsler.yml).
 * 1. Henter offentlige candles fra Kraken for 10 mynter (js/coins.js) og hver tidsramme.
 * 2. Kjører NØYAKTIG samme analyse som appen (js/analysis.js).
 * 3. Sender push-varsel til iPhonen når:
 *    - analysen gir BUY eller SELL (alle tidsrammer i TIMEFRAMES), eller
 *    - AI-radaren ser noe verdt å følge med på (bare RADAR_TF, samlet i ÉTT varsel):
 *      RSI under 30/over 70, brudd med volum, kraftig volum, trendskifte, oppsett som nærmer seg.
 * Den handler ALDRI. Den sender bare et varsel.
 *
 * Hemmelighet (GitHub → Settings → Secrets and variables → Actions):
 *   VARSEL_NOKKEL – «varsel-nøkkelen» du kopierer fra appen (kortet Varsler).
 *   Den inneholder varsel-adressen til telefonen og en privat nøkkel som
 *   telefonen selv laget. Den ligger aldri i koden.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const A = require('../js/analysis.js');
const COINS = require('../js/coins.js');

const APP_URL = 'https://kattepu.github.io/mario-ai-trader/';
const TIMEFRAMES = (process.env.TIMEFRAMES || '60,240').split(',').map(Number);
const FEE = parseFloat(process.env.FEE || '0.004');
const RADAR_TF = (process.env.RADAR_TF || '240').split(',').filter(Boolean).map(Number);
const RADAR_KINDS = (process.env.RADAR_KINDS || 'setup,breakout,trend,volume,rsi').split(',');
const TEST = process.env.TEST === 'true';
const TEST_BUY = process.env.TEST_BUY === 'true'; // send et eksempel på et BUY-varsel (merket TEST)
const STATE_FILE = path.join(__dirname, 'state.json');
const NAMES = { 15: '15m', 60: '1t', 240: '4t' };
const fmt = A.fmt;
const wait = ms => new Promise(r => setTimeout(r, ms));

async function candles(pair, tf) {
  const r = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${tf}`);
  const j = await r.json();
  if (j.error && j.error.length) throw new Error(j.error.join(', '));
  const key = Object.keys(j.result).find(k => k !== 'last');
  return j.result[key].map(x => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[6] }));
}

// Leser VARSEL_NOKKEL: { sub, key } – eller en liste av dem for flere telefoner.
function receivers() {
  const raw = (process.env.VARSEL_NOKKEL || '').trim();
  if (!raw) return [];
  const v = JSON.parse(raw);
  return (Array.isArray(v) ? v : [v]).map(r => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(r.key, 'base64url'));
    return { sub: r.sub, vapid: { subject: APP_URL, publicKey: ecdh.getPublicKey('base64url'), privateKey: r.key } };
  });
}

async function send(payload) {
  let list;
  try { list = receivers(); } catch (e) { console.log('  ✗ VARSEL_NOKKEL er ugyldig – kopier den på nytt fra appen.', e.message); return false; }
  if (!list.length) {
    console.log('  (Ingen VARSEL_NOKKEL satt – ville sendt:)', payload.title, '–', payload.body);
    return false;
  }
  let ok = false;
  for (const r of list) {
    try {
      await webpush.sendNotification(r.sub, JSON.stringify(payload), { TTL: 3600, urgency: 'high', vapidDetails: r.vapid });
      ok = true;
      console.log('  ✓ Varsel sendt:', payload.title);
    } catch (e) {
      console.log('  ✗ Varsel feilet:', e.statusCode || '', e.body || e.message);
      if (e.statusCode === 404 || e.statusCode === 410) console.log('    Varsel-nøkkelen er utløpt. Slå varsler av og på i appen og lim inn den nye nøkkelen.');
    }
  }
  return ok;
}

(async () => {
  const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {};
  // Gammelt format (bare BTC): { "60": tid } → { "XBTEUR-60": tid }
  for (const k of Object.keys(state)) if (/^\d+$/.test(k)) { state['XBTEUR-' + k] = state[k]; delete state[k]; }
  const now = Date.now() / 1000;
  const summary = [];
  let errors = 0, total = 0, btc4 = null;

  for (const tf of TIMEFRAMES) {
    const name = NAMES[tf] || tf + 'm';
    const radar = [];
    for (const coin of COINS) {
      total++;
      try {
        const closed = (await candles(coin.pair, tf)).filter(k => k.t + tf * 60 <= now); // bare lukkede candles
        const ev = A.events(closed, { fee: FEE });
        const a = A.analyze(closed, { fee: FEE });
        const age = now - (a.time + tf * 60); // sekunder siden candlen lukket
        const fresh = age < Math.max(tf * 60, 2700);
        console.log(`${name} ${coin.name}: ${a.signal} (${a.confidence} %) · radar: ${ev.map(e => e.short).join(', ') || '–'}${fresh ? '' : ' (gammel candle)'}`);
        if (coin.pair === 'XBTEUR') summary.push(`BTC ${name}: ${a.signal}`);
        if (coin.pair === 'XBTEUR' && tf === 240) btc4 = { a, price: closed[closed.length - 1].c };

        // 1) Ekte signal: eget varsel, bare én gang per candle.
        const key = `${coin.pair}-${tf}`;
        if (a.signal !== 'WAIT' && fresh && state[key] !== a.time) {
          const L = a.levels;
          await send({
            title: `${a.signal} ${coin.name}/EUR (${name}) · ${a.confidence} %`,
            body: `Inngang ${fmt(L.entry)} · Stop-loss ${fmt(L.stop)} · Take-profit ${fmt(L.tp)} · R/R 1:${L.rr.toFixed(1).replace('.', ',')}. Kontroller i appen før du godkjenner.`,
            url: `${APP_URL}?coin=${coin.pair}&tf=${tf}`, // åpner mynten rett i chartet
            tag: `signal-${key}-${a.time}`,
          });
          state[key] = a.time;
        }

        // 2) Radar: samles og sendes som ett varsel etterpå.
        if (RADAR_TF.includes(tf) && fresh) {
          const seenKey = `radar-${key}`, seen = state[seenKey] || {};
          const list = A.quiet(ev.filter(e => e.kind !== 'signal' && RADAR_KINDS.includes(e.kind)), seen, tf * 60);
          if (Object.keys(seen).length) state[seenKey] = seen;
          list.forEach(e => radar.push(Object.assign({ coin: coin.name }, e)));
        }
      } catch (e) {
        errors++;
        console.log(`${name} ${coin.name}: FEIL – ${e.message}`);
      }
      await wait(1100); // Kraken tillater ca. 1 forespørsel i sekundet
    }

    if (radar.length) {
      radar.sort((x, y) => y.prio - x.prio);
      const lines = radar.slice(0, 5).map(e => `${e.dir > 0 ? '▲' : e.dir < 0 ? '▼' : '•'} ${e.coin}: ${e.short}`);
      if (radar.length > 5) lines.push(`+ ${radar.length - 5} til i appen`);
      await send({
        title: `AI-radar ${name}: ${radar.length} ting å følge med på`,
        body: lines.join('\n') + '\nIkke kjøpssignaler – se Skanner i appen.',
        url: `${APP_URL}?tab=skanner&stf=${tf}`,
        tag: `radar-${tf}-${Math.floor(now / (tf * 60))}`,
      });
    }
  }

  // Eksempel på et BUY-varsel: ekte BTC-pris, nivåer etter samme regler
  // (stop 1,5 ATR under, take-profit 3 R). Tydelig merket TEST – ikke et signal.
  if (TEST_BUY && btc4 && btc4.a.ind && btc4.a.ind.atr) {
    const entry = btc4.price, stop = entry - 1.5 * btc4.a.ind.atr, tp = entry + 3 * (entry - stop);
    const ok = await send({
      title: `🧪 ØVELSE · BUY BTC/EUR (4t) · 72 %`,
      body: `🤖 Roboten vil kjøpe for deg: inngang ${fmt(entry)} · stop-loss ${fmt(stop)} · take-profit ${fmt(tp)}. Trykk for å se planen og godkjenne med PIN. Øvelse med lekepenger.`,
      url: `${APP_URL}?coin=XBTEUR&tf=240&ovelse=1`,
      tag: 'test-buy',
    });
    if (!ok) errors = total;
  }

  if (TEST) {
    const ok = await send({
      title: 'Testvarsel fra Mario AI Trader ✅',
      body: `Varsler virker! Nå: ${summary.join(' · ') || 'ingen data'}`,
      url: APP_URL, tag: 'test',
    });
    if (!ok) errors = total;
  }

  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
  if (errors > total / 2) process.exitCode = 1; // mange feil = noe er galt (én mynt som feiler er greit)
})();
