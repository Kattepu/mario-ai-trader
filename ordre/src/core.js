/*
 * Mario AI Trader – ordre-server (steg 2), kjernen.
 * ------------------------------------------------
 * Kjører på Cloudflare (se index.js). Bare denne serveren kjenner Kraken-nøkkelen.
 *
 * SIKKERHET – reglene her kan ikke overstyres fra appen:
 *  - Hver forespørsel må være signert av DIN telefon (enhetsnøkkel) og være fersk (60 s).
 *  - En ordre krever i tillegg PIN-koden din. 5 feil PIN = roboten stopper.
 *  - Serveren regner ut signalet PÅ NYTT fra Kraken-data. Appen kan ikke «finne på» et signal.
 *  - Bare BUY på spot. Ingen belåning, ingen futures, ingen uttak.
 *  - Maks 2 % risiko av saldoen, maks MAKS_EUR per handel, maks MAKS_APNE åpne handler.
 *  - Stop-loss legges alltid inn hos Kraken rett etter kjøpet.
 *  - 3 tap på rad = roboten stopper til du slår den på igjen.
 *  - TØRRKJØRING er standard. Ekte ordre krever at LIVE_ORDRE = "ja" er satt på serveren.
 *    I tørrkjøring sendes ordren til Kraken med validate=true (sjekkes, men legges ALDRI inn),
 *    eller simuleres helt hvis Kraken-nøkkel ikke er lagt inn ennå.
 */
import '../../js/indicators.js';
import Analysis from '../../js/analysis.js';
import COINS from '../../js/coins.js';

const KRAKEN = 'https://api.kraken.com';
const TFS = [60, 240];
const enc = new TextEncoder();

// ---------- små hjelpere ----------
const b64 = u8 => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const unb64u = s => unb64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
const hex = u8 => [...new Uint8Array(u8)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
const fmt = Analysis.fmt;

export function settings(env) {
  const n = (v, d) => { const x = parseFloat(v); return isFinite(x) && x > 0 ? x : d; };
  return {
    live: env.LIVE_ORDRE === 'ja',
    maksEur: n(env.MAKS_EUR, 200),
    risiko: Math.min(2, n(env.MAKS_RISIKO, 2)), // aldri over 2 %
    maksApne: Math.round(n(env.MAKS_APNE, 3)),
    simSaldo: n(env.SIM_SALDO, 1000),
    fee: n(env.FEE, 0.004),
    tapPaRad: Math.round(n(env.STOPP_ETTER_TAP, 3)),
  };
}

// ---------- Kraken: signering (HMAC-SHA512, se Krakens dokumentasjon) ----------
let lastNonce = 0;
export function nonce() { lastNonce = Math.max(Date.now() * 1000, lastNonce + 1); return String(lastNonce); }

export async function krakenSign(path, nonceStr, body, secretB64) {
  const hash = await sha256(nonceStr + body);
  const msg = new Uint8Array(enc.encode(path).length + hash.length);
  msg.set(enc.encode(path)); msg.set(hash, enc.encode(path).length);
  const key = await crypto.subtle.importKey('raw', unb64(secretB64), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, msg));
}

// Reserve hvis Kraken ikke svarer på AssetPairs (hentet fra Kraken 13.12.2026).
const PAIR_INFO = {
  XBTEUR: [1, 0.00006], ETHEUR: [2, 0.002], SOLEUR: [2, 0.05], XRPEUR: [5, 4], ADAEUR: [6, 20],
  DOTEUR: [4, 3.9], LINKEUR: [5, 0.35], LTCEUR: [2, 0.08], XDGEUR: [7, 50], AVAXEUR: [3, 0.5],
};
const pairCache = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Cloudflare svarer av og til 525/526 (SSL-feil mellom Cloudflare og Kraken) – da nådde
// forespørselen aldri Kraken, så det er trygt å prøve igjen.
const RETRY = new Set([525, 526]);

