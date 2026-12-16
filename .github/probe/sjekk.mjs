import { lesLagkamper, lesKamprapport, spillerStat } from '../../whoop/src/index.js';
const FB = 'https://www.fotball.no', PID = '3825686';
const hent = async u => (await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } })).text();
const kamper = lesLagkamper(await hent(`${FB}/fotballdata/lag/kamper/?fiksId=206540`));
let avvik = 0, tot = { mal: 0, kamper: 0, min: 0, gule: 0 };
for (const k of kamper.filter(k => k.res)) {
  const r = lesKamprapport(await hent(`${FB}/fotballdata/kamp/?fiksId=${k.id}`)), m = spillerStat(r, PID);
  const n = s => r.hendelser.filter(e => e.side === s && e.type === 'mal').length + r.hendelser.filter(e => e.side !== s && e.type === 'selvmal').length;
  const ok = !r.res || (n('H') === r.res[0] && n('B') === r.res[1]); if (!ok) avvik++;
  if (m && m.spilt) { tot.mal += m.mal; tot.kamper++; tot.min += m.min; tot.gule += m.gule; }
  console.log(k.dato, k.id, JSON.stringify(r.res), ok ? 'OK' : `AVVIK ${n('H')}-${n('B')}`, m && m.spilt ? `min=${m.min} mål=${m.mal}` : '-');
}
console.log('AVVIK', avvik, 'MARIO', JSON.stringify(tot));
