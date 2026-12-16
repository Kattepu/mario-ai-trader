// Mario Fotball – videoroboten (serverdelen).
// Appen legger inn en jobb (lenke til kampvideoen). Roboten i skyen (.github/workflows/video.yml) henter
// jobber fra køen, lager bilder Mario trykker seg selv på, og deretter selve analysen.
// Alt (lenke, bilder, resultat) ligger her i KV – aldri i den offentlige GitHub-loggen.

export const MAKS_AKTIVE = 3, MAKS_PER_DAG = 10;
const TTL = 60 * 864e2;
const AKTIV = new Set(['kø', 'jobber', 'velg']);

async function sha(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const nyId = () => Date.now().toString(36).padStart(9, '0') + [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
const gyldigId = id => /^[0-9a-z]{9}[0-9a-f]{12}$/.test(String(id || ''));

// det appen får se (aldri lenken)
function offentlig(j) {
  if (!j) return null;
  const { url: _u, eier: _e, ...rest } = j;
  // roboten oppdaterer fremdriften hele tiden – står den stille, har den stoppet
  const stille = Date.now() - (j.oppdatert || j.laget || 0);
  if (j.status === 'jobber' && stille > 45 * 6e4) Object.assign(rest, { status: 'feil', melding: 'Roboten stoppet uten å bli ferdig. Prøv igjen.' });
  if (j.status === 'kø' && stille > 3 * 36e5) Object.assign(rest, { status: 'feil', melding: 'Roboten startet ikke. Prøv igjen senere.' });
  return rest;
}

function rensKamp(k) {
  if (!k || typeof k !== 'object') return null;
  const s = (v, n = 80) => v == null ? null : String(v).slice(0, n);
  const tall = v => Number.isFinite(+v) && v !== null && v !== '' ? +v : null;
  return {
    fiksKamp: /^\d{5,10}$/.test(String(k.fiksKamp || '')) ? String(k.fiksKamp) : null,
    dato: /^\d{4}-\d{2}-\d{2}$/.test(String(k.dato || '')) ? k.dato : null,
    mot: s(k.mot), hb: k.hb === 'H' || k.hb === 'B' ? k.hb : null, res: s(k.res, 12),
    min: tall(k.min), start: !!k.start, inn: tall(k.inn), ut: tall(k.ut), mal: tall(k.mal),
  };
}

// Starter roboten med en gang (GitHubs klokkestyrte kjøring er treg og upålitelig).
// Krever GH_ROBOT_TOKEN: en GitHub-nøkkel som bare kan starte jobber i dette repoet.
export async function startRobot(env, fetchFn = fetch) {
  if (!env.GH_ROBOT_TOKEN) return false;
  try {
    const r = await fetchFn('https://api.github.com/repos/Kattepu/mario-ai-trader/actions/workflows/video.yml/dispatches', {
      method: 'POST', body: JSON.stringify({ ref: 'main' }),
      headers: { Authorization: 'Bearer ' + env.GH_ROBOT_TOKEN, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'mario-fotball', 'Content-Type': 'application/json' },
    });
    return r.status === 204;
  } catch { return false; }
}

export async function video(path, req, body, env, sid, svar, fetchFn = fetch) {
  const sess = await env.DB.get('sess:' + sid);
  if (!sess) return svar({ feil: 'Ikke koblet til. Koble til WHOOP på nytt.' }, 401);
  const eier = await sha(sid), mineKey = 'video:mine:' + eier;
  const mine = (await env.DB.get(mineKey, 'json')) || [];
  const url = new URL(req.url);
  const hent = async id => {
    if (!gyldigId(id) || !mine.includes(id)) return null;
    const j = await env.DB.get('video:jobb:' + id, 'json');
    return j && j.eier === eier ? j : null;
  };

  if (req.method === 'GET' && path === '/video/liste') {
    const jobber = (await Promise.all(mine.map(id => env.DB.get('video:jobb:' + id, 'json')))).filter(j => j && j.eier === eier);
    // fjern jobber som har gått ut
    if (jobber.length !== mine.length) await env.DB.put(mineKey, JSON.stringify(jobber.map(j => j.id)), { expirationTtl: TTL });
    return svar({ ok: true, jobber: jobber.map(j => { const o = offentlig(j); delete o.resultat; delete o.valgBilder; return o; }) });
  }
  if (req.method === 'GET' && path === '/video/jobb') {
    const j = await hent(url.searchParams.get('id'));
    return j ? svar({ ok: true, jobb: offentlig(j) }) : svar({ feil: 'Fant ikke analysen.' }, 404);
  }
  if (req.method === 'GET' && path === '/video/bilde') {
    const j = await hent(url.searchParams.get('id')), navn = url.searchParams.get('navn') || '';
    if (!j || !/^(valg\d{1,2}|oy\d{1,2}_\d)$/.test(navn)) return svar({ feil: 'Fant ikke bildet.' }, 404);
    const b = await env.DB.get(`video:bilde:${j.id}:${navn}`, 'arrayBuffer');
    if (!b) return svar({ feil: 'Fant ikke bildet.' }, 404);
    return new Response(b, { headers: Object.assign({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }, svar.cors) });
  }
  if (req.method !== 'POST') return svar({ feil: 'Ikke funnet.' }, 404);

  if (path === '/video/start') {
    const lenke = String(body.url || '').trim();
    let u;
    try { u = new URL(lenke); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || lenke.length > 2000) return svar({ feil: 'Lim inn en gyldig lenke (som starter med https://) til videoen.' }, 400);
    const aktive = (await Promise.all(mine.map(id => env.DB.get('video:jobb:' + id, 'json')))).filter(j => j && AKTIV.has(offentlig(j).status));
    if (aktive.length >= MAKS_AKTIVE) return svar({ feil: `Du har allerede ${aktive.length} analyser på gang. Vent til en er ferdig.` }, 429);
    const dag = new Date().toISOString().slice(0, 10), tellKey = `video:n:${eier}:${dag}`;
    const n = +(await env.DB.get(tellKey)) || 0;
    if (n >= MAKS_PER_DAG) return svar({ feil: 'Du har startet mange analyser i dag. Prøv igjen i morgen.' }, 429);
    const id = nyId();
    const jobb = {
      id, eier, url: lenke, laget: Date.now(), oppdatert: Date.now(),
      kamp: rensKamp(body.kamp), fiksId: /^\d{3,10}$/.test(String(body.fiksId || '')) ? String(body.fiksId) : null,
      drakt: String(body.drakt || '').slice(0, 40) || null,
      status: 'kø', fase: 'valg', fremdrift: 0, melding: 'I kø – roboten starter om noen minutter.',
    };
    await env.DB.put('video:jobb:' + id, JSON.stringify(jobb), { expirationTtl: TTL });
    await env.DB.put('video:ko:' + id, '1', { expirationTtl: 2 * 864e2 });
    await env.DB.put(mineKey, JSON.stringify([id, ...mine].slice(0, 30)), { expirationTtl: TTL });
    await env.DB.put(tellKey, String(n + 1), { expirationTtl: 2 * 864e2 });
    if (await startRobot(env, fetchFn)) jobb.melding = 'I kø – roboten starter om et par minutter.';
    return svar({ ok: true, jobb: offentlig(jobb) });
  }

  if (path === '/video/valg') {
    const j = await hent(body.id);
    if (!j) return svar({ feil: 'Fant ikke analysen.' }, 404);
    if (j.status !== 'velg') return svar({ feil: 'Analysen venter ikke på at du skal velge.' }, 409);
    const bilder = j.valgBilder || [];
    const valg = (Array.isArray(body.valg) ? body.valg : []).slice(0, 20).map(v => {
      const b = bilder.find(x => x.navn === (v && v.bilde));
      if (!b) return null;
      const boks = v.boks == null ? null : Number.isInteger(v.boks) && v.boks >= 0 && v.boks < b.bokser.length ? v.boks : undefined;
      return boks === undefined ? null : { bilde: b.navn, boks };
    }).filter(Boolean);
    if (!valg.some(v => v.boks != null)) return svar({ feil: 'Trykk på deg selv i minst ett bilde.' }, 400);
    Object.assign(j, { valg, fase: 'analyse', status: 'kø', fremdrift: 0, melding: 'I kø – roboten starter analysen om noen minutter.', oppdatert: Date.now() });
    await env.DB.put('video:jobb:' + j.id, JSON.stringify(j), { expirationTtl: TTL });
    await env.DB.put('video:ko:' + j.id, '1', { expirationTtl: 2 * 864e2 });
    await startRobot(env, fetchFn);
    return svar({ ok: true, jobb: offentlig(j) });
  }

  if (path === '/video/slett') {
    const j = await hent(body.id);
    if (!j) return svar({ feil: 'Fant ikke analysen.' }, 404);
    const navn = [...(j.valgBilder || []).map(b => b.navn), ...((j.resultat && j.resultat.oyeblikk) || []).flatMap(o => o.bilder || [])];
    await Promise.all([
      env.DB.delete('video:jobb:' + j.id), env.DB.delete('video:ko:' + j.id),
      ...navn.map(n => env.DB.delete(`video:bilde:${j.id}:${n}`)),
    ]);
    await env.DB.put(mineKey, JSON.stringify(mine.filter(x => x !== j.id)), { expirationTtl: TTL });
    return svar({ ok: true });
  }
  return svar({ feil: 'Ikke funnet.' }, 404);
}