export function makeKraken(env, fetchFn = fetch, wait = sleep) {
  async function pub(path, q) {
    let last;
    for (let i = 0; i < 4; i++) {
      if (i) await wait(250 * i);
      try {
        const r = await fetchFn(`${KRAKEN}/0/public/${path}?${new URLSearchParams(q)}`);
        const t = await r.text();
        let j; try { j = JSON.parse(t); } catch { last = `Kraken svarte ikke ordentlig (HTTP ${r.status}).`; continue; }
        if (j.error && j.error.length) throw new Error('Kraken: ' + j.error.join(', '));
        return j.result;
      } catch (e) { if (/^Kraken:/.test(e.message)) throw e; last = 'Fikk ikke kontakt med Kraken: ' + e.message; }
    }
    throw new Error(last + ' Prøv igjen om litt.');
  }
  async function priv(method, params = {}) {
    if (!env.KRAKEN_KEY || !env.KRAKEN_SECRET) throw new Error('Kraken-nøkkel er ikke lagt inn på serveren.');
    const path = `/0/private/${method}`, n = nonce();
    const body = new URLSearchParams(Object.assign({ nonce: n }, params)).toString();
    let r;
    for (let i = 0; ; i++) {
      const n2 = i ? nonce() : n, body2 = i ? new URLSearchParams(Object.assign({ nonce: n2 }, params)).toString() : body;
      r = await fetchFn(KRAKEN + path, {
        method: 'POST', body: body2,
        headers: { 'API-Key': env.KRAKEN_KEY, 'API-Sign': await krakenSign(path, n2, body2, env.KRAKEN_SECRET), 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      });
      if (!RETRY.has(r.status) || i >= 3) break; // bare SSL-feil før Kraken prøves igjen (aldri dobbel ordre)
      await wait(250 * (i + 1));
    }
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { throw new Error(`Kraken svarte ikke ordentlig (HTTP ${r.status}). Prøv igjen om litt.`); }
    if (j.error && j.error.length) throw new Error('Kraken: ' + j.error.join(', '));
    return j.result;
  }
  return {
    hasKey: !!(env.KRAKEN_KEY && env.KRAKEN_SECRET),
    async candles(pair, tf, since) {
      const res = await pub('OHLC', since ? { pair, interval: tf, since } : { pair, interval: tf });
      const key = Object.keys(res).find(k => k !== 'last');
      return res[key].map(r => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
    },
    async ticker(pair) { const res = await pub('Ticker', { pair }); const d = res[Object.keys(res)[0]]; return { ask: +d.a[0], bid: +d.b[0], last: +d.c[0] }; },
    async pairInfo(pair) {
      if (pairCache.has(pair)) return pairCache.get(pair);
      try {
        const res = await pub('AssetPairs', { pair }); const d = res[Object.keys(res)[0]];
        const info = { lot: +d.lot_decimals, dec: +d.pair_decimals, min: +d.ordermin, costmin: +(d.costmin || 0) };
        pairCache.set(pair, info); return info;
      } catch (e) {
        const f = PAIR_INFO[pair]; if (!f) throw e;
        return { lot: 8, dec: f[0], min: f[1], costmin: 0.45 };
      }
    },
    async eur() { const b = await priv('Balance'); return parseFloat(b.ZEUR || b.EUR || '0'); },
    addOrder: p => priv('AddOrder', p),
    query: txid => priv('QueryOrders', { txid }),
    cancel: txid => priv('CancelOrder', { txid }),
  };
}

// ---------- lagring (Cloudflare KV) ----------
export function makeDb(kv) {
  const get = async (k, d) => { const v = await kv.get(k); return v == null ? d : JSON.parse(v); };
  const put = (k, v, ttl) => kv.put(k, JSON.stringify(v), ttl ? { expirationTtl: ttl } : undefined);
  return { get, put, raw: kv };
}

// ---------- autentisering: signatur fra telefonen + PIN ----------
// ORDRE_NOKKEL (secret) = {"pub":"<P-256 offentlig nøkkel, base64url>","salt":"…","pin":"<sha256(salt+PIN) hex>"}
export async function checkAuth(req, bodyText, env, db, now = Date.now()) {
  let cfg;
  try { cfg = JSON.parse(env.ORDRE_NOKKEL || ''); } catch { return 'Serveren mangler ORDRE_NOKKEL. Følg oppsettet i appen.'; }
  const tid = +req.headers.get('X-Tid'), id = req.headers.get('X-Id') || '', sig = req.headers.get('X-Sign') || '';
  if (!tid || Math.abs(now - tid) > 60000) return 'Forespørselen er for gammel eller klokka på telefonen går feil.';
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return 'Ugyldig forespørsel.';
  const path = new URL(req.url).pathname;
  const key = await crypto.subtle.importKey('raw', unb64u(cfg.pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  let ok = false;
  try { ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(sig), enc.encode(`${req.method}\n${path}\n${tid}\n${id}\n${bodyText}`)); } catch { ok = false; }
  if (!ok) return 'Signaturen stemmer ikke – denne telefonen er ikke godkjent.';
  if (await db.get('id:' + id, null)) return 'Forespørselen er allerede brukt.';
  await db.put('id:' + id, 1, 300);
  return null;
}

export async function checkPin(pin, env, db) {
  const cfg = JSON.parse(env.ORDRE_NOKKEL);
  const feil = await db.get('pinfeil', 0);
  if (feil >= 5) return 'For mange feil PIN. Roboten er låst – lag ny ordre-nøkkel i appen for å låse opp.';
  const h = hex(await sha256(cfg.salt + String(pin || '')));
  if (h !== cfg.pin) {
    await db.put('pinfeil', feil + 1);
    if (feil + 1 >= 5) await db.put('stoppet', { on: true, grunn: '5 feil PIN-koder på rad.', t: Date.now() });
    return `Feil PIN (${feil + 1} av 5).`;
  }
  if (feil) await db.put('pinfeil', 0);
  return null;
}

// ---------- forslag: regn ut signalet og ordren på nytt ----------
const round = (x, d) => Math.floor(x * 10 ** d) / 10 ** d;

export async function forslag(input, ctx) {
  const { env, db, kraken, now = Date.now() } = ctx;
  const S = settings(env);
  const coin = COINS.find(c => c.pair === input.pair);
  const tf = +input.tf;
  const sjekk = [];
  const add = (ok, t) => { sjekk.push({ ok, t }); return ok; };
  if (!coin) return { feil: 'Ukjent mynt.' };
  if (!TFS.includes(tf)) return { feil: 'Roboten handler bare på 1t og 4t (der strategien er testet).' };

  const all = await kraken.candles(coin.pair, tf);
  const nowS = now / 1000, cl = all.filter(k => k.t + tf * 60 <= nowS);
  const a = Analysis.analyze(cl, { fee: S.fee });
  const ovelse = input.ovelse === true;
  const base = { pair: coin.pair, coin: coin.name, tf, t: a.time, signal: ovelse ? 'BUY' : a.signal, conf: ovelse ? 72 : a.confidence, modus: S.live ? 'ekte' : 'tørrkjøring', ovelse };
  if (ovelse && S.live) return Object.assign(base, { feil: 'Øvelse er bare mulig i tørrkjøring.' });
  if (ovelse) {
    // ØVELSE: later som det er et BUY-signal nå. Stop-loss 1,5 ATR under prisen, take-profit 3R over.
    // Bare tørrkjøring – sendes aldri som ekte ordre.
    const c = (await kraken.ticker(coin.pair)).ask, atr = a.ind.atr; // fra prisen nå
    a.levels = { entry: c, stop: c - 1.5 * atr, tp: c + 4.5 * atr };
    a.reasons = [{ k: 'pos', t: 'ØVELSE: dette er et øvelsessignal, ikke et ekte BUY-signal.' }];
  }
  else if (a.signal === 'SELL') return Object.assign(base, { feil: 'SELL betyr å selge mynt du eier. Roboten kjøper bare (BUY) foreløpig.' });
  else if (a.signal !== 'BUY') return Object.assign(base, { feil: `Analysen sier ${a.signal} på ${coin.name} ${tf === 60 ? '1t' : '4t'} nå – ingen ordre.` });
  if (!ovelse && input.t && +input.t !== a.time) return Object.assign(base, { feil: 'Signalet du så er utdatert – en ny candle har lukket. Åpne appen på nytt.' });

  const L = a.levels, tk = await kraken.ticker(coin.pair), info = await kraken.pairInfo(coin.pair);
  const price = tk.ask; // markedskjøp fylles omtrent til ask
  const stop = round(L.stop, info.dec), tp = round(L.tp, info.dec);
  add(price > stop, `Prisen (${fmt(price)}) er over stop-loss (${fmt(stop)}).`);
  add(price < tp, `Prisen er under take-profit (${fmt(tp)}).`);
  const drift = (price - L.entry) / a.ind.atr;
  add(drift <= 0.5, drift <= 0.5 ? 'Prisen er fortsatt nær signalets inngang.' : `Prisen har steget ${fmt(price - L.entry)} siden signalet (mer enn ½ ATR) – for sent å hoppe på.`);

  const stopped = await db.get('stoppet', { on: false });
  add(!stopped.on, stopped.on ? `Roboten er stoppet: ${stopped.grunn}` : 'Roboten er på.');
  const handler = await db.get('handler', []);
  const open = handler.filter(h => h.status === 'åpen' || h.status === 'kjøper');
  add(open.length < S.maksApne, `Åpne handler: ${open.length} av maks ${S.maksApne}.`);
  add(!open.some(h => h.pair === coin.pair), open.some(h => h.pair === coin.pair) ? `Du har allerede en åpen ${coin.name}-handel.` : `Ingen åpen ${coin.name}-handel fra før.`);

  let saldo, saldoKilde;
  if (S.live || kraken.hasKey) { saldo = await kraken.eur(); saldoKilde = 'Kraken'; }
  else { saldo = S.simSaldo - open.reduce((s, h) => s + h.belop, 0) + handler.filter(h => h.status === 'lukket' && !h.ovelse).reduce((s, h) => s + (h.pnl || 0), 0); saldoKilde = 'simulert'; }
  if (S.live) add(kraken.hasKey, 'Kraken-nøkkel er lagt inn.');

  // 2 %-regelen (inkludert gebyrer), begrenset av maksbeløp og saldo. Aldri belåning.
  const risikoEur = saldo * S.risiko / 100;
  const perEnhet = (price - stop) + S.fee * (price + stop);
  let vol = perEnhet > 0 ? risikoEur / perEnhet : 0;
  const tak = Math.min(S.maksEur, saldo * 0.98) / (price * (1 + S.fee));
  const begrenset = vol > tak;
  vol = round(Math.min(vol, tak), info.lot);
  const belop = vol * price;
  add(vol >= info.min && belop >= info.costmin, vol >= info.min ? `Mengden er over Krakens minimum (${info.min} ${coin.name}).` : `For lite beløp: Kraken krever minst ${info.min} ${coin.name} (≈ ${fmt(info.min * price)} €).`);
  add(saldo > 0, `Saldo ${fmt(saldo)} € (${saldoKilde}).`);
  const maksTap = vol * perEnhet;
  const gevinst = vol * (tp - price) - S.fee * vol * (price + tp);

  return Object.assign(base, {
    ok: sjekk.every(s => s.ok), sjekk,
    plan: { pris: price, stop, tp, vol: +vol.toFixed(info.lot), belop: +belop.toFixed(2), maksTap: +maksTap.toFixed(2), gevinst: +gevinst.toFixed(2), rr: +(gevinst / maksTap).toFixed(2),
      saldo: +saldo.toFixed(2), saldoKilde, risikoPct: +(maksTap / saldo * 100).toFixed(2), begrenset, dec: info.dec, lot: info.lot },
    grunner: a.reasons.filter(r => r.k === 'pos').map(r => r.t).slice(0, 4),
  });
}

// ---------- ordre: tørrkjøring eller ekte ----------
export async function ordre(input, ctx) {
  const { env, db, kraken, now = Date.now() } = ctx;
  const S = settings(env);
  const pinFeil = await checkPin(input.pin, env, db);
  if (pinFeil) return { feil: pinFeil };
  const f = await forslag(input, ctx);
  if (f.feil) return f;
  if (!f.ok) return Object.assign(f, { feil: 'Ikke alle sjekkene er OK: ' + f.sjekk.filter(s => !s.ok).map(s => s.t).join(' ') });
  const p = f.plan, ref = Math.floor(now / 1000) % 2000000000; // userref: heltall
  const buy = { ordertype: 'market', type: 'buy', pair: f.pair, volume: p.vol.toFixed(p.lot), oflags: 'fciq', userref: String(ref) };
  const sl = { ordertype: 'stop-loss', type: 'sell', pair: f.pair, price: p.stop.toFixed(p.dec), volume: p.vol.toFixed(p.lot), userref: String(ref) };
  const h = { id: String(now), ref, pair: f.pair, coin: f.coin, tf: f.tf, signalT: f.t, conf: f.conf, apnet: Math.floor(now / 1000),
    pris: p.pris, stop: p.stop, tp: p.tp, vol: p.vol, belop: p.belop, maksTap: p.maksTap, modus: S.live ? 'ekte' : 'tørrkjøring', status: 'åpen', logg: [] };
  if (f.ovelse) h.ovelse = true;
  const logg = t => h.logg.push({ t: Math.floor(Date.now() / 1000), m: t });

  if (!S.live) {
    if (kraken.hasKey) {
      // Sendes til Kraken med validate=true: Kraken sjekker ordren, men legger den ALDRI inn.
      const v1 = await kraken.addOrder(Object.assign({ validate: 'true' }, buy));
      const v2 = await kraken.addOrder(Object.assign({ validate: 'true' }, sl));
      logg(`Kraken godtok kjøpet (bare sjekket): ${v1.descr && v1.descr.order}`);
      logg(`Kraken godtok stop-loss (bare sjekket): ${v2.descr && v2.descr.order}`);
    } else logg('Simulert: ingen Kraken-nøkkel ennå, så ordren ble bare regnet ut.');
    if (h.ovelse) logg('ØVELSE: dette var en øvelsesordre. Den teller ikke i saldoen eller i «tap på rad».');
    logg(`TØRRKJØRING: ville kjøpt ${p.vol} ${f.coin} for ca. ${fmt(p.belop)} €, stop-loss ${fmt(p.stop)}, take-profit ${fmt(p.tp)}.`);
  } else {
    const r = await kraken.addOrder(buy);
    h.kjopTx = r.txid && r.txid[0];
    h.status = 'kjøper';
    logg(`Kjøpsordre sendt: ${r.descr && r.descr.order} (${h.kjopTx})`);
    await sikreStopLoss(h, kraken, logg); // prøver straks; cron prøver igjen hvert minutt
  }
  const handler = await db.get('handler', []);
  handler.unshift(h);
  await db.put('handler', handler.slice(0, 100));
  return { ok: true, handel: h, melding: S.live ? 'Ordren er sendt til Kraken.' : h.ovelse ? 'Øvelse: roboten «kjøpte» – følg handelen i Journal 🤖' : 'Tørrkjøring: ordren ble sjekket, men IKKE sendt. Følg den i Journal.' };
}

// Ekte modus: når kjøpet er fylt, legg inn stop-loss hos Kraken for mengden vi faktisk fikk.
async function sikreStopLoss(h, kraken, logg) {
  if (h.slTx || !h.kjopTx) return;
  const q = await kraken.query(h.kjopTx), o = q[h.kjopTx];
  if (!o || o.status !== 'closed') return; // ikke fylt ennå
  const vol = parseFloat(o.vol_exec), pris = parseFloat(o.price) || h.pris;
  const info = await kraken.pairInfo(h.pair);
  const r = await kraken.addOrder({ ordertype: 'stop-loss', type: 'sell', pair: h.pair, price: h.stop.toFixed(info.dec), volume: vol.toFixed(info.lot), userref: String(h.ref) });
  Object.assign(h, { vol, pris, belop: +(vol * pris).toFixed(2), slTx: r.txid && r.txid[0], status: 'åpen' });
  logg(`Kjøpt ${vol} ${h.coin} til ${fmt(pris)}. Stop-loss lagt inn hos Kraken (${h.slTx}).`);
}

function lukk(h, exit, grunn, fee, at) {
  const pnl = h.vol * (exit - h.pris) - fee * h.vol * (h.pris + exit);
  Object.assign(h, { status: 'lukket', exit, grunn, lukket: at || Math.floor(Date.now() / 1000), pnl: +pnl.toFixed(2), R: +(pnl / (h.maksTap || 1)).toFixed(2) });
}

// ---------- hvert minutt: følg med på åpne handler ----------
export async function tikk(ctx) {
  const { env, db, kraken } = ctx;
  const S = settings(env);
  const handler = await db.get('handler', []);
  const open = handler.filter(h => h.status === 'åpen' || h.status === 'kjøper');
  if (!open.length) return { endret: false };
  let endret = false;
  for (const h of open) {
    const logg = t => h.logg.push({ t: Math.floor(Date.now() / 1000), m: t });
    try {
      if (h.modus === 'ekte') {
        if (!h.slTx) { await sikreStopLoss(h, kraken, logg); endret = true; if (!h.slTx) continue; }
        const q = await kraken.query(h.slTx), sl = q[h.slTx];
        if (sl && sl.status === 'closed') { lukk(h, parseFloat(sl.price) || h.stop, 'Stop-loss', S.fee); logg('Stop-loss ble truffet hos Kraken.'); endret = true; continue; }
        const k = await kraken.candles(h.pair, 1, h.sjekket || h.apnet);
        const hi = Math.max(...k.map(c => c.h));
        if (hi >= h.tp) {
          await kraken.cancel(h.slTx);
          const r = await kraken.addOrder({ ordertype: 'market', type: 'sell', pair: h.pair, volume: String(h.vol), userref: String(h.ref) });
          lukk(h, h.tp, 'Take-profit', S.fee); logg(`Take-profit nådd: stop-loss slettet, solgt til markedspris (${r.txid && r.txid[0]}).`);
          endret = true; continue;
        }
        h.sjekket = k.length ? k[k.length - 1].t : h.sjekket;
      } else {
        // Tørrkjøring: sjekk 1-minutts candles siden sist (fanger også raske topper/bunner)
        const k = (await kraken.candles(h.pair, 1, h.sjekket || h.apnet)).filter(c => c.t >= (h.sjekket || h.apnet - 60));
        for (const c of k) {
          if (c.l <= h.stop) { lukk(h, h.stop, 'Stop-loss', S.fee, c.t); logg('Stop-loss truffet (tørrkjøring).'); break; }
          if (c.h >= h.tp) { lukk(h, h.tp, 'Take-profit', S.fee, c.t); logg('Take-profit truffet (tørrkjøring).'); break; }
        }
        if (h.status !== 'lukket' && k.length) h.sjekket = k[k.length - 1].t;
        endret = true;
      }
    } catch (e) { logg('Feil ved sjekk: ' + e.message); endret = true; }
  }
  // 3 tap på rad → stopp roboten
  const lukket = handler.filter(h => h.status === 'lukket' && !h.ovelse).sort((a, b) => b.lukket - a.lukket);
  const rekke = lukket.slice(0, S.tapPaRad);
  const stoppet = await db.get('stoppet', { on: false });
  if (!stoppet.on && rekke.length === S.tapPaRad && rekke.every(h => h.pnl < 0) && !rekke.some(h => h.lukket <= (stoppet.t || 0) / 1000)) {
    await db.put('stoppet', { on: true, grunn: `${S.tapPaRad} tap på rad. Ta en pause og se på handlene før du slår roboten på igjen.`, t: Date.now() });
  }
  if (endret) await db.put('handler', handler);
  return { endret };
}

// ---------- status, stopp, manuell lukking ----------
export async function status(ctx) {
  const { env, db, kraken } = ctx;
  const S = settings(env);
  let saldo = null, saldoFeil = null;
  if (kraken.hasKey) { try { saldo = await kraken.eur(); } catch (e) { saldoFeil = e.message; } }
  return {
    modus: S.live ? 'ekte' : 'tørrkjøring', kraken: kraken.hasKey, saldo, saldoFeil,
    grenser: { maksEur: S.maksEur, risiko: S.risiko, maksApne: S.maksApne, simSaldo: S.simSaldo, stoppEtterTap: S.tapPaRad },
    stoppet: await db.get('stoppet', { on: false }), handler: (await db.get('handler', [])).slice(0, 40),
  };
}

export async function stopp(input, ctx) {
  const { env, db } = ctx;
  if (input.stopp) { await db.put('stoppet', { on: true, grunn: 'Stoppet av deg.', t: Date.now() }); return { ok: true }; }
  const e = await checkPin(input.pin, env, db);
  if (e) return { feil: e };
  await db.put('stoppet', { on: false, t: Date.now() });
  return { ok: true };
}

export async function lukkManuelt(input, ctx) {
  const { env, db, kraken } = ctx;
  const S = settings(env);
  const e = await checkPin(input.pin, env, db);
  if (e) return { feil: e };
  const handler = await db.get('handler', []);
  const h = handler.find(x => x.id === String(input.id) && x.status !== 'lukket');
  if (!h) return { feil: 'Fant ingen åpen handel med den id-en.' };
  const tk = await kraken.ticker(h.pair);
  h.logg = h.logg || [];
  if (h.modus === 'ekte') {
    if (h.slTx) await kraken.cancel(h.slTx);
    await kraken.addOrder({ ordertype: 'market', type: 'sell', pair: h.pair, volume: String(h.vol), userref: String(h.ref) });
  }
  lukk(h, tk.bid, 'Manuelt', S.fee);
  h.logg.push({ t: Math.floor(Date.now() / 1000), m: `Lukket manuelt til ca. ${fmt(tk.bid)}.` });
  await db.put('handler', handler);
  return { ok: true, handel: h };
}
