// Tester for ordre-serveren – kjør med: cd ordre && npm test
// Bruker en falsk Kraken og falsk lagring, så ingen ekte ordre eller nøkler trengs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { krakenSign, tikk, makeDb, makeKraken } from '../src/core.js';
import { handle } from '../src/index.js';

const F = JSON.parse(fs.readFileSync(new URL('./fixture.json', import.meta.url)));
const SIG = F.candles[F.i]; // candlen som ga BUY
const NOW = (SIG.t + F.tf * 60 + 600) * 1000; // 10 min etter at den lukket
let pass = 0;
const test = async (name, fn) => { await fn(); pass++; console.log('  ✓ ' + name); };
const enc = new TextEncoder();
const b64u = u8 => Buffer.from(u8).toString('base64url');

// ---------- falsk lagring og falsk Kraken ----------
function fakeKV() { const m = new Map(); return { m, get: async k => m.has(k) ? m.get(k) : null, put: async (k, v) => { m.set(k, v); } }; }
function fakeKraken({ hasKey = false, ask, oneMin = [] } = {}) {
  const calls = [];
  return {
    calls, hasKey,
    candles: async (pair, tf) => tf === 1 ? oneMin : F.candles.slice(0, F.i + 2),
    ticker: async () => ({ ask, bid: ask * 0.999, last: ask }),
    pairInfo: async () => ({ lot: 8, dec: 2, min: 0.02, costmin: 0.5 }),
    eur: async () => 1000,
    addOrder: async p => { calls.push(['add', p]); return p.validate ? { descr: { order: `${p.type} ${p.volume} ${p.pair} @ ${p.ordertype}` } } : { descr: { order: p.type }, txid: [(p.ordertype === 'stop-loss' ? 'SL' : 'TX') + calls.length] }; },
    query: async txid => { calls.push(['query', txid]); return { [txid]: { status: txid.startsWith('SL') ? 'open' : 'closed', vol_exec: '0.5', price: String(ask) } }; },
    cancel: async txid => { calls.push(['cancel', txid]); return { count: 1 }; },
  };
}

// ---------- telefonens nøkkel + PIN ----------
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
const pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
const salt = 'testsalt123';
const pinHash = Buffer.from(await crypto.subtle.digest('SHA-256', enc.encode(salt + '4821'))).toString('hex');
const ORDRE_NOKKEL = JSON.stringify({ pub, salt, pin: pinHash });
const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);

let idn = 0;
async function req(path, body, { key = kp.privateKey, tid = NOW, id } = {}) {
  const text = JSON.stringify(body || {});
  id = id || 'id' + String(++idn).padStart(20, '0');
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`POST\n${path}\n${tid}\n${id}\n${text}`)));
  return new Request('https://x.workers.dev' + path, { method: 'POST', body: text, headers: { 'X-Tid': String(tid), 'X-Id': id, 'X-Sign': b64u(sig), Origin: 'https://kattepu.github.io' } });
}
async function call(env, kraken, path, body, opt) {
  const r = await handle(await req(path, body, opt), env, { kraken, now: NOW });
  return { code: r.status, j: await r.json() };
}
const mkEnv = (extra = {}) => Object.assign({ DB: fakeKV(), ORDRE_NOKKEL }, extra);
const ask = SIG.c * 1.001;

console.log(`Ordre-server (testdata: ${F.pair} ${F.tf / 60}t, BUY-signal på candle ${new Date(SIG.t * 1000).toISOString()})`);

await test('Kraken-signatur stemmer med Krakens eget eksempel', async () => {
  const s = await krakenSign('/0/private/AddOrder', '1616492376594', 'nonce=1616492376594&ordertype=limit&pair=XBTUSD&price=37500&type=buy&volume=1.25',
    'kQH5HW/8p1uGOVjbgWA7FunAmGO8lsSUXNsu3eow76sz84Q18fWxnyRzBHCd3pd5nE9qa99HAZtuZuj6F1huXg==');
  assert.equal(s, '4/dpxb3iT4tp/ZCVEwSnEsLxx0bqyhLpdfOpc6fn7OR8+UClSV5n9E6aSS8MPtnRfp32bAb0nmbRn6H8ndwLUQ==');
});

