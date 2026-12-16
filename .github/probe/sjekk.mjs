import { lesLagkamper, lesKamprapport, spillerStat, lesSpillerprofil } from '../../whoop/src/index.js';
const FB = 'https://www.fotball.no', PID = '3825686';
const hent = async u => (await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } })).text();
const prof = lesSpillerprofil(await hent(`${FB}/fotballdata/person/profil/?fiksId=${PID}`));
console.log('PROFIL', prof.navn, JSON.stringify(prof.rader.filter(r => r.sesong >= 2026)));
const kamper = lesLagkamper(await hent(`${FB}/fotballdata/lag/kamper/?fiksId=206540`));
const g = {};
for (const k of kamper.filter(k => k.res && !/trening/i.test(k.turnering))) {
  const m = spillerStat(lesKamprapport(await hent(`${FB}/fotballdata/kamp/?fiksId=${k.id}`)), PID); if (!m || !m.spilt) continue;
  const t = /\bNM\b/.test(k.turnering) ? 'NM' : 'Serie'; g[t] = g[t] || { kamper: 0, min: 0, mal: 0, gule: 0 };
  g[t].kamper++; g[t].min += m.min; g[t].mal += m.mal; g[t].gule += m.gule;
}
console.log('APPEN', JSON.stringify(g));
await new Promise(r => setTimeout(r, 60000));
const w = await (await fetch(`https://mario-whoop.mario-anb07.workers.dev/spiller?id=${PID}`)).json();
console.log('WORKER', w.ok, JSON.stringify((w.rader || []).filter(r => r.sesong >= 2026)));
