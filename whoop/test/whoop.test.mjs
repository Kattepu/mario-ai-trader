// Tester for WHOOP-koblingen – kjør med: cd whoop && npm test (bruker falsk WHOOP, ingen ekte nøkler)
import assert from 'node:assert/strict';
import { handle, forenkle, lokalDato, lesIcs, lesLagkamper, lesKamprapport, spillerStat, lesSpillerprofil, kalenderUrl, utvidIcs } from '../src/index.js';

let pass = 0;
const test = async (n, fn) => { await fn(); pass++; console.log('  ✓ ' + n); };
function kv() { const m = new Map(); return { m, get: async (k, t) => m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); } }; }
const env = () => ({ DB: kv(), WHOOP_CLIENT_ID: 'cid', WHOOP_CLIENT_SECRET: 'hemmelig', APP_URL: 'https://kattepu.github.io/mario-ai-trader/' });
const W = 'https://whoop.test.workers.dev';
const req = (p, o = {}) => new Request(W + p, Object.assign({ headers: { Origin: 'https://kattepu.github.io' } }, o));

const DATA = {
  '/v2/recovery': [{ cycle_id: 1, sleep_id: 's1', created_at: '2026-12-16T06:10:00Z', score_state: 'SCORED', score: { recovery_score: 78, resting_heart_rate: 51, hrv_rmssd_milli: 92.4, spo2_percentage: 96.5, skin_temp_celsius: 33.4, user_calibrating: false } }],
  '/v2/activity/sleep': [
    { id: 's1', start: '2026-12-15T22:30:00Z', end: '2026-12-16T06:00:00Z', timezone_offset: '+01:00', nap: false, score_state: 'SCORED', score: { stage_summary: { total_in_bed_time_milli: 7.5 * 36e5, total_light_sleep_time_milli: 3.5 * 36e5, total_slow_wave_sleep_time_milli: 1.5 * 36e5, total_rem_sleep_time_milli: 1.8 * 36e5, total_awake_time_milli: 0.7 * 36e5, disturbance_count: 4, sleep_cycle_count: 5 }, sleep_needed: { baseline_milli: 8 * 36e5, need_from_sleep_debt_milli: 0.5 * 36e5, need_from_recent_strain_milli: 0.25 * 36e5, need_from_recent_nap_milli: -0.25 * 36e5 }, respiratory_rate: 14.2, sleep_consistency_percentage: 81, sleep_performance_percentage: 88, sleep_efficiency_percentage: 93 } },
    { id: 's2', start: '2026-12-16T12:00:00Z', end: '2026-12-16T12:30:00Z', timezone_offset: '+01:00', nap: true, score_state: 'SCORED', score: { stage_summary: {} } },
  ],
  '/v2/cycle': [{ id: 1, start: '2026-12-15T06:00:00Z', timezone_offset: '+01:00', score: { strain: 14.27, kilojoule: 11000, average_heart_rate: 70 } }],
  '/v2/activity/workout': [{ id: 'w1', start: '2026-12-15T16:00:00Z', end: '2026-12-15T17:30:00Z', timezone_offset: '+01:00', sport_name: 'soccer', score_state: 'SCORED', score: { strain: 13.1, average_heart_rate: 151, max_heart_rate: 192, kilojoule: 3100, distance_meter: 8200, zone_durations: { zone_zero_milli: 60000, zone_one_milli: 600000, zone_two_milli: 1200000, zone_three_milli: 1500000, zone_four_milli: 1200000, zone_five_milli: 840000 } } }],
};

function fakeWhoop({ utlopt = false } = {}) {
  const kall = [];
  let refreshNr = 0;
  const f = async (u, o = {}) => {
    const url = new URL(u); kall.push([o.method || 'GET', url.pathname, o.body ? String(o.body) : '']);
    if (url.pathname === '/oauth/oauth2/token') {
      const p = new URLSearchParams(o.body);
      assert.equal(p.get('client_secret'), 'hemmelig');
      if (p.get('grant_type') === 'authorization_code') { assert.equal(p.get('code'), 'abc'); assert.equal(p.get('redirect_uri'), W + '/callback'); return new Response(JSON.stringify({ access_token: 'A1', refresh_token: 'R1', expires_in: utlopt ? 0 : 3600 })); }
      assert.equal(p.get('grant_type'), 'refresh_token'); assert.equal(p.get('scope'), 'offline');
      refreshNr++; return new Response(JSON.stringify({ access_token: 'A' + (refreshNr + 1), refresh_token: 'R' + (refreshNr + 1), expires_in: 3600 }));
    }
    if (url.pathname.startsWith('/developer/v2/')) {
      assert.match(o.headers.Authorization, /^Bearer A\d$/);
      const p = url.pathname.replace('/developer', '');
      if (p === '/v2/user/access') return new Response(null, { status: 204 });
      if (p === '/v2/user/measurement/body') return new Response(JSON.stringify({ height_meter: 1.81, weight_kilogram: 73.4, max_heart_rate: 201 }));
      // side 2 for søvn, for å teste nextToken
      if (p === '/v2/activity/sleep' && !url.searchParams.get('nextToken')) return new Response(JSON.stringify({ records: [DATA[p][0]], next_token: 'neste' }));
      if (p === '/v2/activity/sleep') return new Response(JSON.stringify({ records: [DATA[p][1]] }));
      return new Response(JSON.stringify({ records: DATA[p] || [] }));
    }
    return new Response('nei', { status: 404 });
  };
  return { f, kall };
}