await test('Helsesjekk svarer, og standard er tørrkjøring', async () => {
  const r = await handle(new Request('https://x.workers.dev/'), mkEnv());
  const j = await r.json();
  assert.equal(j.modus, 'tørrkjøring');
});

await test('Avviser forespørsler uten gyldig signatur, gamle forespørsler og gjenbruk', async () => {
  const env = mkEnv(), k = fakeKraken({ ask });
  let r = await handle(new Request('https://x.workers.dev/status', { method: 'POST', body: '{}' }), env, { kraken: k, now: NOW });
  assert.equal(r.status, 401);
  assert.equal((await call(env, k, '/status', {}, { key: other.privateKey })).code, 401);
  assert.equal((await call(env, k, '/status', {}, { tid: NOW - 120000 })).code, 401);
  assert.equal((await call(env, k, '/status', {}, { id: 'gjenbruktid0000000001' })).code, 200);
  assert.equal((await call(env, k, '/status', {}, { id: 'gjenbruktid0000000001' })).code, 401);
});

await test('Forslag: regner ut signalet selv, maks 2 % risiko og maks 200 €', async () => {
  const { j } = await call(mkEnv(), fakeKraken({ ask }), '/forslag', { pair: F.pair, tf: F.tf, t: SIG.t });
  assert.equal(j.signal, 'BUY'); assert.equal(j.ok, true, JSON.stringify(j.sjekk));
  assert.ok(j.plan.belop <= 200, 'beløp ' + j.plan.belop);
  assert.ok(j.plan.risikoPct <= 2.0001, 'risiko ' + j.plan.risikoPct);
  assert.ok(j.plan.stop < j.plan.pris && j.plan.tp > j.plan.pris);
});

await test('Forslag avvises: feil tidsramme, utdatert signal, pris som har løpt fra', async () => {
  const env = mkEnv();
  assert.match((await call(env, fakeKraken({ ask }), '/forslag', { pair: F.pair, tf: 15 })).j.feil, /1t og 4t/);
  assert.match((await call(env, fakeKraken({ ask }), '/forslag', { pair: F.pair, tf: F.tf, t: SIG.t - 14400 })).j.feil, /utdatert/);
  const { j } = await call(env, fakeKraken({ ask: SIG.c * 1.04 }), '/forslag', { pair: F.pair, tf: F.tf, t: SIG.t });
  assert.equal(j.ok, false);
});

await test('Feil PIN gir ingen ordre, og 5 feil låser roboten', async () => {
  const env = mkEnv(), k = fakeKraken({ ask, hasKey: true });
  for (let n = 1; n <= 5; n++) assert.match((await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '0000' })).j.feil, /PIN/);
  assert.match((await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '4821' })).j.feil, /låst/);
  assert.equal(k.calls.length, 0);
});

await test('Tørrkjøring uten Kraken-nøkkel: simulert handel, ingen kall til Kraken', async () => {
  const env = mkEnv(), k = fakeKraken({ ask });
  const { j } = await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '4821' });
  assert.equal(j.ok, true, j.feil); assert.equal(j.handel.modus, 'tørrkjøring');
  assert.equal(k.calls.length, 0);
});

await test('Tørrkjøring MED Kraken-nøkkel: alle ordre sendes med validate=true (legges aldri inn)', async () => {
  const env = mkEnv({ KRAKEN_KEY: 'k', KRAKEN_SECRET: 's' }), k = fakeKraken({ ask, hasKey: true });
  const { j } = await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '4821' });
  assert.equal(j.ok, true, j.feil);
  const adds = k.calls.filter(c => c[0] === 'add');
  assert.equal(adds.length, 2);
  assert.ok(adds.every(c => c[1].validate === 'true'), 'alle må ha validate');
  assert.equal(adds[0][1].type, 'buy'); assert.equal(adds[1][1].ordertype, 'stop-loss');
  // samme mynt igjen = nei
  const again = await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '4821' });
  assert.match(again.j.feil, /allerede en åpen/);
});

