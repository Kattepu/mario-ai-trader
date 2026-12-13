// Forskningsverktøy for strategien.
// Kjør:  node tools/forskning.js <datamappe> '<opts som JSON>' [detaljer]
// Mynt 1–5 = treningsmynter (reglene justeres på disse)
// Mynt 6–10 = kontrollmynter (strategien er aldri tilpasset disse)
const fs = require('fs'), path = require('path');
const A = require('../js/analysis.js');
const DIR = process.argv[2];
const OPTS = JSON.parse(process.argv[3] || '{}');
const DETAIL = process.argv[4] === 'detaljer';
const TRAIN = ['XBTEUR', 'ETHEUR', 'SOLEUR', 'XRPEUR', 'ADAEUR'];
const TEST = ['DOTEUR', 'LINKEUR', 'LTCEUR', 'XDGEUR', 'AVAXEUR'];
const FEE = 0.004;
// Utgangsvalg (ikke en del av analysen): EXIT.tpR = fast mål i R,
// EXIT.trailAt = start trailing stop når handelen er så mange R i pluss (ingen fast mål),
// EXIT.maxBars = maks antall candles en handel holdes.
const EXIT = Object.assign({ tpR: null, trailAt: null, maxBars: 48 }, OPTS.exit || {});
delete OPTS.exit;
const MAXBARS = EXIT.maxBars;

// Backtest med ekstra diagnose: hvor langt gikk handelen i riktig retning (MFE)
// før den ble stoppet, og nådde prisen målet senere likevel?
function run(k, opts) {
  const out = [];
  let i = A.CFG.minCandles;
  while (i < k.length - 1) {
    const a = A.analyze(k.slice(0, i + 1), Object.assign({ fee: FEE }, opts));
    if (a.signal === 'WAIT') { i++; continue; }
    const { entry, dir } = a.levels, risk = Math.abs(entry - a.levels.stop);
    let stop = a.levels.stop;
    const tp = EXIT.trailAt ? Infinity * dir : EXIT.tpR ? entry + dir * EXIT.tpR * risk : a.levels.tp;
    let outcome = 'open', exit = k[Math.min(i + MAXBARS, k.length - 1)].c, j = i + 1, mfe = 0;
    for (; j < k.length && j <= i + MAXBARS; j++) {
      const c = k[j];
      if (dir === 1 ? c.l <= stop : c.h >= stop) { exit = stop; outcome = dir * (exit - entry) > 0 ? 'win' : 'loss'; break; }
      if (dir === 1 ? c.h >= tp : c.l <= tp) { outcome = 'win'; exit = tp; break; }
      mfe = Math.max(mfe, dir * ((dir === 1 ? c.h : c.l) - entry) / risk);
      // Trailing stop: når handelen har vært +trailAt R, følger stop-loss etter med 1 R avstand.
      if (EXIT.trailAt && mfe >= EXIT.trailAt) stop = dir === 1 ? Math.max(stop, entry + (mfe - 1) * risk) : Math.min(stop, entry - (mfe - 1) * risk);
    }
    let laterTp = false;
    if (outcome === 'loss') for (let m = j + 1; m < k.length && m <= i + MAXBARS; m++) if (dir === 1 ? k[m].h >= tp : k[m].l <= tp) { laterTp = true; break; }
    const R = (dir * (exit - entry) - FEE * (entry + exit)) / risk;
    out.push({ maxR: mfe, t: k[i].t, sig: a.signal, trig: a.trigger, R, outcome, mfe, laterTp, bars: j - i, trend: a.trend, htf: a.htfTrend });
    i = j + 1;
  }
  return out;
}

function stats(tr) {
  const n = tr.length, w = tr.filter(t => t.outcome === 'win').length, l = tr.filter(t => t.outcome === 'loss').length;
  const sum = tr.reduce((s, t) => s + t.R, 0);
  const gp = tr.filter(t => t.R > 0).reduce((s, t) => s + t.R, 0), gl = -tr.filter(t => t.R < 0).reduce((s, t) => s + t.R, 0);
  let eq = 0, peak = 0, dd = 0;
  tr.sort((a, b) => a.t - b.t).forEach(t => { eq += t.R; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); });
  return { n, w, l, hit: n ? (w / Math.max(1, w + l) * 100) : 0, sum, avg: n ? sum / n : 0, pf: gl ? gp / gl : (gp ? 99 : 0), dd };
}
const f = s => `${String(s.n).padStart(3)} handler | treff ${String(Math.round(s.hit)).padStart(3)} % | sum ${s.sum.toFixed(1).padStart(6)} R | snitt ${s.avg.toFixed(2).padStart(5)} R | PF ${s.pf.toFixed(2).padStart(5)} | maks nedtur ${s.dd.toFixed(1)} R`;

const groups = { trening: [], kontroll: [] };
for (const tf of [60, 240]) for (const p of TRAIN.concat(TEST)) {
  const file = path.join(DIR, `${p}-${tf}.json`);
  if (!fs.existsSync(file)) continue;
  const tr = run(JSON.parse(fs.readFileSync(file, 'utf8')), OPTS).map(t => Object.assign(t, { p, tf }));
  (TRAIN.includes(p) ? groups.trening : groups.kontroll).push(...tr);
}
const all = groups.trening.concat(groups.kontroll);
console.log('opts', JSON.stringify(OPTS), 'exit', JSON.stringify(EXIT));
{ const wins = all.filter(t => t.R > 0); console.log(`  snittgevinst ${(wins.reduce((s, t) => s + t.R, 0) / Math.max(1, wins.length)).toFixed(2)} R · største gevinst ${Math.max(0, ...wins.map(t => t.R)).toFixed(2)} R`); }
console.log('  TRENING  ', f(stats(groups.trening)));
console.log('  KONTROLL ', f(stats(groups.kontroll)));
for (const tf of [60, 240]) console.log(`  alle ${tf === 60 ? '1t' : '4t'}   `, f(stats(all.filter(t => t.tf === tf))));
{ const ts = all.map(t => t.t).sort((a, b) => a - b), mid = ts[Math.floor(ts.length / 2)] || 0;
  console.log('  første halvdel', f(stats(all.filter(t => t.t < mid))));
  console.log('  andre halvdel ', f(stats(all.filter(t => t.t >= mid)))); }
for (const s of ['BUY', 'SELL']) console.log(`  alle ${s.padEnd(4)} `, f(stats(all.filter(t => t.sig === s))));
if (DETAIL) {
  const losses = all.filter(t => t.outcome === 'loss');
  console.log(`\nTap: ${losses.length}`);
  console.log(`  rakk +0,5 R før stop: ${losses.filter(t => t.mfe >= 0.5).length} · rakk +1 R: ${losses.filter(t => t.mfe >= 1).length} · gikk rett mot oss (<0,25 R): ${losses.filter(t => t.mfe < 0.25).length}`);
  console.log(`  stoppet ut, men nådde målet senere: ${losses.filter(t => t.laterTp).length}`);
  console.log(`  tap stoppet ut innen 3 candles: ${losses.filter(t => t.bars <= 3).length}`);
  for (const g of ['breakout', 'reversal']) console.log(`  trigger ${g.padEnd(9)}`, f(stats(all.filter(t => t.trig === g))));
  for (const g of ['bullish', 'bearish', 'sideways']) console.log(`  trend ${g.padEnd(9)}  `, f(stats(all.filter(t => t.trend === g))));
}