async function kobleTil(e, w) {
  const r = await handle(req('/login'), e, { fetch: w.f });
  const loc = new URL(r.headers.get('Location'));
  const state = loc.searchParams.get('state');
  const c = await handle(req(`/callback?code=abc&state=${state}`), e, { fetch: w.f });
  const html = await c.text();
  const k = /\?whoop=([A-Z0-9]{6})/.exec(html)[1];
  const cl = await (await handle(req('/claim', { method: 'POST', body: JSON.stringify({ kode: k }) }), e, { fetch: w.f })).json();
  return { loc, html, k, sid: cl.sid };
}

console.log('WHOOP-kobling');
await test('Helsesjekk viser om WHOOP er satt opp og hvilken redirect-adresse som brukes', async () => {
  let j = await (await handle(req('/'), { DB: kv() })).json();
  assert.equal(j.konfigurert, false); assert.equal(j.redirect_uri, W + '/callback');
  j = await (await handle(req('/'), env())).json(); assert.equal(j.konfigurert, true);
});
await test('Innlogging: riktig WHOOP-adresse, scopes og state; engangskode → tilgangsnøkkel (bare én gang)', async () => {
  const e = env(), w = fakeWhoop();
  const { loc, html, k, sid } = await kobleTil(e, w);
  assert.equal(loc.origin + loc.pathname, 'https://api.prod.whoop.com/oauth/oauth2/auth');
  assert.equal(loc.searchParams.get('client_id'), 'cid');
  assert.match(loc.searchParams.get('scope'), /offline/); assert.match(loc.searchParams.get('scope'), /read:recovery/);
  assert.ok(loc.searchParams.get('state').length >= 32);
  assert.ok(!html.includes('hemmelig') && !html.includes('A1') && !html.includes('R1'), 'ingen nøkler i siden');
  assert.ok(sid && sid.length >= 40);
  const igjen = await handle(req('/claim', { method: 'POST', body: JSON.stringify({ kode: k }) }), e, { fetch: w.f });
  assert.equal(igjen.status, 400);
});
await test('Avviser ukjent state og manglende tilgangsnøkkel', async () => {
  const e = env(), w = fakeWhoop();
  assert.match(await (await handle(req('/callback?code=abc&state=feil'), e, { fetch: w.f })).text(), /utløpt/);
  assert.equal((await handle(req('/data', { method: 'POST', body: '{}' }), e, { fetch: w.f })).status, 401);
  assert.equal((await handle(req('/data', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' + 'x'.repeat(43) } }), e, { fetch: w.f })).status, 401);
});
await test('Data: restitusjon, søvn (uten lur), strain og økter i lokal tid; flere sider hentes', async () => {
  const e = env(), w = fakeWhoop();
  const { sid } = await kobleTil(e, w);
  const r = await handle(req('/data', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' + sid, Origin: 'https://kattepu.github.io' } }), e, { fetch: w.f });
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://kattepu.github.io');
  const j = await r.json();
  assert.deepEqual(j.restitusjon[0], { dato: '2026-12-16', score: 78, hvilepuls: 51, hrv: 92, spo2: 96.5, hudtemp: 33.4, kalibrerer: false });
  assert.equal(j.sovn.length, 1); assert.equal(j.sovn[0].dato, '2026-12-16'); assert.equal(j.sovn[0].timer, 6.8); assert.equal(j.sovn[0].ytelse, 88);
  assert.equal(j.strain[0].strain, 14.3);
  assert.deepEqual([j.okter[0].sport, j.okter[0].min, j.okter[0].strain, j.okter[0].dato], ['soccer', 90, 13.1, '2026-12-15']);
  assert.ok(w.kall.some(k => k[1] === '/developer/v2/activity/sleep'));
  assert.deepEqual(j.okter[0].soner, [1, 10, 20, 25, 20, 14]);
  assert.deepEqual(j.kropp, { vekt: 73.4, hoyde: 1.81, makspuls: 201 });
  assert.deepEqual([j.sovn[0].behov, j.sovn[0].respirasjon, j.sovn[0].konsistens, j.sovn[0].forstyrrelser], [8.5, 14.2, 81, 4]);
  assert.deepEqual(j.lurer, [{ dato: '2026-12-16', min: 30 }]);
  assert.equal(j.dager, 28);
});
await test('Utløpt tilgang fornyes med refresh-token (offline), og nytt refresh-token lagres', async () => {
  const e = env(), w = fakeWhoop({ utlopt: true });
  const { sid } = await kobleTil(e, w);
  const j = await (await handle(req('/data', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' + sid } }), e, { fetch: w.f })).json();
  assert.equal(j.ok, true);
  const s = JSON.parse(e.DB.m.get('sess:' + sid));
  assert.equal(s.refresh, 'R2'); assert.equal(s.access, 'A2');
});
await test('Koble fra: trekker tilgangen hos WHOOP og sletter økta', async () => {
  const e = env(), w = fakeWhoop();
  const { sid } = await kobleTil(e, w);
  await handle(req('/logout', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer ' + sid } }), e, { fetch: w.f });
  assert.ok(w.kall.some(k => k[0] === 'DELETE' && k[1] === '/developer/v2/user/access'));
  assert.equal(e.DB.m.has('sess:' + sid), false);
});
await test('Lokal dato håndterer tidssoner', async () => {
  assert.equal(lokalDato('2026-12-15T23:30:00Z', '+01:00'), '2026-12-16');
  assert.equal(lokalDato('2026-12-16T03:00:00Z', '-05:00'), '2026-12-15');
  assert.deepEqual(forenkle({}), { restitusjon: [], sovn: [], lurer: [], strain: [], okter: [], venter: [], kropp: null });
});
await test('Økter WHOOP ikke har regnet ferdig sendes som «venter», ikke som vanlige økter', async () => {
  const f = forenkle({ workout: [
    { id: 'w9', start: '2026-12-17T10:00:00Z', end: '2026-12-17T11:30:00Z', timezone_offset: '+01:00', sport_name: 'soccer', score_state: 'PENDING_SCORE' },
    { id: 'w8', start: '2026-12-16T10:00:00Z', end: '2026-12-16T10:20:00Z', timezone_offset: '+01:00', sport_id: 0, score_state: 'UNSCORABLE' },
  ] });
  assert.deepEqual(f.okter, []);
  assert.deepEqual(f.venter.map(v => [v.id, v.dato, v.min, v.sport, v.status]), [['w9', '2026-12-17', 90, 'soccer', 'PENDING_SCORE'], ['w8', '2026-12-16', 20, 'sport 0', 'UNSCORABLE']]);
});
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Europe/Oslo:20270412T150000\r\nSUMMARY:Rana - Lyn\r\nLOCATION:Ranahallen\\, Mo i Rana\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20270405T130000Z\r\nSUMMARY:Ranheim - R\r\n ana\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';
await test('Terminliste: leser iCalendar (tidssoner, brettede linjer, escaping) og sorterer', async () => {
  const k = lesIcs(ICS);
  assert.deepEqual(k.map(x => [x.start, x.tittel]), [['2027-04-05T15:00', 'Ranheim - Rana'], ['2027-04-12T15:00', 'Rana - Lyn']]);
  assert.equal(k[1].sted, 'Ranahallen, Mo i Rana');
});
await test('Terminliste: /kamper henter bare fra fotball.no og cacher', async () => {
  const e = env(); let n = 0;
  const f = async u => { n++; assert.match(u, /^https:\/\/www\.fotball\.no\//); return new Response(ICS); };
  assert.equal((await handle(req('/kamper'), e, { fetch: f })).status, 503);
  e.FOTBALL_ICS = 'https://evil.example/x.ics';
  assert.equal((await handle(req('/kamper'), e, { fetch: f })).status, 503);
  e.FOTBALL_ICS = 'https://www.fotball.no/x.ics';
  const j = await (await handle(req('/kamper'), e, { fetch: f })).json();
  assert.equal(j.kamper.length, 2);
  await handle(req('/kamper'), e, { fetch: f });
  assert.equal(n, 1);
});
await test('Terminliste: tom kalender (lavsesong) gir tom liste, ikke feil', async () => {
  const e = Object.assign(env(), { FOTBALL_ICS: 'https://www.fotball.no/footballapi/Calendar/GetCalendar?teamId=206540' });
  const r = await handle(req('/kamper'), e, { fetch: async () => new Response('BEGIN:VCALENDAR\r\nX-WR-CALNAME:Rana FK 1 Menn\r\nEND:VCALENDAR\r\n') });
  assert.equal(r.status, 200); assert.deepEqual((await r.json()).kamper, []);
});
// Liten, oppdiktet utgave av sidene på fotball.no (samme oppbygning som de ekte)
const LAGSIDE = `<div id="AllMatchesContainer"><table><tr><th>Dato</th></tr>
<tr class=""> <td class="noWrap"><a href="/fotballdata/kamp/?fiksId=9000001">06.04.2027</a></td> <td>tirsdag</td> <td class="noWrap">13:00</td> <td><a href="/fotballdata/lag/hjem/?fiksId=206540">Rana FK</a></td> <td class="noWrap"><a href="/fotballdata/kamp/?fiksId=9000001">2 - 1</a></td> <td><a href="/fotballdata/lag/hjem/?fiksId=11">Bod&#xF8;-laget</a></td> <td><a href="#">Stadion</a></td> <td><a href="#">2 divisjon menn avdeling 2</a></td> </tr>
<tr class=""> <td class="noWrap"><a href="/fotballdata/kamp/?fiksId=9000002">12.04.2027</a></td> <td>mandag</td> <td class="noWrap">18:00</td> <td><a href="/fotballdata/lag/hjem/?fiksId=12">Borte IL</a></td> <td class="noWrap"><a href="/fotballdata/kamp/?fiksId=9000002">-</a></td> <td><a href="/fotballdata/lag/hjem/?fiksId=206540">Rana FK</a></td> <td></td> <td></td> </tr></table></div>`;
const spiller = (nr, id, navn, ekstra = '') => `<div class="matchPlayerListItem"><div class="playerContent"> <div class="playerNumber"> ${nr} </div> <a href="/fotballdata/person/profil/?fiksId=${id}" class="playerName"> ${navn} </a>${ekstra}</div></div>`;
const hend = (id, side, min, innhold) => `<div id="${id}" class="timelineEventLine ${side}" data-dsdesign="True"> <div class="timelineMinute"> ${min}<span>&apos;</span> </div> <div class="timelineEvent">${innhold}</div> </div>`;
const RAPPORT = `<title>Rana FK - Bodø-laget - 06.04.2027 13:00 - Norges Fotballforbund</title><span class="endResult">2 - 1</span>
<div data-tab="kamptropper"><ul><li class="atomicHalfWidth homeTeamWrapper"> <h3>Rana FK</h3> <h4>Startoppstilling:</h4> ${spiller(7, 111, 'Mario Testesen')}${spiller(9, 222, 'Spiss Spissen')}
<h4>Innbyttere:</h4> ${spiller(17, 333, 'Innbytter Innbyttesen')}${spiller(30, 444, 'Benk Benkesen')}</li>
<li class="atomicHalfWidth awayTeamWrapper"> <h3>Bodø-laget</h3> <h4>Startoppstilling:</h4> ${spiller(1, 901, 'Keeper Borte')} </li></ul></div>
<div class="tabulatedContentWrapper" data-tab="kamphendelser"><section class="a_matchTimeline dsDesign">
${hend(1, 'homeTeam', 12, '<div class="a_icon" data-icon="SportsAndOutdoors"></div><div class="timelineEventContent"><a href="/fotballdata/person/profil/?fiksId=111" class="eventHeading">Mario Testesen</a> <div>Spillem&#xE5;l</div></div>')}
${hend(2, 'awayTeam', 30, '<div class="a_icon" data-icon="SportsAndOutdoors"></div><div class="timelineEventContent"><a href="/fotballdata/person/profil/?fiksId=901" class="eventHeading">Keeper Borte</a> <div>Straffem&#xE5;l</div></div>')}
${hend(3, 'homeTeam', 55, '<div class="a_icon" data-icon="YellowCard2"></div><div class="timelineEventContent"><a href="/fotballdata/person/profil/?fiksId=111" class="eventHeading">Mario Testesen</a> <div>Advarsel</div></div>')}
${hend(4, 'homeTeam', 78, '<div class="a_icon" data-icon="SubInOut2"></div><div class="timelineEventContent"><div class="eventHeading"> <span>Inn: </span> <a href="/fotballdata/person/profil/?fiksId=333">Innbytter</a> </div> <div> <span>Ut: </span> <a href="/fotballdata/person/profil/?fiksId=111">Mario</a> </div></div>')}
${hend(5, 'homeTeam', '90 + 2', '<div class="a_icon" data-icon="SportsAndOutdoors"></div><div class="timelineEventContent"><a href="/fotballdata/person/profil/?fiksId=333" class="eventHeading">Innbytter</a> <div>Spillem&#xE5;l</div></div>')}
</section></div><div class="tabulatedContentWrapper" data-tab="dommere"></div>`;
await test('fotball.no: kampliste med dato, lag og resultat', async () => {
  const k = lesLagkamper(LAGSIDE);
  assert.equal(k.length, 2);
  assert.deepEqual([k[0].id, k[0].dato, k[0].hjemme.id, k[0].borte.navn, k[0].res], ['9000001', '2027-04-06', '206540', 'Bodø-laget', [2, 1]]);
  assert.equal(k[1].res, null);
});
await test('fotball.no: kamprapport gir tropp, hendelser og spilletid', async () => {
  const r = lesKamprapport(RAPPORT);
  assert.deepEqual(r.res, [2, 1]); assert.equal(r.hjemme.start.length, 2); assert.equal(r.hjemme.benk.length, 2);
  assert.deepEqual(spillerStat(r, '111'), { itroppen: true, spilt: true, start: true, side: 'H', inn: 0, ut: 78, min: 78, mal: 1, gule: 1, rode: 0 });
  assert.deepEqual([spillerStat(r, '333').inn, spillerStat(r, '333').min, spillerStat(r, '333').mal], [78, 12, 1]);
  assert.deepEqual(spillerStat(r, '444'), { itroppen: true, spilt: false, start: false, side: 'H', inn: null, ut: null, min: 0, mal: 0, gule: 0, rode: 0 });
  assert.deepEqual(spillerStat(r, '999'), { itroppen: false, spilt: false });
  assert.equal(r.hendelser.find(e => e.side === 'B').type, 'mal');
  // den ekte siden har linjeskift, tabulatorer og doble mellomrom inni taggene
  const rotete = lesKamprapport(RAPPORT.replace(/ class=/g, '\r\n\t  class=').replace(/> /g, '>\r\n\t\t'));
  assert.equal(spillerStat(rotete, '111').min, 78); assert.equal(spillerStat(rotete, '111').mal, 1);
});
await test('fotball.no: selvmål gir ikke mål til spilleren, og ekstraomganger gir riktig spilletid', async () => {
  const r = lesKamprapport(RAPPORT.replace('<span class="endResult">2 - 1</span>', '<span class="endResult">2 - 2</span>').replace('</section>',
    hend(6, 'homeTeam', 100, '<div class="a_icon" data-icon="SportsAndOutdoorsRed"></div><div class="timelineEventContent"><a href="/fotballdata/person/profil/?fiksId=222" class="eventHeading">Spiss Spissen</a> <div>Selvm&#xE5;l</div></div>')
    + hend(7, 'homeTeam', 100, '<div class="a_icon" data-icon="SportsAndOutdoorsRed"></div><div class="timelineEventContent"><a href="/fotballdata/person/profil/?fiksId=222" class="eventHeading">Spiss Spissen</a> <div></div></div>')
    + hend(8, 'homeTeam', 120, '<div class="timelineEventContent"> <div class="eventHeading"></div> <div>Kampen er slutt</div> </div>') + '</section>'));
  assert.equal(spillerStat(r, '222').mal, 0);
  assert.equal(r.hendelser.filter(e => e.type === 'selvmal').length, 2);
  assert.equal(spillerStat(r, '222').min, 120); assert.equal(spillerStat(r, '333').min, 42);
});
await test('fotball.no: /lagkamper og /kamprapport henter bare fra fotball.no og cacher', async () => {
  const e = Object.assign(env(), { FOTBALL_LAG: '206540' }); const kall = [];
  const f = async u => { kall.push(u); assert.match(u, /^https:\/\/www\.fotball\.no\/fotballdata\//); return new Response(u.includes('/lag/') ? LAGSIDE : RAPPORT); };
  const a = await (await handle(req('/lagkamper'), e, { fetch: f })).json();
  assert.equal(a.kamper.length, 2);
  const b = await (await handle(req('/kamprapport?id=9000001&spiller=111'), e, { fetch: f })).json();
  assert.equal(b.meg.min, 78);
  await handle(req('/kamprapport?id=9000001'), e, { fetch: f }); await handle(req('/lagkamper'), e, { fetch: f });
  assert.equal(kall.length, 2);
  assert.equal((await handle(req('/kamprapport?id=../x'), e, { fetch: f })).status, 400);
});
await test('fotball.no: spillerprofilen gir offisiell sesongstatistikk', async () => {
  const P = `<title>Mario Testesen - Profil - Norges Fotballforbund</title><h3 class="a_dsSectionHeading"><div class="sectionHeadingContent">Sesongstatistikk</div></h3><table data-colspan="8"> <thead> <tr> <th>Sesong</th> <th>Lag</th> </tr> </thead> <tr> <td>2026</td> <td>Rana FK</td> <td>Topp</td> <td> <a href="#" data-fiksid="111" data-season-id="110" data-stat-type="any" data-team-id="206540">28</a> </td> <td> <a href="#" data-stat-type="goal" data-team-id="206540">4</a> </td> <td>0.14</td> <td> 1 </td> <td> 0 </td> </tr><tr> <td>2026</td> <td>Rana FK </td> <td>Ungdom 19 &#xE5;r</td> <td> <a href="#" data-fiksid="111" data-season-id="110" data-stat-type="any" data-team-id="207373">2</a> </td> <td> <a href="#" data-stat-type="goal" data-team-id="207373">2</a> </td> <td>0.14</td> <td> 1 </td> <td> 0 </td> </tr><tr> <td>2025</td> <td>Rana FK 2</td> <td>Voksen</td> <td> <a href="#" data-fiksid="111" data-season-id="110" data-stat-type="any" data-team-id="206541">5</a> </td> <td> <a href="#" data-stat-type="goal" data-team-id="206541">2</a> </td> <td>0.14</td> <td> 1 </td> <td> 0 </td> </tr> </table>`;
  const p = lesSpillerprofil(P);
  assert.equal(p.navn, 'Mario Testesen'); assert.equal(p.rader.length, 3);
  assert.deepEqual(p.rader[0], { sesong: 2026, lag: 'Rana FK', kategori: 'Topp', lagId: '206540', kamper: 28, mal: 4, gule: 1, rode: 0 });
  assert.equal(p.rader[1].kategori, 'Ungdom 19 år');
  const e = env(); const r = await (await handle(req('/spiller?id=3825686'), e, { fetch: async u => { assert.match(u, /^https:\/\/www\.fotball\.no\/fotballdata\/person\/profil\/\?fiksId=3825686$/); return new Response(P); } })).json();
  assert.equal(r.rader[0].mal, 4);
  assert.equal((await handle(req('/spiller?id=abc'), e, {})).status, 400);
});
await test('Treningskalender (XPS): bare gyldige, offentlige lenker godtas', async () => {
  assert.equal(kalenderUrl('webcal://cal.eksempel.no/feed/abc.ics'), 'https://cal.eksempel.no/feed/abc.ics');
  for (const u of ['http://localhost/x', 'https://127.0.0.1/x', 'ftp://a.no/x', 'https://bruker:pw@a.no/x', 'javascript:alert(1)', 'https://intern/x', '']) assert.equal(kalenderUrl(u), null, u);
});
await test('Treningskalender (XPS): henter økter med start/slutt, avviser ikke-kalender, cacher', async () => {
  const e = env(); let n = 0; const d = new Date(Date.now() + 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const ics = `BEGIN:VCALENDAR\r\nX-WR-CALNAME:Rana FK A-lag\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Europe/Oslo:${d}T100000\r\nDTEND;TZID=Europe/Oslo:${d}T113000\r\nSUMMARY:Styrke + forebygging\r\nLOCATION:Styrkerommet\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  const f = async u => { n++; return new Response(u.includes('feil') ? '<html>ikke kalender</html>' : ics); };
  const post = body => handle(req('/kalender', { method: 'POST', body: JSON.stringify(body) }), e, { fetch: f });
  const j = await (await post({ url: 'webcal://xps.eksempel.com/cal/hemmelig' })).json();
  assert.equal(j.navn, 'Rana FK A-lag'); assert.equal(j.okter.length, 1);
  assert.equal(j.okter[0].slutt.slice(11), '11:30'); assert.equal(j.okter[0].sted, 'Styrkerommet');
  await post({ url: 'webcal://xps.eksempel.com/cal/hemmelig' }); assert.equal(n, 1);
  assert.equal((await post({ url: 'https://xps.eksempel.com/feil' })).status, 502);
  assert.equal((await post({ url: 'http://localhost/x' })).status, 400);
  assert.ok(![...e.DB.m.keys()].some(k => k.includes('hemmelig')));
});
await test('Treningskalender: faste økter (RRULE) utvides, med unntak, avlysning og flyttet økt', async () => {
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=Europe/Oslo:20270104T170000', 'DTEND;TZID=Europe/Oslo:20270104T183000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270131T230000Z', 'EXDATE;TZID=Europe/Oslo:20270111T170000', 'SUMMARY:Lagtrening', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a', 'RECURRENCE-ID;TZID=Europe/Oslo:20270113T170000', 'DTSTART;TZID=Europe/Oslo:20270113T190000', 'SUMMARY:Lagtrening (flyttet)', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'DTSTART;VALUE=DATE:20270108', 'RRULE:FREQ=DAILY;COUNT=2', 'SUMMARY:Samling', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:c', 'DTSTART:20270105T100000Z', 'STATUS:CANCELLED', 'SUMMARY:Avlyst', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const u = utvidIcs(lesIcs(ics), '2027-01-01', '2027-02-28');
  const lag = u.filter(e => e.tittel.startsWith('Lagtrening')).map(e => e.start);
  assert.deepEqual(lag, ['2027-01-04T17:00', '2027-01-06T17:00', '2027-01-13T19:00', '2027-01-18T17:00', '2027-01-20T17:00', '2027-01-25T17:00', '2027-01-27T17:00']);
  assert.equal(u.find(e => e.start === '2027-01-04T17:00').slutt, '2027-01-04T18:30');
  assert.deepEqual(u.filter(e => e.tittel === 'Samling').map(e => e.start.slice(0, 10)), ['2027-01-08', '2027-01-09']);
  assert.ok(!u.some(e => e.tittel === 'Avlyst'));
});
// ---------- Coach (falsk Claude – ingen ekte nøkkel eller kall) ----------
function falskClaude(svarListe) {
  const kall = [];
  return { kall, beta: { messages: { create: async p => { kall.push(JSON.parse(JSON.stringify(p))); const r = svarListe.shift(); if (r instanceof Error) throw r; return r; } } } };
}
const SID = 'x'.repeat(43);
const coachReq = body => req('/coach', { method: 'POST', headers: { Origin: 'https://kattepu.github.io', Authorization: 'Bearer ' + SID }, body: JSON.stringify(body) });
await test('Coach: krever nøkkel på serveren og WHOOP-innlogging', async () => {
  const e = env();
  let r = await handle(coachReq({ melding: 'hei' }), e, {});
  assert.equal(r.status, 503); assert.match((await r.json()).feil, /API-nøkkelen mangler/);
  e.ANTHROPIC_API_KEY = 'sk-test';
  r = await handle(coachReq({ melding: 'hei' }), e, {});
  assert.equal(r.status, 401);
  assert.equal((await (await handle(req('/'), e, {})).json()).coach, true);
});
await test('Coach: går inn i kamprapporten med verktøy og svarer med Marios tall', async () => {
  const e = Object.assign(env(), { ANTHROPIC_API_KEY: 'sk-test', FOTBALL_LAG: '206540' });
  await e.DB.put('sess:' + SID, JSON.stringify({ access: 'a' }));
  const tenk = { type: 'thinking', thinking: '', signature: 'sig1' };
  const claude = falskClaude([
    { stop_reason: 'tool_use', content: [tenk, { type: 'text', text: 'Jeg sjekker kampen.' }, { type: 'tool_use', id: 'tu1', name: 'hent_kamprapport', input: { kamp_id: '9000001' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Du startet og scoret i 12. minutt ⚽' }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Bra jobba!' }] },
  ]);
  const f = async u => new Response(u.includes('/lag/') ? LAGSIDE : RAPPORT);
  const r = await (await handle(coachReq({ melding: 'Analyser siste kamp', data: 'restitusjon 80%', fiksId: '111' }), e, { fetch: f, claude })).json();
  assert.equal(r.ok, true); assert.match(r.svar, /Jeg sjekker kampen\.[\s\S]*scoret i 12/); assert.deepEqual(r.kamper, ['9000001']);
  const [k1, k2] = claude.kall;
  assert.equal(k1.model, 'claude-opus-5-5'); assert.equal(k1.fallbacks, 'default'); assert.deepEqual(k1.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(k1.output_config.effort, 'medium'); assert.ok(!('thinking' in k1) && !('temperature' in k1));
  assert.match(k1.messages[0].content[0].text, /<appdata[\s\S]*restitusjon 80%/);
  // verktøysvaret: navn i stedet for ID-er, og Marios tall
  const tr = k2.messages[2].content[0], rap = JSON.parse(tr.content);
  assert.equal(tr.tool_use_id, 'tu1'); assert.deepEqual(rap.mario.mål, 1); assert.equal(rap.mario.startet, true); assert.equal(rap.mario.minutter, 78);
  assert.ok(rap.hendelser.some(h => h.type === 'mål' && /Mario Testesen/.test(h.spiller)));
  assert.deepEqual(k2.messages[1].content[0], tenk); // tankeblokken sendes tilbake uendret
  // neste spørsmål: samme data sendes ikke på nytt, og historikken bare legges til
  await handle(coachReq({ melding: 'Takk!', data: 'restitusjon 80%', fiksId: '111' }), e, { fetch: f, claude });
  const k3 = claude.kall[2];
  assert.equal(k3.messages.length, 5); assert.deepEqual(k3.messages.slice(0, 4), k2.messages.concat([{ role: 'assistant', content: [{ type: 'text', text: 'Du startet og scoret i 12. minutt ⚽' }] }]));
  assert.deepEqual(k3.messages[4].content, [{ type: 'text', text: 'Takk!' }]);
});
await test('Coach: feil kamp-ID gir feil til Claude, og grense per dag', async () => {
  const e = Object.assign(env(), { ANTHROPIC_API_KEY: 'sk-test' });
  await e.DB.put('sess:' + SID, JSON.stringify({ access: 'a' }));
  const claude = falskClaude([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'hent_kamprapport', input: { kamp_id: '../x' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] },
  ]);
  await handle(coachReq({ melding: 'kamp?' }), e, { fetch: async () => { throw new Error('skal ikke hentes'); }, claude });
  const tr = claude.kall[1].messages[2].content[0];
  assert.equal(tr.is_error, true); assert.match(tr.content, /ugyldig kamp-ID/);
  const dag = new Date(Date.now() + 36e5).toISOString().slice(0, 10);
  await e.DB.put(`coachn:${SID}:${dag}`, '40');
  const r = await handle(coachReq({ melding: 'en til' }), e, { claude });
  assert.equal(r.status, 429);
  await handle(coachReq({ nullstill: true }), e, {}); assert.equal(await e.DB.get('coach:' + SID), null);
});

// ---------- videoroboten ----------
const vReq = (p, body, sid = SID) => req(p, body === undefined ? { headers: { Origin: 'https://kattepu.github.io', Authorization: 'Bearer ' + sid } }
  : { method: 'POST', headers: { Origin: 'https://kattepu.github.io', Authorization: 'Bearer ' + sid }, body: JSON.stringify(body) });
await test('Video: start legger jobben i kø, og lenken vises aldri i appen', async () => {
  const e = env();
  let r = await handle(vReq('/video/start', { url: 'https://x.no/v.mp4' }), e, {});
  assert.equal(r.status, 401);
  await e.DB.put('sess:' + SID, JSON.stringify({ access: 'a' }));
  r = await handle(vReq('/video/start', { url: 'http://x.no/v.mp4' }), e, {}); assert.equal(r.status, 400);
  r = await handle(vReq('/video/start', { url: 'javascript:alert(1)' }), e, {}); assert.equal(r.status, 400);
  r = await handle(vReq('/video/start', { url: 'https://x.no/hemmelig.mp4', kamp: { fiksKamp: '8987709', dato: '2026-09-01', mot: 'Bodø', hb: 'H', min: 90, start: true, x: 'y' }, fiksId: '3825686' }), e, {});
  const d = await r.json();
  assert.equal(r.status, 200); assert.equal(d.jobb.status, 'kø'); assert.equal(d.jobb.url, undefined); assert.equal(d.jobb.eier, undefined);
  assert.equal(d.jobb.kamp.x, undefined); assert.equal(d.jobb.kamp.fiksKamp, '8987709');
  assert.ok(await e.DB.get('video:ko:' + d.jobb.id));
  const lagret = await e.DB.get('video:jobb:' + d.jobb.id, 'json');
  assert.equal(lagret.url, 'https://x.no/hemmelig.mp4'); assert.equal(lagret.fiksId, '3825686');
  const liste = await (await handle(vReq('/video/liste'), e, {})).json();
  assert.equal(liste.jobber.length, 1); assert.ok(!JSON.stringify(liste).includes('hemmelig'));
  const jobb = await (await handle(vReq('/video/jobb?id=' + d.jobb.id), e, {})).json();
  assert.ok(!JSON.stringify(jobb).includes('hemmelig'));
  // grenser: maks 3 aktive
  await handle(vReq('/video/start', { url: 'https://x.no/2' }), e, {});
  await handle(vReq('/video/start', { url: 'https://x.no/3' }), e, {});
  r = await handle(vReq('/video/start', { url: 'https://x.no/4' }), e, {}); assert.equal(r.status, 429);
});
await test('Video: andre kan ikke se jobben din', async () => {
  const e = env(), ANNEN = 'y'.repeat(43);
  await e.DB.put('sess:' + SID, '{}'); await e.DB.put('sess:' + ANNEN, '{}');
  const d = await (await handle(vReq('/video/start', { url: 'https://x.no/v' }), e, {})).json();
  assert.equal((await handle(vReq('/video/jobb?id=' + d.jobb.id, undefined, ANNEN), e, {})).status, 404);
  assert.equal((await handle(vReq('/video/slett', { id: d.jobb.id }, ANNEN), e, {})).status, 404);
  assert.equal((await handle(vReq('/video/bilde?id=' + d.jobb.id + '&navn=valg0', undefined, ANNEN), e, {})).status, 404);
  assert.equal((await handle(vReq('/video/bilde?id=' + d.jobb.id + '&navn=../x'), e, {})).status, 404);
});
await test('Video: velg deg selv → analysen legges i kø, bilder og sletting', async () => {
  const e = env();
  await e.DB.put('sess:' + SID, '{}');
  const { jobb } = await (await handle(vReq('/video/start', { url: 'https://x.no/v' }), e, {})).json();
  await e.DB.delete('video:ko:' + jobb.id);  // roboten har tatt jobben
  let r = await handle(vReq('/video/valg', { id: jobb.id, valg: [{ bilde: 'valg0', boks: 1 }] }), e, {});
  assert.equal(r.status, 409);
  const j = await e.DB.get('video:jobb:' + jobb.id, 'json');
  Object.assign(j, { status: 'velg', valgBilder: [{ navn: 'valg0', t: 10, bokser: [[0, 0, .1, .2], [.5, .5, .6, .7]] }, { navn: 'valg1', t: 20, bokser: [] }] });
  await e.DB.put('video:jobb:' + jobb.id, JSON.stringify(j));
  await e.DB.put(`video:bilde:${jobb.id}:valg0`, 'JPEGDATA');
  const b = await handle(vReq(`/video/bilde?id=${jobb.id}&navn=valg0`), e, {});
  assert.equal(b.headers.get('Content-Type'), 'image/jpeg'); assert.equal(await b.text(), 'JPEGDATA');
  r = await handle(vReq('/video/valg', { id: jobb.id, valg: [{ bilde: 'valg1', boks: null }] }), e, {}); assert.equal(r.status, 400);
  r = await handle(vReq('/video/valg', { id: jobb.id, valg: [{ bilde: 'valg0', boks: 7 }] }), e, {}); assert.equal(r.status, 400);
  r = await handle(vReq('/video/valg', { id: jobb.id, valg: [{ bilde: 'valg0', boks: 1 }, { bilde: 'valg1', boks: null }, { bilde: 'finnesikke', boks: 0 }] }), e, {});
  const d = await r.json();
  assert.equal(d.jobb.fase, 'analyse'); assert.equal(d.jobb.status, 'kø'); assert.equal(d.jobb.valg.length, 2);
  assert.ok(await e.DB.get('video:ko:' + jobb.id));
  await handle(vReq('/video/slett', { id: jobb.id }), e, {});
  assert.equal(await e.DB.get('video:jobb:' + jobb.id), null); assert.equal(await e.DB.get(`video:bilde:${jobb.id}:valg0`), null);
  assert.equal((await (await handle(vReq('/video/liste'), e, {})).json()).jobber.length, 0);
});
await test('Video: serveren starter roboten med en gang (hvis GitHub-nøkkelen finnes)', async () => {
  const e = env(); await e.DB.put('sess:' + SID, '{}');
  const kall = []; const f = async (u, o) => { kall.push([u, o]); return new Response(null, { status: 204 }); };
  await handle(vReq('/video/start', { url: 'https://x.no/v' }), e, { fetch: f });
  assert.equal(kall.length, 0);  // ingen nøkkel → ingen kall
  e.GH_ROBOT_TOKEN = 'ghp_test';
  const d = await (await handle(vReq('/video/start', { url: 'https://x.no/v2' }), e, { fetch: f })).json();
  assert.equal(kall.length, 1); assert.match(kall[0][0], /actions\/workflows\/video\.yml\/dispatches$/);
  assert.equal(kall[0][1].headers.Authorization, 'Bearer ghp_test'); assert.equal(JSON.parse(kall[0][1].body).ref, 'main');
  assert.match(d.jobb.melding, /et par minutter/);
  // feil hos GitHub stopper ikke jobben
  const r = await handle(vReq('/video/start', { url: 'https://x.no/v3' }), e, { fetch: async () => { throw new Error('nede'); } });
  assert.equal(r.status, 200);
});
console.log(`\n${pass} tester bestått – alt OK`);
