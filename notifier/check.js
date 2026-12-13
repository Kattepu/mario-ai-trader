/*
 * Mario AI Trader – varsler
 * --------------------------------
 * Kjøres automatisk av GitHub Actions (se .github/workflows/varsler.yml).
 * 1. Henter offentlige BTC/EUR-candles fra Kraken for hver tidsramme.
 * 2. Kjører NØYAKTIG samme analyse som appen (js/analysis.js).
 * 3. Sender push-varsel til iPhonen hvis siste lukkede candle gir BUY eller SELL.
 * Den handler ALDRI. Den sender bare et varsel.
 *
 * Hemmeligheter (legges inn i GitHub → Settings → Secrets and variables → Actions):
 *   VAPID_PRIVATE_KEY  – privat nøkkel for push (aldri i koden!)
 *   PUSH_SUBSCRIPTION  – «varsel-nøkkelen» du kopierer fra appen
 */
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const A = require('../js/analysis.js');

const VAPID_PUBLIC_KEY = 'BJLXTMDgB0on8E_XNMSG1-MW-_U6JFQfMCvSWQGqqgyTgzAolgQHztYfUBmN41f8541SPq2MEe4RGHCbkh_hh5A';
const APP_URL = 'https://kattepu.github.io/mario-ai-trader/';
const TIMEFRAMES = (process.env.TIMEFRAMES || '60,240').split(',').map(Number);
const FEE = parseFloat(process.env.FEE || '0.004');
const TEST = process.env.TEST === 'true';
const STATE_FILE = path.join(__dirname, 'state.json');
const NAMES = { 15: '15m', 60: '1t', 240: '4t' };
const fmt = n => Math.round(n).toLocaleString('nb-NO');

async function candles(tf) {
  const r = await fetch(`https://api.kraken.com/0/public/OHLC?pair=XBTEUR&interval=${tf}`);
  const j = await r.json();
  if (j.error && j.error.length) throw new Error(j.error.join(', '));
  const key = Object.keys(j.result).find(k => k !== 'last');
  return j.result[key].map(x => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[6] }));
}

function subscriptions() {
  const raw = (process.env.PUSH_SUBSCRIPTION || '').trim();
  if (!raw) return [];
  const v = JSON.parse(raw);
  return Array.isArray(v) ? v : [v];
}

async function send(payload) {
  const subs = subscriptions();
  if (!subs.length || !process.env.VAPID_PRIVATE_KEY) {
    console.log('  (Ingen PUSH_SUBSCRIPTION/VAPID_PRIVATE_KEY satt – ville sendt:)', payload.title, '–', payload.body);
    return false;
  }
  webpush.setVapidDetails(APP_URL, VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY.trim());
  let ok = false;
  for (const s of subs) {
    try {
      await webpush.sendNotification(s, JSON.stringify(payload), { TTL: 3600, urgency: 'high' });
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
  const now = Date.now() / 1000;
  const summary = [];
  let failed = false;

  for (const tf of TIMEFRAMES) {
    const name = NAMES[tf] || tf + 'm';
    try {
      const closed = (await candles(tf)).filter(k => k.t + tf * 60 <= now); // bare lukkede candles
      const a = A.analyze(closed, { fee: FEE });
      const last = closed[closed.length - 1];
      const age = now - (a.time + tf * 60); // sekunder siden candlen lukket
      console.log(`${name}: ${a.signal} (${a.confidence} %), pris ${fmt(last.c)}, candle lukket for ${Math.round(age / 60)} min siden`);
      summary.push(`${name}: ${a.signal} (${a.confidence} %)`);

      // Varsle bare om NYE signaler (ikke samme candle to ganger, og ikke gamle signaler).
      const fresh = age < Math.max(tf * 60, 2700);
      if (a.signal !== 'WAIT' && fresh && state[tf] !== a.time) {
        const L = a.levels;
        await send({
          title: `${a.signal} BTC/EUR (${name}) · ${a.confidence} %`,
          body: `Inngang ${fmt(L.entry)} · Stop-loss ${fmt(L.stop)} · Take-profit ${fmt(L.tp)} · R/R 1:${L.rr.toFixed(1).replace('.', ',')}. Kontroller i appen før du godkjenner.`,
          url: `${APP_URL}?tf=${tf}`,
          tag: `signal-${tf}-${a.time}`,
        });
        state[tf] = a.time;
      }
    } catch (e) {
      failed = true;
      console.log(`${name}: FEIL – ${e.message}`);
    }
  }

  if (TEST) {
    const ok = await send({
      title: 'Testvarsel fra Mario AI Trader ✅',
      body: `Varsler virker! Nå: ${summary.join(' · ') || 'ingen data'}`,
      url: APP_URL, tag: 'test',
    });
    if (!ok) failed = true;
  }

  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
  if (failed) process.exitCode = 1;
})();
