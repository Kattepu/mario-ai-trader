/*
 * Mario Fotball – WHOOP-kobling (Cloudflare Worker).
 * Den hemmelige WHOOP-nøkkelen (client secret) og innloggingen din ligger bare her,
 * aldri i appen. Appen får en egen tilgangsnøkkel som bare kan LESE dine WHOOP-data.
 *
 * Ruter:
 *   GET  /          helse: er WHOOP satt opp?
 *   GET  /login     sender deg til WHOOP for å godkjenne
 *   GET  /callback  WHOOP sender deg hit etterpå → engangskode til appen
 *   POST /claim     appen bytter engangskoden mot sin tilgangsnøkkel
 *   POST /data      restitusjon, søvn, lurer, strain, økter (med pulssoner) og kroppsmål siste 28 dager
 *   POST /logout    kobler fra WHOOP
 *   GET  /kamper    lagets terminliste fra fotball.no (offentlig kalender, FOTBALL_ICS)
 *   GET  /lagkamper alle lagets kamper med resultat (fotball.no, FOTBALL_LAG)
 *   GET  /kamprapport?id=…  tropp og hendelser (mål, kort, bytter) for én kamp
 *   /video/…        videoroboten: start, liste, jobb, valg, bilde, slett (se video.js)
 *   POST /kalender  { url } – din egen treningskalender (f.eks. XPS Network) som iCal-lenke → økter
 */
const WHOOP = 'https://api.prod.whoop.com';
const AUTH_URL = WHOOP + '/oauth/oauth2/auth';
const TOKEN_URL = WHOOP + '/oauth/oauth2/token';
const API = WHOOP + '/developer';
const SCOPES = 'offline read:recovery read:cycles read:sleep read:workout read:profile read:body_measurement';
const ORIGINS = ['https://kattepu.github.io', 'http://localhost:8124'];
const DAGER = 28; // 4 uker – nok til akutt/kronisk belastning

const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const b64u = n => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const KODE_TEGN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // uten O/0, I/1
const kode = () => [...crypto.getRandomValues(new Uint8Array(6))].map(b => KODE_TEGN[b % KODE_TEGN.length]).join('');

