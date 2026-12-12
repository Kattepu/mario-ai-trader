// Kjør med:  node tests/run-tests.js
// Tester at indikatorene og analysen oppfører seg riktig.
const assert = require('assert');
const I = require('../js/indicators.js');
const A = require('../js/analysis.js');
const Demo = require('../js/demo.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const mk = closes => closes.map((c, i) => ({ t: i * 900, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c) + 1, l: Math.min(c, i ? closes[i - 1] : c) - 1, c, v: 10 }));

console.log('Indikatorer');
test('SMA regner riktig snitt', () => {
  const s = I.sma([1, 2, 3, 4, 5], 3);
  assert.deepStrictEqual(s.slice(0, 2), [null, null]);
  close(s[2], 2); close(s[4], 4);
});
test('RSI er 100 når prisen bare stiger', () => {
  const r = I.rsi(Array.from({ length: 30 }, (_, i) => 100 + i), 14);
  close(r[29], 100);
});
test('RSI er 0 når prisen bare faller', () => {
  const r = I.rsi(Array.from({ length: 30 }, (_, i) => 100 - i), 14);
  close(r[29], 0);
});
test('RSI ligger mellom 0 og 100 på tilfeldige data', () => {
  const r = I.rsi(Demo.generate(300).map(k => k.c), 14).filter(x => x != null);
  assert.ok(r.every(x => x >= 0 && x <= 100));
});
test('RSI matcher kjent referanseverdi (Wilder)', () => {
  // Klassisk eksempel fra StockCharts sin RSI-forklaring. Tabellen deres runder
  // av mellomregningene og viser 70,53; uten avrunding blir svaret 70,46.
  const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  close(I.rsi(c, 14)[14], 70.46, 0.01);
});
test('ATR er positiv', () => {
  const a = I.atr(Demo.generate(100), 14);
  assert.ok(a[99] > 0);
});
test('Pivot-punkter finner en tydelig topp', () => {
  const p = I.pivots(mk([1, 2, 3, 4, 10, 4, 3, 2, 1]), 3);
  assert.strictEqual(p.highs.length, 1);
  assert.strictEqual(p.highs[0].i, 4);
});
test('Volum-ratio er 3 når siste candle har 3x volum', () => {
  const k = mk(Array.from({ length: 25 }, () => 100));
  k[24].v = 30;
  close(I.volume(k, 20).ratio, 3);
});

console.log('Analyse');
test('For lite data gir WAIT', () => {
  assert.strictEqual(A.analyze(Demo.generate(30)).signal, 'WAIT');
});
test('Én stor grønn candle i et flatt marked gir IKKE BUY', () => {
  const k = mk(Array.from({ length: 120 }, (_, i) => 100 + (i % 2)));
  k.push({ t: 120 * 900, o: 100, h: 106, l: 100, c: 105.5, v: 10 });
  assert.notStrictEqual(A.analyze(k).signal, 'BUY');
});
test('BUY/SELL har alltid stop, target og R/R ≥ 1,5', () => {
  const k = Demo.generate(700);
  for (let i = 100; i < k.length; i += 3) {
    const a = A.analyze(k.slice(0, i));
    if (a.signal === 'WAIT') continue;
    const L = a.levels;
    assert.ok(L.rr >= 1.5, 'rr ' + L.rr);
    if (a.signal === 'BUY') assert.ok(L.stop < L.entry && L.tp > L.entry);
    else assert.ok(L.stop > L.entry && L.tp < L.entry);
    assert.ok(a.confidence >= A.CFG.minConfidence);
  }
});
test('Backtest kjører og gir gyldige tall', () => {
  const r = A.backtest(Demo.generate(500));
  assert.ok(r.count >= 0 && r.winRate >= 0 && r.winRate <= 100);
  console.log(`    (demo-backtest: ${r.count} signaler, ${r.wins} treff, ${r.losses} bom, sum ${r.totalR.toFixed(2)} R)`);
});

console.log(`\n${passed} tester bestått` + (process.exitCode ? ' – NOEN FEILET' : ' – alt OK'));