await test('Følger med hvert minutt: stop-loss lukker handelen (tørrkjøring)', async () => {
  const env = mkEnv(), k = fakeKraken({ ask });
  const { j } = await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '4821' });
  const t0 = j.handel.apnet;
  k2: {
    const k2 = fakeKraken({ ask, oneMin: [{ t: t0 + 60, o: ask, h: ask, l: j.handel.stop * 0.99, c: j.handel.stop, v: 1 }] });
    await tikk({ env, db: makeDb(env.DB), kraken: k2 });
  }
  const h = JSON.parse(env.DB.m.get('handler'))[0];
  assert.equal(h.status, 'lukket'); assert.equal(h.grunn, 'Stop-loss'); assert.ok(h.pnl < 0);
});

await test('3 tap på rad stopper roboten, stopp/start virker (start krever PIN)', async () => {
  const env = mkEnv();
  const lost = [1, 2, 3].map(n => ({ id: String(n), pair: 'X', status: 'lukket', pnl: -5, lukket: NOW / 1000 - n * 100 }));
  lost.push({ id: '9', pair: F.pair, status: 'åpen', modus: 'tørrkjøring', pris: ask, stop: 1, tp: 1e9, vol: 1, apnet: NOW / 1000, logg: [] });
  env.DB.m.set('handler', JSON.stringify(lost));
  await tikk({ env, db: makeDb(env.DB), kraken: fakeKraken({ ask, oneMin: [] }) });
  assert.equal(JSON.parse(env.DB.m.get('stoppet')).on, true);
  const env2 = mkEnv(), k = fakeKraken({ ask });
  assert.equal((await call(env2, k, '/stopp', { stopp: true })).j.ok, true);
  assert.equal((await call(env2, k, '/forslag', { pair: F.pair, tf: F.tf, t: SIG.t })).j.ok, false);
  assert.match((await call(env2, k, '/stopp', { stopp: false, pin: '1' })).j.feil, /PIN/);
  assert.equal((await call(env2, k, '/stopp', { stopp: false, pin: '4821' })).j.ok, true);
});

await test('Ekte modus (bare når LIVE_ORDRE=ja): kjøp, stop-loss hos Kraken, take-profit', async () => {
  const env = mkEnv({ LIVE_ORDRE: 'ja', KRAKEN_KEY: 'k', KRAKEN_SECRET: 's' }), k = fakeKraken({ ask, hasKey: true });
  const { j } = await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, t: SIG.t, pin: '4821' });
  assert.equal(j.ok, true, j.feil); assert.equal(j.handel.modus, 'ekte');
  const adds = k.calls.filter(c => c[0] === 'add').map(c => c[1]);
  assert.ok(adds.every(p => !p.validate));
  assert.equal(adds[0].type, 'buy'); assert.equal(adds[0].ordertype, 'market');
  assert.equal(adds[1].ordertype, 'stop-loss'); assert.equal(adds[1].type, 'sell');
  assert.ok(j.handel.slTx, 'stop-loss må være lagt inn');
  const k2 = fakeKraken({ ask, hasKey: true, oneMin: [{ t: j.handel.apnet + 60, o: ask, h: j.handel.tp * 1.01, l: ask, c: ask, v: 1 }] });
  await tikk({ env, db: makeDb(env.DB), kraken: k2 });
  const h = JSON.parse(env.DB.m.get('handler'))[0];
  assert.equal(h.grunn, 'Take-profit');
  assert.ok(k2.calls.some(c => c[0] === 'cancel'), 'stop-loss må slettes før salg');
  assert.ok(k2.calls.some(c => c[0] === 'add' && c[1].type === 'sell' && c[1].ordertype === 'market'));
});

