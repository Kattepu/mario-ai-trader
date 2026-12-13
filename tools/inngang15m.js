/*
 * Forskning: bedre inngang på 15m etter et 4t-signal?
 * --------------------------------
 * 1. Finner alle 4t-signaler (backtest, én handel om gangen) på 10 mynter.
 * 2. Henter ALLE enkelthandler fra Kraken rundt hvert signal (Trades-API-et går
 *    langt tilbake, i motsetning til 15m-candles) og bygger 15m-candles av dem.
 * 3. Sammenligner måter å gå inn på. Stop-loss og take-profit er de samme
 *    PRISENE som i 4t-signalet; bare inngangen endres.
 * Bruk: NODE_USE_ENV_PROXY=1 node tools/inngang15m.js
 */
const fs = require('fs');
const path = require('path');
const A = require('../js/analysis.js');
const I = require('../js/indicators.js');
const COINS = require('../js/coins.js');

const DIR = path.join(__dirname, '..', 'data', 'trades');
const TRAIN = ['XBTEUR', 'ETHEUR', 'SOLEUR', 'XRPEUR', 'ADAEUR'];
const FEE = 0.004, WAIT_H = 24, Q = 900; // 15 min
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(url) {
  for (let i = 0; i < 6; i++) {
    const j = await (await fetch(url)).json();
    if (!j.error || !j.error.length) return j.result;
    if (!/Too many/i.test(j.error.join())) throw new Error(j.error.join());
    await sleep(5000 * (i + 1));
  }
  throw new Error('Kraken: for mange forespørsler');
}
async function ohlc(pair, tf) {
  const r = await api(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${tf}`);
  return r[Object.keys(r).find(k => k !== 'last')].map(x => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[6] }));
}
// Alle handler fra `from` til `to` (sekunder), lagret på disk.
async function trades(pair, from, to) {
  const f = path.join(DIR, `${pair}-${from}-${to}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f));
  const out = [];
  let since = BigInt(from) * 1000000000n;
  for (let n = 0; n < 400; n++) {
    const r = await api(`https://api.kraken.com/0/public/Trades?pair=${pair}&since=${since}`);
    const list = r[Object.keys(r).find(k => k !== 'last')];
    for (const t of list) out.push([+t[0], +t[1], +t[2]]);
    await sleep(1100);
    if (!list.length || +list[list.length - 1][2] >= to) break;
    since = BigInt(r.last);
  }
  const res = out.filter(t => t[2] >= from && t[2] < to);
  fs.writeFileSync(f, JSON.stringify(res));
  return res;
}
function candles15(tr, from, to) {
  const out = [];
  for (let s = from; s < to; s += Q) out.push({ t: s, o: null, h: -Infinity, l: Infinity, c: null, v: 0 });
  for (const [p, v, t] of tr) {
    const k = out[Math.floor((t - from) / Q)]; if (!k) continue;
    if (k.o == null) k.o = p; k.h = Math.max(k.h, p); k.l = Math.min(k.l, p); k.c = p; k.v += v;
  }
  for (let i = 0; i < out.length; i++) if (out[i].o == null) { const p = i ? out[i - 1].c : tr[0][0]; Object.assign(out[i], { o: p, h: p, l: p, c: p }); }
  return out;
}

// Etter inngang: følg 15m-candlene i ventevinduet, deretter 4t-candlene.
function exitFrom(entry, s, after15, big) {
  const { dir, stop, tp } = s;
  const walk = list => { for (const k of list) {
    if (dir === 1 ? k.l <= stop : k.h >= stop) return stop;
    if (dir === 1 ? k.h >= tp : k.l <= tp) return tp;
  } return null; };
  let x = walk(after15); if (x != null) return x;
  x = walk(big); if (x != null) return x;
  return big.length ? big[big.length - 1].c : entry; // fortsatt åpen: siste pris
}
const R = (s, entry, exit) => (s.dir * (exit - entry) - FEE * (entry + exit)) / Math.abs(s.entry - s.stop);

