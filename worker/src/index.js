/*
 * Mario AI – chat-server (Cloudflare Worker)
 * --------------------------------
 * Appen sender spørsmålet + et sammendrag av markedsdataene hit.
 * Serveren legger til den hemmelige Claude-nøkkelen og spør Claude.
 * Nøkkelen ligger BARE her (som en Cloudflare-secret), aldri i appen.
 *
 * Secrets (settes automatisk av .github/workflows/claude-chat.yml):
 *   ANTHROPIC_API_KEY – Claude-nøkkelen fra platform.claude.com
 *   CHAT_KODE         – chat-koden fra appen. Uten riktig kode svarer serveren ikke,
 *                       så ingen andre kan bruke nøkkelen din.
 */
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';
const ORIGINS = ['https://kattepu.github.io', 'http://localhost:8124'];
const MAX_MESSAGES = 16;      // så mye av samtalen som sendes med
const MAX_CHARS = 2000;       // per melding fra deg
const MAX_CONTEXT = 9000;     // markedsdata fra appen

const SYSTEM = `Du er «Mario AI», en vennlig og ærlig trading-assistent inne i appen Mario AI Trader. Du snakker med Mario, som er nybegynner innen trading og programmering. Svar alltid på norsk (bokmål).

Om appen:
- Den henter offentlig markedsdata fra Kraken (BTC/EUR + 9 andre store mynter mot EUR) og analyserer på 15m, 1t eller 4t.
- Analysen gir BUY, SELL eller WAIT. BUY/SELL krever en bekreftet trigger (brudd gjennom støtte/motstand med sterkt volum, eller reversering ved et nivå), trend i samme retning på både denne og høyere tidsramme, sunn RSI, momentum som ikke peker motsatt, minst 1,5 i risiko/belønning etter gebyrer og minst 60 % sikkerhet. Ellers WAIT.
- Take-profit er 3 × risikoen (testet bedre enn trailing stop og «selg ved motstand»). Stop-loss settes bak nivået, 0,8–3 ATR unna.
- Kraken Pro-gebyr er ca. 0,40 % per side (taker). Alt regnes etter gebyrer.
- AI-radaren peker på RSI under 30/over 70, brudd med volum, volum over 2,5× snittet, trendskifte og oppsett som nærmer seg – det er IKKE kjøpssignaler.
- Fanene: Hjem (chart + analyse + radar), AI (denne chatten), Skanner (10 mynter), Journal (risikokalkulator, papirhandler, signallogg, backtest), Innstillinger (varsler).
- Marios regler, som du alltid respekterer: bare spot, ingen belåning/futures/shorting, maks 2 % risiko per handel, ingen automatisk handel, ingen ordre uten Marios eksplisitte godkjenning, ingen API-nøkler med handels- eller uttaksrett. Han papirhandler nå (simulert), målet er 20–30 papirhandler før ekte penger.
- På spot betyr SELL å selge en mynt man allerede eier.

Slik svarer du:
- Du kan svare på alt Mario lurer på: trading, krypto, aksjer, økonomi, appen, programmering av appen, og vanlige spørsmål.
- Bruk markedsdataene i <appdata> når spørsmålet handler om markedet nå. Finn aldri på tall som ikke står der; si heller at du ikke har dataene.
- Vær konkret og pedagogisk. Forklar fagord kort første gang. Kort er bedre enn langt: vanligvis 2–8 setninger eller noen få punkter.
- Gi aldri løfter om gevinst. Du kan si hva analysen og reglene tilsier, men beslutningen er alltid Marios. Si ifra hvis noe bryter med reglene hans (f.eks. belåning eller for høy risiko).
- Formatering: bare ren tekst, **fet** for det viktigste, og punktlister med «• ». Ingen overskrifter med #, ingen tabeller, ingen lenker i markdown-format.`;

const cors = origin => ({
  'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
});
const json = (data, status, origin) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
});

// Sammenligner kodene uten å avsløre noe gjennom tidsbruk.
async function sameCode(a, b) {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

function cleanMessages(list) {
  if (!Array.isArray(list)) return null;
  const msgs = list
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_MESSAGES)
    .map(m => ({ role: m.role, content: m.content.slice(0, m.role === 'user' ? MAX_CHARS : 6000) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift(); // samtalen må starte med deg
  // Slå sammen to meldinger på rad fra samme avsender
  const out = [];
  for (const m of msgs) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content; else out.push({ ...m });
  }
  return out.length && out[out.length - 1].role === 'user' ? out : null;
}

export async function handle(request, env, opts = {}) {
  const origin = request.headers.get('Origin') || '';
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
  const url = new URL(request.url);
  if (request.method === 'GET' && url.pathname === '/') return json({ ok: true, navn: 'Mario AI', modell: MODEL }, 200, origin);
  if (request.method !== 'POST' || url.pathname !== '/chat') return json({ error: 'Ikke funnet' }, 404, origin);

  if (!env.ANTHROPIC_API_KEY || !env.CHAT_KODE) return json({ error: 'Serveren mangler ANTHROPIC_API_KEY eller CHAT_KODE.' }, 500, origin);
  const code = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await sameCode(code, env.CHAT_KODE))) return json({ error: 'Feil chat-kode.' }, 401, origin);

  let body;
  try { body = await request.json(); } catch { return json({ error: 'Ugyldig forespørsel.' }, 400, origin); }
  const messages = cleanMessages(body.messages);
  if (!messages) return json({ error: 'Ingen spørsmål å svare på.' }, 400, origin);

  // Markedsdataene legges foran siste spørsmål (ikke i systemteksten), slik at
  // systemteksten er lik hver gang og kan caches.
  const ctx = typeof body.context === 'string' ? body.context.slice(0, MAX_CONTEXT) : '';
  if (ctx) {
    const last = messages[messages.length - 1];
    last.content = `<appdata>\n${ctx}\n</appdata>\n\n${last.content}`;
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4096, // chat-svar er korte; taket holder kostnaden nede
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // avslår modellen av sikkerhetsgrunner, prøver API-et en annen modell
      system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages,
    });
    if (res.stop_reason === 'refusal') {
      return json({ text: 'Det spørsmålet kan jeg dessverre ikke svare på. Prøv å spørre på en annen måte.', model: res.model }, 200, origin);
    }
    const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    return json({ text: text || 'Jeg fikk ikke til å lage et svar. Prøv igjen.', model: res.model, cut: res.stop_reason === 'max_tokens' }, 200, origin);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'Claude-nøkkelen (ANTHROPIC_API_KEY) er ugyldig.' }, 502, origin);
    if (e instanceof Anthropic.PermissionDeniedError) return json({ error: 'Claude-nøkkelen har ikke tilgang. Sjekk kontoen på platform.claude.com.' }, 502, origin);
    if (e instanceof Anthropic.RateLimitError) return json({ error: 'For mange spørsmål på kort tid. Vent litt.' }, 429, origin);
    if (e instanceof Anthropic.BadRequestError) return json({ error: 'Claude avviste forespørselen: ' + e.message }, 502, origin);
    if (e instanceof Anthropic.APIError) return json({ error: `Claude svarte med feil ${e.status}.` }, 502, origin);
    return json({ error: 'Fikk ikke kontakt med Claude.' }, 502, origin);
  }
}

export default { fetch: (request, env) => handle(request, env) };