await test('Øvelse: virker uten ekte BUY-signal, bare i tørrkjøring, og teller ikke som tap', async () => {
  const env = mkEnv();
  const k = fakeKraken({ ask });
  k.candles = async (pair, tf) => tf === 1 ? [] : F.candles.slice(0, F.i - 3); // ikke BUY her
  const vanlig = await call(env, k, '/forslag', { pair: F.pair, tf: F.tf });
  assert.ok(vanlig.j.feil, 'uten øvelse skal det ikke gå');
  const { j } = await call(env, k, '/forslag', { pair: F.pair, tf: F.tf, ovelse: true });
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.equal(j.ovelse, true);
  assert.ok(j.plan.stop < j.plan.pris && j.plan.tp > j.plan.pris);
  assert.ok(j.plan.belop <= 200 && j.plan.risikoPct <= 2.0001);
  assert.ok((await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, ovelse: true, pin: '0000' })).j.feil);
  const o = await call(env, k, '/ordre', { pair: F.pair, tf: F.tf, ovelse: true, pin: '4821' });
  assert.equal(o.j.ok, true); assert.equal(o.j.handel.ovelse, true);
  assert.equal(k.calls.filter(c => c[0] === 'add').length, 0, 'ingen ordre til Kraken');
  // stop-loss treffes → lukket, men roboten stoppes ikke og saldoen påvirkes ikke
  const h = o.j.handel;
  k.candles = async () => [{ t: h.apnet + 60, o: h.pris, h: h.pris, l: h.stop * 0.99, c: h.stop * 0.99 }];
  await tikk({ env: Object.assign({}, env), db: makeDb(env.DB), kraken: k });
  const st = (await call(env, k, '/status', {})).j;
  assert.equal(st.handler[0].status, 'lukket'); assert.ok(st.handler[0].pnl < 0);
  // ekte modus: øvelse avvises
  const live = await call(mkEnv({ LIVE_ORDRE: 'ja' }), fakeKraken({ ask, hasKey: true }), '/forslag', { pair: F.pair, tf: F.tf, ovelse: true });
  assert.match(live.j.feil, /tørrkjøring/);
});

await test('Kraken-feil 526 fra Cloudflare: prøver igjen, og myntinfo har reserve', async () => {
  let n = 0;
  const flaky = async url => { n++; return n % 2 ? new Response('error code: 526', { status: 526 }) : new Response(JSON.stringify({ error: [], result: { XXBTZEUR: { a: ['100', '1', '1'], b: ['99', '1', '1'], c: ['99.5', '1'] } } })); };
  const k = makeKraken({}, flaky, async () => {});
  assert.equal((await k.ticker('XBTEUR')).ask, 100);
  const dead = makeKraken({}, async () => new Response('error code: 526', { status: 526 }), async () => {});
  assert.deepEqual(await dead.pairInfo('SOLEUR'), { lot: 8, dec: 2, min: 0.05, costmin: 0.45 });
  await assert.rejects(dead.ticker('XBTEUR'), /Prøv igjen/);
  // privat: 526 prøves igjen med ny nonce; andre feil prøves IKKE igjen (aldri dobbel ordre)
  const seen = [];
  const priv = makeKraken({ KRAKEN_KEY: 'k', KRAKEN_SECRET: 'c2VjcmV0' }, async (u, o) => { seen.push(o.body); return seen.length < 2 ? new Response('x', { status: 526 }) : new Response('{"error":[],"result":{"ZEUR":"12.5"}}'); }, async () => {});
  assert.equal(await priv.eur(), 12.5); assert.equal(seen.length, 2); assert.notEqual(seen[0], seen[1]);
  let c = 0;
  const p2 = makeKraken({ KRAKEN_KEY: 'k', KRAKEN_SECRET: 'c2VjcmV0' }, async () => { c++; return new Response('error code: 524', { status: 524 }); }, async () => {});
  await assert.rejects(p2.addOrder({ type: 'buy' })); assert.equal(c, 1);
});

console.log(`\n${pass} tester bestått – alt OK`);