function cors(req) {
  const o = req.headers.get('Origin');
  return ORIGINS.includes(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' } : {};
}
const json = (req, data, status = 200) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, cors(req)) });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function side(tittel, html) {
  return new Response(`<!DOCTYPE html><html lang="nb"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(tittel)}</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1110;color:#e8f1ee;font:16px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;padding:24px;box-sizing:border-box}
.k{max-width:420px;width:100%;background:#121a19;border:1px solid #22302e;border-radius:20px;padding:24px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{color:#8ea39d;margin:8px 0}.kode{font:800 34px/1 ui-monospace,monospace;letter-spacing:.18em;color:#22c55e;margin:14px 0;user-select:all}
a.b{display:block;margin-top:16px;padding:14px;border-radius:14px;background:#22c55e;color:#04140a;font-weight:700;text-decoration:none}</style></head>
<body><div class="k">${html}</div></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

import { coach } from './coach.js';
import { video } from './video.js';

// ---------- WHOOP-kall ----------
async function tokenKall(env, params, fetchFn) {
  const r = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.assign({ client_id: env.WHOOP_CLIENT_ID, client_secret: env.WHOOP_CLIENT_SECRET }, params)).toString(),
  });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = {}; }
  if (!r.ok || !j.access_token) throw new Error(`WHOOP svarte ${r.status}${j.error ? ': ' + j.error : ''}`);
  return { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 - 120000 };
}

// Gyldig tilgang. WHOOP bytter refresh-token hver gang, så vi fornyer bare når det trengs.
async function tilgang(env, sid, fetchFn) {
  const s = await env.DB.get('sess:' + sid, 'json');
  if (!s) return null;
  if (s.exp > Date.now()) return s;
  if (!s.refresh) return null;
  const ny = await tokenKall(env, { grant_type: 'refresh_token', refresh_token: s.refresh, scope: 'offline' }, fetchFn);
  const lagret = Object.assign({}, s, ny, { refresh: ny.refresh || s.refresh });
  await env.DB.put('sess:' + sid, JSON.stringify(lagret));
  return lagret;
}

async function hentAlle(path, token, start, fetchFn) {
  const out = [];
  let neste = null;
  for (let side = 0; side < 6; side++) {
    const u = new URL(API + path);
    u.searchParams.set('start', start); u.searchParams.set('limit', '25');
    if (neste) u.searchParams.set('nextToken', neste);
    const r = await fetchFn(u.toString(), { headers: { Authorization: 'Bearer ' + token } });
    if (r.status === 401) { const e = new Error('utløpt'); e.code = 401; throw e; }
    if (!r.ok) throw new Error(`WHOOP ${path} svarte ${r.status}`);
    const j = await r.json();
    out.push(...(j.records || []));
    neste = j.next_token || j.nextToken || null;
    if (!neste) break;
  }
  return out;
}

// Lokal dato (YYYY-MM-DD) fra ISO-tid + WHOOP sin tidssone-forskyvning («+01:00»)
export function lokalDato(iso, off) {
  if (!iso) return null;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(off || '+00:00');
  const min = m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0;
  return new Date(Date.parse(iso) + min * 60000).toISOString().slice(0, 10);
}
const r1 = (x, d = 1) => x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d;

// Gjør WHOOP-dataene om til et lite, enkelt format for appen
export function forenkle({ recovery = [], sleep = [], cycle = [], workout = [], body = null }) {
  const sovnById = new Map(sleep.map(s => [String(s.id), s]));
  const sovn = sleep.filter(s => !s.nap && s.score_state === 'SCORED' && s.score).map(s => {
    const st = s.score.stage_summary || {};
    const sovet = (st.total_light_sleep_time_milli || 0) + (st.total_slow_wave_sleep_time_milli || 0) + (st.total_rem_sleep_time_milli || 0);
    return {
      dato: lokalDato(s.end, s.timezone_offset), timer: r1(sovet / 36e5, 2), iSeng: r1((st.total_in_bed_time_milli || 0) / 36e5, 2),
      dyp: r1((st.total_slow_wave_sleep_time_milli || 0) / 36e5, 2), rem: r1((st.total_rem_sleep_time_milli || 0) / 36e5, 2),
      ytelse: r1(s.score.sleep_performance_percentage, 0), effektivitet: r1(s.score.sleep_efficiency_percentage, 0),
      konsistens: r1(s.score.sleep_consistency_percentage, 0), respirasjon: r1(s.score.respiratory_rate, 1),
      lett: r1((st.total_light_sleep_time_milli || 0) / 36e5, 2), vaken: r1((st.total_awake_time_milli || 0) / 36e5, 2),
      forstyrrelser: st.disturbance_count ?? null, sykluser: st.sleep_cycle_count ?? null,
      behov: s.score.sleep_needed ? r1(((s.score.sleep_needed.baseline_milli || 0) + (s.score.sleep_needed.need_from_sleep_debt_milli || 0)
        + (s.score.sleep_needed.need_from_recent_strain_milli || 0) + (s.score.sleep_needed.need_from_recent_nap_milli || 0)) / 36e5, 2) : null,
      start: s.start, slutt: s.end,
    };
  });
  const lurer = sleep.filter(s => s.nap && s.start && s.end).map(s => ({ dato: lokalDato(s.start, s.timezone_offset), min: Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60000) }));
  const rest = recovery.filter(r => r.score_state === 'SCORED' && r.score).map(r => {
    const s = sovnById.get(String(r.sleep_id));
    return {
      dato: s ? lokalDato(s.end, s.timezone_offset) : lokalDato(r.created_at, '+00:00'),
      score: r1(r.score.recovery_score, 0), hvilepuls: r1(r.score.resting_heart_rate, 0), hrv: r1(r.score.hrv_rmssd_milli, 0),
      spo2: r1(r.score.spo2_percentage, 1), hudtemp: r1(r.score.skin_temp_celsius, 1), kalibrerer: !!r.score.user_calibrating,
    };
  });
  const strain = cycle.filter(c => c.score).map(c => ({ dato: lokalDato(c.start, c.timezone_offset), strain: r1(c.score.strain, 1), kj: r1(c.score.kilojoule, 0), snittpuls: r1(c.score.average_heart_rate, 0), makspuls: r1(c.score.max_heart_rate, 0) }));
  const okter = workout.filter(w => w.score_state === 'SCORED' && w.score).map(w => ({
    id: String(w.id), dato: lokalDato(w.start, w.timezone_offset), start: w.start,
    min: Math.max(1, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 60000)),
    sport: w.sport_name || (w.sport_id != null ? 'sport ' + w.sport_id : 'Økt'),
    strain: r1(w.score.strain, 1), snittpuls: r1(w.score.average_heart_rate, 0), makspuls: r1(w.score.max_heart_rate, 0),
    kj: r1(w.score.kilojoule, 0), meter: r1(w.score.distance_meter, 0), hoyde: r1(w.score.altitude_gain_meter, 0),
    soner: w.score.zone_durations ? ['zero', 'one', 'two', 'three', 'four', 'five'].map(z => Math.round((w.score.zone_durations[`zone_${z}_milli`] || 0) / 60000)) : null,
  }));
  // Økter WHOOP har, men ikke har regnet ferdig (PENDING_SCORE / UNSCORABLE) – vises i appen så du ser at de finnes
  const venter = workout.filter(w => w.score_state !== 'SCORED' && w.start).map(w => ({
    id: String(w.id), dato: lokalDato(w.start, w.timezone_offset), start: w.start, slutt: w.end || null,
    min: w.end ? Math.max(1, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 60000)) : null,
    sport: w.sport_name || (w.sport_id != null ? 'sport ' + w.sport_id : 'Økt'), status: w.score_state || 'UKJENT',
  })).sort((x, y) => String(y.start).localeCompare(String(x.start)));
  const kropp = body ? { vekt: r1(body.weight_kilogram, 1), hoyde: r1(body.height_meter, 2), makspuls: r1(body.max_heart_rate, 0) } : null;
  const sorter = a => a.sort((x, y) => String(y.dato).localeCompare(String(x.dato)));
  return { restitusjon: sorter(rest), sovn: sorter(sovn), lurer: sorter(lurer), strain: sorter(strain), okter: sorter(okter), venter, kropp };
}

// ---------- terminliste fra fotball.no (iCalendar) ----------
const OSLO = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const avIcs = v => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
// Gjør om DTSTART til lokal norsk tid «YYYY-MM-DDTHH:MM»
function icsTid(navn, verdi) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(verdi.trim());
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', , z] = m;
  if (!z) return { start: `${y}-${mo}-${d}T${h}:${mi}`, heldag: !m[4] };
  const t = OSLO.format(new Date(Date.UTC(+y, mo - 1, +d, +h, +mi))).replace(' ', 'T');
  return { start: t.slice(0, 16), heldag: false };
}
export function lesIcs(tekst) {
  const linjer = String(tekst).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const ut = []; let e = null;
  for (const l of linjer) {
    if (l === 'BEGIN:VEVENT') { e = {}; continue; }
    if (l === 'END:VEVENT') {
      if (e && e.start && !e.avlyst) { if (!e.tittel) e.tittel = 'Økt'; ut.push(e); }
      e = null; continue;
    }
    if (!e) continue;
    const i = l.indexOf(':'); if (i < 0) continue;
    const [navn] = l.slice(0, i).split(';'), verdi = l.slice(i + 1);
    if (navn === 'DTSTART') Object.assign(e, icsTid(navn, verdi) || {});
    else if (navn === 'SUMMARY') e.tittel = avIcs(verdi).slice(0, 120);
    else if (navn === 'LOCATION') e.sted = avIcs(verdi).slice(0, 120);
    else if (navn === 'DTEND') { const t = icsTid(navn, verdi); if (t) e.slutt = t.start; }
    else if (navn === 'RRULE') { e.gjentar = true; e.rrule = verdi.trim(); }
    else if (navn === 'EXDATE') { e.unntak = (e.unntak || []).concat(verdi.split(',').map(v => (icsTid(navn, v) || {}).start).filter(Boolean)); }
    else if (navn === 'RECURRENCE-ID') { const t = icsTid(navn, verdi); if (t) e.erstatter = t.start; }
    else if (navn === 'UID') e.uid = verdi.trim();
    else if (navn === 'STATUS' && /CANCELLED/i.test(verdi)) e.avlyst = true;
    else if (navn === 'DESCRIPTION') e.info = avIcs(verdi).slice(0, 200);
  }
  return ut.sort((a, b) => a.start.localeCompare(b.start));
}
// Utvider faste økter (RRULE: DAILY/WEEKLY med INTERVAL, COUNT, UNTIL, BYDAY, EXDATE) innenfor [fra, til]
const UKEDAG = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const naiv = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13) || 0, +s.slice(14, 16) || 0);
const tilStr = ms => new Date(ms).toISOString().slice(0, 16);
export function utvidIcs(hendelser, fra, til) {
  const erstattet = new Set(hendelser.filter(e => e.erstatter && e.uid).map(e => e.uid + '|' + e.erstatter));
  const ut = [];
  for (const e of hendelser) {
    if (!e.rrule) { ut.push(e); continue; }
    const r = Object.fromEntries(e.rrule.split(';').map(x => x.split('=')));
    const frek = r.FREQ, steg = Math.max(1, +r.INTERVAL || 1), maks = r.COUNT ? +r.COUNT : Infinity;
    const until = r.UNTIL ? (icsTid('UNTIL', r.UNTIL) || {}).start : null;
    if (frek !== 'DAILY' && frek !== 'WEEKLY') { ut.push(e); continue; }
    const t0 = naiv(e.start), varighet = e.slutt ? naiv(e.slutt) - t0 : 0, dagMs = 864e5;
    const dager = frek === 'WEEKLY' && r.BYDAY ? r.BYDAY.split(',').map(d => UKEDAG[d.replace(/^[+-]?\d+/, '')]).filter(d => d != null) : null;
    const unntak = new Set(e.unntak || []), slutt = Math.min(naiv(til + 'T23:59'), until ? naiv(until) : Infinity);
    let n = 0;
    const leggTil = t => {
      const s = tilStr(t); n++;
      if (s.slice(0, 10) >= fra && !unntak.has(s) && !erstattet.has(e.uid + '|' + s)) ut.push(Object.assign({}, e, { start: s, slutt: varighet ? tilStr(t + varighet) : undefined, rrule: undefined, unntak: undefined }));
    };
    if (frek === 'DAILY') { for (let t = t0; t <= slutt && n < maks && n < 3000; t += steg * dagMs) leggTil(t); }
    else {
      const ukestart = Math.floor(t0 / dagMs) * dagMs - ((new Date(t0).getUTCDay() + 6) % 7) * dagMs; // midnatt mandag i første uke
      const valg = (dager || [new Date(t0).getUTCDay()]).map(d => (d + 6) % 7).sort((a, b) => a - b);
      for (let u = ukestart, g = 0; u <= slutt && n < maks && g < 600; u += 7 * steg * dagMs, g++)
        for (const d of valg) { const t = u + d * dagMs + (t0 - Math.floor(t0 / dagMs) * dagMs); if (t >= t0 && t <= slutt && n < maks) leggTil(t); }
    }
  }
  return ut.sort((a, b) => a.start.localeCompare(b.start));
}
const ICS_OK = u => { try { const h = new URL(u).hostname; return /^https?:$/.test(new URL(u).protocol) && (h === 'fotball.no' || h.endsWith('.fotball.no')); } catch { return false; } };

// Personlig kalenderlenke (XPS Network o.l.). Lenken sendes i POST-body og lagres bare som hash.
// Bare offentlige https-adresser, og svaret må være en iCalendar-fil – workeren kan ikke brukes til å lese andre sider.
export function kalenderUrl(rå) {
  let u; try { u = new URL(String(rå || '').trim().replace(/^webcals?:\/\//i, 'https://')); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^[\d.]+$/.test(h) || h.includes(':') || u.username || u.password) return null;
  if (u.href.length > 1500) return null;
  u.protocol = 'https:';
  return u.href;
}
async function sha(t) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function kalender(req, env, fetchFn) {
  const body = await req.json().catch(() => ({}));
  const u = kalenderUrl(body.url);
  if (!u) return json(req, { ok: false, feil: 'Det ser ikke ut som en gyldig kalenderlenke (skal starte med https:// eller webcal://).' }, 400);
  const nokkel = 'kal:' + await sha(u);
  const c = env.DB && await env.DB.get(nokkel, 'json');
  if (c && !body.ny && Date.now() - c.hentet < 20 * 6e4) return json(req, c);
  try {
    const r = await fetchFn(u, { headers: { Accept: 'text/calendar, text/plain, */*', 'User-Agent': 'MarioFotball/1.0' }, redirect: 'follow' });
    if (!r.ok) throw new Error('kalenderen svarte ' + r.status);
    const tekst = (await r.text()).slice(0, 3e6);
    if (!/BEGIN:VCALENDAR/.test(tekst)) throw new Error('lenken ga ikke en kalender (iCal). Sjekk at du kopierte kalenderlenken.');
    const fra = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10), til = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
    const alle = lesIcs(tekst), navn = avIcs((/X-WR-CALNAME:(.*)/.exec(tekst) || [])[1] || '');
    const okter = utvidIcs(alle, fra, til).filter(e => e.start.slice(0, 10) >= fra && e.start.slice(0, 10) <= til).slice(0, 300)
      .map(({ start, slutt, heldag, tittel, sted, info }) => ({ start, slutt, heldag, tittel, sted, info }));
    // oversikt uten innhold – brukes til å forklare «0 økter»
    const datoer = alle.map(e => e.start.slice(0, 10)).sort();
    const data = { ok: true, hentet: Date.now(), navn, totalt: (tekst.match(/BEGIN:VEVENT/g) || []).length, lest: alle.length, faste: alle.filter(e => e.rrule).length,
      forste: datoer[0] || null, siste: datoer[datoer.length - 1] || null, gjentar: false, okter };
    if (env.DB) await env.DB.put(nokkel, JSON.stringify(data), { expirationTtl: 7 * 864e2 });
    return json(req, data);
  } catch (e) {
    if (c) return json(req, Object.assign({}, c, { gammel: true }));
    return json(req, { ok: false, feil: 'Fikk ikke hentet kalenderen: ' + e.message }, 502);
  }
}

async function kamper(req, env, fetchFn) {
  const u = env.FOTBALL_ICS;
  if (!u || !ICS_OK(u)) return json(req, { ok: false, feil: 'Terminliste er ikke satt opp ennå.' }, 503);
  if (env.DB) { const c = await env.DB.get('kamper:' + u, 'json'); if (c && Date.now() - c.hentet < 3 * 36e5) return json(req, c); }
  try {
    const r = await fetchFn(u, { headers: { Accept: 'text/calendar, text/plain, */*', 'User-Agent': 'MarioFotball/1.0' } });
    if (!r.ok) throw new Error('fotball.no svarte ' + r.status);
    const alle = lesIcs(await r.text());
    // tom kalender er normalt i lavsesongen (neste sesongs kamper er ikke satt opp ennå)
    const data = { ok: true, hentet: Date.now(), kilde: 'fotball.no', kamper: alle.slice(-80) };
    if (env.DB) await env.DB.put('kamper:' + u, JSON.stringify(data));
    return json(req, data);
  } catch (e) {
    const c = env.DB && await env.DB.get('kamper:' + u, 'json');
    if (c) return json(req, Object.assign({}, c, { gammel: true }));
    return json(req, { ok: false, feil: 'Fikk ikke hentet terminlisten: ' + e.message }, 502);
  }
}

// ---------- kamper og kamprapporter fra fotball.no (samme data som MinFotball) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const avHtml = t => String(t).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m).replace(/\s+/g, ' ').trim();
const isoDato = d => { const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec(d); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

export function lesLagkamper(html) {
  html = String(html).replace(/\s+/g, ' ');
  const i = html.indexOf('AllMatchesContainer'), del = i >= 0 ? html.slice(i) : html;
  const ut = [], sett = new Set();
  for (const rad of del.split(/<tr[\s>]/).slice(1)) {
    const id = (/\/fotballdata\/kamp\/\?fiksId=(\d+)/.exec(rad) || [])[1];
    if (!id || sett.has(id)) continue;
    const td = [...rad.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]);
    if (td.length < 6) continue;
    const lag = s => ({ id: (/lag\/hjem\/\?fiksId=(\d+)/.exec(s) || [])[1] || null, navn: avHtml(s.replace(/<[^>]+>/g, '')) });
    const res = /(\d+)\s*-\s*(\d+)/.exec(td[4].replace(/<[^>]+>/g, ''));
    const dato = isoDato(td[0].replace(/<[^>]+>/g, ''));
    if (!dato) continue;
    sett.add(id);
    ut.push({ id, dato, tid: avHtml(td[2].replace(/<[^>]+>/g, '')), hjemme: lag(td[3]), borte: lag(td[5]), res: res ? [+res[1], +res[2]] : null,
      bane: td[6] ? avHtml(td[6].replace(/<[^>]+>/g, '')) : '', turnering: td[7] ? avHtml(td[7].replace(/<[^>]+>/g, '')) : '' });
  }
  return ut.sort((a, b) => (a.dato + a.tid).localeCompare(b.dato + b.tid));
}

const SPILLER = /(?:<div class="playerNumber">\s*(\d+)\s*<\/div>\s*)?<a href="\/fotballdata\/person\/profil\/\?fiksId=(\d+)" class="playerName">([^<]*)<\/a>/g;
export function lesKamprapport(html) {
  html = String(html).replace(/\s+/g, ' '); // fotball.no har tabulatorer, linjeskift og doble mellomrom inni taggene
  const res = /class="endResult">\s*(\d+)\s*-\s*(\d+)/.exec(html);
  const lag = side => {
    const a = html.indexOf(side + 'TeamWrapper'); if (a < 0) return null;
    let b = side === 'home' ? html.indexOf('awayTeamWrapper', a) : html.indexOf('</ul>', a); if (b < 0) b = html.length;
    const del = html.slice(a, b), k = del.indexOf('Innbyttere:');
    const spillere = t => [...t.matchAll(SPILLER)].map(m => ({ nr: m[1] ? +m[1] : null, id: m[2], navn: avHtml(m[3]) }));
    return { navn: avHtml((/<h3>([^<]*)<\/h3>/.exec(del) || [])[1] || ''), start: spillere(k < 0 ? del : del.slice(0, k)), benk: k < 0 ? [] : spillere(del.slice(k)) };
  };
  const h0 = html.indexOf('class="a_matchTimeline'), h1 = h0 < 0 ? -1 : html.indexOf('tabulatedContentWrapper', h0);
  const tl = h0 < 0 ? '' : html.slice(h0, h1 < 0 ? undefined : h1);
  const hendelser = tl.split(/<div id="\d+" class="timelineEventLine /).slice(1).map(b => {
    const side = b.startsWith('homeTeam') ? 'H' : 'B';
    const mm = /timelineMinute">\s*(\d+)(?:\s*\+\s*(\d+))?/.exec(b), min = mm ? +mm[1] + (mm[2] ? +mm[2] : 0) : null;
    const ikon = (/data-icon="([A-Za-z0-9]+)"/.exec(b) || [])[1] || '';
    const pid = re => (re.exec(b) || [])[1] || null;
    if (/<span>Inn: <\/span>/.test(b)) return { side, min, type: 'bytte', inn: pid(/Inn: <\/span>\s*<a href="[^"]*fiksId=(\d+)"/), ut: pid(/Ut: <\/span>\s*<a href="[^"]*fiksId=(\d+)"/) };
    const tekst = avHtml((/class="eventHeading">[^<]*<\/a>\s*<div>([^<]*)<\/div>/.exec(b) || [])[1] || '');
    const spiller = pid(/<a href="[^"]*fiksId=(\d+)" class="eventHeading"/);
    // «Kampen er slutt» gir kamplengden (90, eller 120 med ekstraomganger). Selvmål har rødt ballikon og teller for motstanderen.
    if (/kampen er slutt/i.test(tekst) || /<div>\s*Kampen er slutt/i.test(b)) return { side, min, type: 'slutt' };
    const type = /selvm/i.test(tekst) || /^SportsAndOutdoorsRed|OwnGoal/i.test(ikon) ? 'selvmal' : /m[åa]l/i.test(tekst) || ikon === 'SportsAndOutdoors' || ikon === 'SoccerBall' ? 'mal'
      : /utvis|r[øo]dt/i.test(tekst) || /Red/.test(ikon) ? 'rodt' : /advarsel|gult/i.test(tekst) || /Yellow/.test(ikon) ? 'gult' : 'annet';
    return { side, min, type, spiller, tekst };
  });
  const tittel = avHtml((/<title>([^<]*)/.exec(html) || [])[1] || '').replace(/ - Norges Fotballforbund$/, '');
  return { tittel, res: res ? [+res[1], +res[2]] : null, hjemme: lag('home'), borte: lag('away'), hendelser };
}

// Sesongstatistikken på spillerprofilen (offisielle tall: kamper, mål og kort per lag og sesong)
export function lesSpillerprofil(html) {
  html = String(html).replace(/\s+/g, ' ');
  const a = html.indexOf('Sesongstatistikk'); if (a < 0) return { rader: [] };
  const b = html.indexOf('</table>', a), del = html.slice(a, b < 0 ? undefined : b);
  const navn = avHtml((/<title>([^<]*)/.exec(html) || [])[1] || '').replace(/ - (Profil|Statistikk).*$/, '').trim();
  const tall = t => { const n = parseInt(t, 10); return isFinite(n) ? n : 0; };
  const rader = del.split(/<tr>/).slice(1).map(r => {
    const td = [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => avHtml(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
    if (td.length < 8 || !/^\d{4}$/.test(td[0])) return null;
    return { sesong: +td[0], lag: td[1], kategori: td[2], lagId: (/data-team-id="(\d+)"/.exec(r) || [])[1] || null, kamper: tall(td[3]), mal: tall(td[4]), gule: tall(td[6]), rode: tall(td[7]) };
  }).filter(Boolean);
  return { navn, rader };
}

// Spilletid, mål og kort for én spiller i en kamprapport
export function spillerStat(r, pid, lengde) {
  if (!r || !pid) return null;
  if (lengde == null) { const sl = (r.hendelser || []).find(e => e.type === 'slutt' && e.min); lengde = sl && sl.min >= 90 ? sl.min : 90; }
  const alle = ['hjemme', 'borte'].flatMap(k => r[k] ? [...r[k].start.map(x => [k, true, x]), ...r[k].benk.map(x => [k, false, x])] : []);
  const funn = alle.find(x => x[2].id === String(pid)); if (!funn) return { itroppen: false, spilt: false };
  const [lagKey, start] = funn, side = lagKey === 'hjemme' ? 'H' : 'B', ev = r.hendelser.filter(e => e.side === side);
  const innE = ev.find(e => e.type === 'bytte' && e.inn === String(pid)), utE = ev.find(e => e.type === 'bytte' && e.ut === String(pid));
  const rod = ev.find(e => e.type === 'rodt' && e.spiller === String(pid));
  const spilt = start || !!innE;
  const inn = start ? 0 : innE ? Math.min(innE.min ?? lengde, lengde) : null;
  const ut = !spilt ? null : Math.min(lengde, utE && utE.min != null ? utE.min : rod && rod.min != null ? rod.min : lengde);
  return {
    itroppen: true, spilt, start, side, inn, ut: utE || rod ? ut : null, min: spilt ? Math.max(1, ut - inn) : 0,
    mal: ev.filter(e => e.type === 'mal' && e.spiller === String(pid)).length,
    gule: ev.filter(e => e.type === 'gult' && e.spiller === String(pid)).length, rode: rod ? 1 : 0,
  };
}

const FB = 'https://www.fotball.no';
async function hentFotball(env, nokkel, url, maxAlder, lag, fetchFn) {
  const c = env.DB && await env.DB.get(nokkel, 'json');
  if (c && Date.now() - c.hentet < maxAlder(c)) return c;
  try {
    const r = await fetchFn(url, { headers: { 'User-Agent': 'Mozilla/5.0 (MarioFotball)', Accept: 'text/html' } });
    if (!r.ok) throw new Error('fotball.no svarte ' + r.status);
    const data = Object.assign({ ok: true, hentet: Date.now() }, lag(await r.text()));
    if (env.DB) await env.DB.put(nokkel, JSON.stringify(data), { expirationTtl: 30 * 864e2 });
    return data;
  } catch (e) {
    if (c) return Object.assign({}, c, { gammel: true });
    return { ok: false, feil: 'Fikk ikke hentet fra fotball.no: ' + e.message };
  }
}

const lagkamper = (env, fetchFn) => {
  const lagId = String(env.FOTBALL_LAG || ''); if (!/^\d{3,9}$/.test(lagId)) return { ok: false, feil: 'Laget er ikke satt opp.' };
  return hentFotball(env, 'lagkamper:v2:' + lagId, `${FB}/fotballdata/lag/kamper/?fiksId=${lagId}`, () => 3 * 36e5, h => ({ lagId, kamper: lesLagkamper(h) }), fetchFn);
};
// ferdigspilte kamper kan bli rettet i etterkant: cache 6 timer, ellers 30 min
const kamprapport = (env, id, fetchFn) => hentFotball(env, 'rapport:v3:' + id, `${FB}/fotballdata/kamp/?fiksId=${id}`, c => c.res ? 6 * 36e5 : 30 * 6e4, h => Object.assign({ id }, lesKamprapport(h)), fetchFn);

// ---------- ruter ----------
export async function handle(req, env, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const url = new URL(req.url), path = url.pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const klar = !!(env.WHOOP_CLIENT_ID && env.WHOOP_CLIENT_SECRET);
  const appUrl = env.APP_URL || 'https://kattepu.github.io/mario-ai-trader/';
  const redirectUri = url.origin + '/callback';

  if (req.method === 'GET' && path === '/') return json(req, { ok: true, navn: 'Mario Fotball WHOOP-kobling', konfigurert: klar, coach: !!env.ANTHROPIC_API_KEY, redirect_uri: redirectUri });
  if (req.method === 'GET' && path === '/kamper') return kamper(req, env, fetchFn);
  if (req.method === 'GET' && path === '/lagkamper') {
    const d = await lagkamper(env, fetchFn);
    return json(req, d, d.ok ? 200 : d.feil === 'Laget er ikke satt opp.' ? 503 : 502);
  }
  if (req.method === 'GET' && path === '/spiller') {
    const id = url.searchParams.get('id') || ''; if (!/^\d{3,10}$/.test(id)) return json(req, { ok: false, feil: 'Ugyldig spiller.' }, 400);
    const d = await hentFotball(env, 'spiller:v1:' + id, `${FB}/fotballdata/person/profil/?fiksId=${id}`, () => 6 * 36e5, h => Object.assign({ id }, lesSpillerprofil(h)), fetchFn);
    return json(req, d, d.ok ? 200 : 502);
  }
  if (req.method === 'GET' && path === '/kamprapport') {
    const id = url.searchParams.get('id') || ''; if (!/^\d{5,10}$/.test(id)) return json(req, { ok: false, feil: 'Ugyldig kamp.' }, 400);
    const d = await kamprapport(env, id, fetchFn);
    const pid = url.searchParams.get('spiller');
    if (d.ok && pid && /^\d{3,10}$/.test(pid)) d.meg = spillerStat(d, pid);
    return json(req, d, d.ok ? 200 : 502);
  }
  if (!env.DB) return json(req, { feil: 'Serveren mangler lagring (KV).' }, 500);
  if (req.method === 'POST' && path === '/kalender') return kalender(req, env, fetchFn);

  if (req.method === 'GET' && path === '/login') {
    if (!klar) return side('WHOOP ikke satt opp', '<h1>WHOOP er ikke satt opp ennå</h1><p>Client ID og Client Secret mangler på serveren.</p>');
    const state = hex(32);
    await env.DB.put('state:' + state, '1', { expirationTtl: 900 });
    const u = new URL(AUTH_URL);
    u.searchParams.set('response_type', 'code'); u.searchParams.set('client_id', env.WHOOP_CLIENT_ID);
    u.searchParams.set('redirect_uri', redirectUri); u.searchParams.set('scope', SCOPES); u.searchParams.set('state', state);
    return Response.redirect(u.toString(), 302);
  }

  if (req.method === 'GET' && path === '/callback') {
    const feil = url.searchParams.get('error');
    if (feil) return side('Avbrutt', `<h1>WHOOP ble ikke koblet til</h1><p>${esc(url.searchParams.get('error_description') || feil)}</p><a class="b" href="${esc(appUrl)}">Tilbake til appen</a>`);
    const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
    if (!state || !(await env.DB.get('state:' + state))) return side('Utløpt', '<h1>Lenken er utløpt</h1><p>Gå tilbake til appen og trykk «Koble til WHOOP» på nytt.</p>');
    await env.DB.delete('state:' + state);
    let t;
    try { t = await tokenKall(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri }, fetchFn); }
    catch (e) { return side('Feil', `<h1>Noe gikk galt</h1><p>${esc(e.message)}</p><a class="b" href="${esc(appUrl)}">Tilbake til appen</a>`); }
    const sid = b64u(32), k = kode();
    await env.DB.put('sess:' + sid, JSON.stringify(Object.assign({ laget: Date.now() }, t)));
    await env.DB.put('claim:' + k, sid, { expirationTtl: 900 });
    const tilbake = appUrl + '?whoop=' + k;
    return side('WHOOP koblet til', `<h1>WHOOP er koblet til ✓</h1><p>Går tilbake til appen…</p>
      <a class="b" href="${esc(tilbake)}">Tilbake til Mario Fotball</a>
      <p style="margin-top:20px">Hvis appen ikke henter dataene selv, skriv denne koden under Profil → WHOOP:</p><div class="kode">${k}</div>
      <script>setTimeout(function(){location.href=${JSON.stringify(tilbake)}},1200)</script>`);
  }

  if (path.startsWith('/video/')) {
    const vsid = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!/^[A-Za-z0-9_-]{40,}$/.test(vsid)) return json(req, { feil: 'Ikke koblet til.' }, 401);
    const vbody = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    return video(path, req, vbody, env, vsid, Object.assign((d, st) => json(req, d, st), { cors: cors(req) }), fetchFn);
  }

  if (req.method !== 'POST') return json(req, { feil: 'Ikke funnet.' }, 404);
  const body = await req.json().catch(() => ({}));

  if (path === '/claim') {
    const k = String(body.kode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const sid = k.length === 6 ? await env.DB.get('claim:' + k) : null;
    if (!sid) return json(req, { feil: 'Ukjent eller utløpt kode. Koble til WHOOP på nytt.' }, 400);
    await env.DB.delete('claim:' + k);
    return json(req, { ok: true, sid });
  }

  const sid = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!/^[A-Za-z0-9_-]{40,}$/.test(sid)) return json(req, { feil: 'Ikke koblet til.' }, 401);

  if (path === '/data') {
    let s;
    try { s = await tilgang(env, sid, fetchFn); } catch (e) { return json(req, { feil: 'WHOOP-innloggingen har gått ut. Koble til på nytt.', detalj: e.message }, 401); }
    if (!s) return json(req, { feil: 'Ikke koblet til. Koble til WHOOP på nytt.' }, 401);
    const start = new Date(Date.now() - (DAGER + 1) * 864e5).toISOString();
    try {
      const kroppKall = fetchFn(API + '/v2/user/measurement/body', { headers: { Authorization: 'Bearer ' + s.access } }).then(r => r.ok ? r.json() : null).catch(() => null);
      const [recovery, sleep, cycle, workout, body] = await Promise.all([...['/v2/recovery', '/v2/activity/sleep', '/v2/cycle', '/v2/activity/workout'].map(p => hentAlle(p, s.access, start, fetchFn)), kroppKall]);
      return json(req, Object.assign({ ok: true, hentet: Date.now(), dager: DAGER }, forenkle({ recovery, sleep, cycle, workout, body })));
    } catch (e) {
      if (e.code === 401) { await env.DB.put('sess:' + sid, JSON.stringify(Object.assign({}, s, { exp: 0 }))); return json(req, { feil: 'Prøv igjen – tilgangen ble fornyet.' }, 503); }
      return json(req, { feil: 'Fikk ikke hentet data fra WHOOP: ' + e.message }, 502);
    }
  }

  if (req.method === 'POST' && path === '/coach') {
    return coach(body, env, sid, { kampliste: () => lagkamper(env, fetchFn), kamprapport: id => kamprapport(env, id, fetchFn), spillerStat, klient: deps.claude }, (d, st) => json(req, d, st));
  }

  if (path === '/logout') {
    const s = await env.DB.get('sess:' + sid, 'json');
    if (s && s.access) { try { await fetchFn(API + '/v2/user/access', { method: 'DELETE', headers: { Authorization: 'Bearer ' + s.access } }); } catch { /* fjernes uansett */ } }
    await env.DB.delete('sess:' + sid);
    return json(req, { ok: true });
  }

  return json(req, { feil: 'Ikke funnet.' }, 404);
}

export default { fetch: (req, env) => handle(req, env) };
