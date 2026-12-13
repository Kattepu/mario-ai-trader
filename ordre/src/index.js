/*
 * Mario AI Trader – ordre-server på Cloudflare (steg 2).
 * Ruter: GET /  (helse) · POST /status · POST /forslag · POST /ordre · POST /stopp · POST /lukk
 * Alle POST må være signert av telefonen din (se core.js). Cron hvert minutt følger åpne handler.
 */
import { checkAuth, makeDb, makeKraken, forslag, ordre, status, stopp, lukkManuelt, tikk, settings } from './core.js';

const ORIGINS = ['https://kattepu.github.io', 'http://localhost:8124'];
const cors = req => {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Tid, X-Id, X-Sign',
    'Access-Control-Max-Age': '600', Vary: 'Origin',
  };
};
const json = (req, data, code = 200) => new Response(JSON.stringify(data), { status: code, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors(req)) });

export async function handle(req, env, deps = {}) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const path = new URL(req.url).pathname;
  if (req.method === 'GET' && path === '/') return json(req, { ok: true, navn: 'Mario AI ordre-server', modus: settings(env).live ? 'ekte' : 'tørrkjøring' });
  if (req.method === 'GET' && path === '/diag') {
    // Diagnose: når serveren Kraken? (bare offentlige data, ingen nøkler)
    const out = {};
    for (const u of ['/0/public/Time', '/0/public/Ticker?pair=XBTEUR', '/0/public/OHLC?pair=XBTEUR&interval=240', '/0/public/OHLC?pair=XBTEUR&interval=1', '/0/public/AssetPairs?pair=XBTEUR', '/0/public/SystemStatus'])
      for (let i = 0; i < 3; i++) {
        try { const r = await fetch('https://api.kraken.com' + u); const t = await r.text(); out[u + ' #' + i] = r.status + ' ' + t.slice(0, 40); } catch (e) { out[u + ' #' + i] = 'ERR ' + e.message; }
      }
    return json(req, out);
  }
  if (req.method !== 'POST') return json(req, { feil: 'Ikke funnet.' }, 404);
  const routes = { '/status': status, '/forslag': forslag, '/ordre': ordre, '/stopp': stopp, '/lukk': lukkManuelt };
  const fn = routes[path];
  if (!fn) return json(req, { feil: 'Ikke funnet.' }, 404);
  if (!env.DB) return json(req, { feil: 'Serveren mangler lagring (KV). Kjør «Ordre-server» på GitHub på nytt.' }, 500);
  const text = await req.text();
  if (text.length > 4000) return json(req, { feil: 'For stor forespørsel.' }, 413);
  const db = makeDb(env.DB);
  const authErr = await checkAuth(req, text, env, db, deps.now);
  if (authErr) return json(req, { feil: authErr }, 401);
  let input = {};
  try { input = text ? JSON.parse(text) : {}; } catch { return json(req, { feil: 'Ugyldig JSON.' }, 400); }
  const ctx = { env, db, kraken: deps.kraken || makeKraken(env), now: deps.now };
  try {
    const out = fn === status ? await fn(ctx) : await fn(input, ctx);
    return json(req, out, out && out.feil && !out.sjekk ? 400 : 200);
  } catch (e) {
    console.error(e);
    return json(req, { feil: 'Noe gikk galt: ' + e.message }, 500);
  }
}

export default {
  fetch: (req, env) => handle(req, env),
  async scheduled(ev, env, c) {
    if (!env.DB) return;
    c.waitUntil(tikk({ env, db: makeDb(env.DB), kraken: makeKraken(env) }));
  },
};