const VARIANTS = {
  'Som i dag (kjøp ved signal)': (s, c) => ({ i: 0, price: s.entry }),
  'Limit 0,25 ATR bedre (24 t)': (s, c) => limit(s, c, 0.25),
  'Limit 0,5 ATR bedre (24 t)': (s, c) => limit(s, c, 0.5),
  'Limit 1 ATR bedre (24 t)': (s, c) => limit(s, c, 1),
  '15m-tilbakefall + snu': (s, c) => {
    // vent til prisen har gått minst 0,3 ATR mot oss, kjøp når en 15m-candle lukker over forrige candles topp (SELL: under bunn)
    let dipped = false;
    for (let i = 1; i < c.length; i++) {
      const k = c[i], p = c[i - 1];
      if (s.dir === 1 ? k.l <= s.stop || k.h >= s.tp : k.h >= s.stop || k.l <= s.tp) return null; // traff stop/mål før inngang: dropp
      if (s.dir === 1 ? k.l <= s.entry - 0.3 * s.atr : k.h >= s.entry + 0.3 * s.atr) dipped = true;
      if (dipped && (s.dir === 1 ? k.c > p.h : k.c < p.l)) return { i: i + 1, price: k.c };
    }
    return null;
  },
};
function limit(s, c, m) {
  const lim = s.entry - s.dir * m * s.atr;
  if (s.dir === 1 ? lim <= s.stop : lim >= s.stop) return null;
  for (let i = 0; i < c.length; i++) {
    const k = c[i];
    if (s.dir === 1 ? k.l <= lim : k.h >= lim) return { i, price: lim, same: true };
    if (s.dir === 1 ? k.h >= s.tp : k.l <= s.tp) return null; // stakk av til målet uten oss
  }
  return null;
}

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const rows = [];
  for (const coin of COINS) {
    const big = (await ohlc(coin.pair, 240)).slice(0, -1); await sleep(1100);
    const at = I.atr(big, 14);
    const bt = A.backtest(big, 1000, { fee: FEE }).trades;
    console.log(`${coin.name}: ${bt.length} signaler`);
    for (const t of bt) {
      const idx = big.findIndex(k => k.t === t.t), start = t.t + 14400, end = start + WAIT_H * 3600;
      const s = { dir: t.signal === 'BUY' ? 1 : -1, entry: t.entry, stop: t.stop, tp: t.tp, atr: at[idx] };
      let c;
      try { c = candles15(await trades(coin.pair, start, end), start, end); } catch (e) { console.log('  feil', e.message); continue; }
      const later = big.filter(k => k.t >= end);
      const res = {};
      for (const [name, fn] of Object.entries(VARIANTS)) {
        const e = fn(s, c);
        if (!e) { res[name] = null; continue; }
        // samme 15m-candle som fyllingen: sjekk stop først (forsiktig)
        const after = c.slice(e.same ? e.i : e.i);
        res[name] = R(s, e.price, exitFrom(e.price, s, after, later));
      }
      rows.push({ coin: coin.name, pair: coin.pair, t: t.t, res });
      process.stdout.write('.');
    }
    console.log();
  }
  fs.writeFileSync(path.join(DIR, '..', 'inngang15m.json'), JSON.stringify(rows, null, 1));
  const mid = rows.map(r => r.t).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  const sum = (list, k) => { const v = list.map(r => r.res[k]).filter(x => x != null); return { n: v.length, R: v.reduce((a, b) => a + b, 0), win: v.filter(x => x > 0).length }; };
  const f = x => (x >= 0 ? '+' : '') + x.toFixed(1);
  console.log('\nVariant                         | handler | treff | alle R | trening | kontroll | 1. halvdel | 2. halvdel');
  for (const k of Object.keys(VARIANTS)) {
    const a = sum(rows, k), tr = sum(rows.filter(r => TRAIN.includes(r.pair)), k), ko = sum(rows.filter(r => !TRAIN.includes(r.pair)), k);
    const h1 = sum(rows.filter(r => r.t < mid), k), h2 = sum(rows.filter(r => r.t >= mid), k);
    console.log(`${k.padEnd(32)}| ${String(a.n).padStart(3)}/${rows.length} | ${String(a.win).padStart(5)} | ${f(a.R).padStart(6)} | ${f(tr.R).padStart(7)} | ${f(ko.R).padStart(8)} | ${f(h1.R).padStart(10)} | ${f(h2.R).padStart(10)}`);
  }
})();
