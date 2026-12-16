import { lesLagkamper, lesKamprapport, spillerStat } from '../../whoop/src/index.js';
const FB = 'https://www.fotball.no';
const hent = async u => (await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } })).text();
const kamper = lesLagkamper(await hent(`${FB}/fotballdata/lag/kamper/?fiksId=206540`));
let PID = null; const annet = [];
const rapporter = [];
for (const k of kamper.filter(k => k.res)) {
  const html = await hent(`${FB}/fotballdata/kamp/?fiksId=${k.id}`), r = lesKamprapport(html);
  rapporter.push([k, r, html.replace(/\s+/g, ' ')]);
  for (const s of [r.hjemme, r.borte]) for (const x of s ? [...s.start, ...s.benk] : []) if (/^Mario\b/i.test(x.navn) && !PID) { PID = x.id; console.log('MARIO', x.id, x.navn); }
}
let tot = { mal: 0, kamper: 0, min: 0 };
for (const [k, r, h] of rapporter) {
  const m = spillerStat(r, PID);
  if (m && m.spilt) { tot.mal += m.mal; tot.kamper++; tot.min += m.min; }
  console.log(k.dato, k.id, (k.turnering || '').slice(0, 22), JSON.stringify(r.res), m && m.spilt ? `min=${m.min} mål=${m.mal} start=${m.start} inn=${m.inn} ut=${m.ut} gule=${m.gule} røde=${m.rode}` : m && m.itroppen ? 'benk' : '-');
  const a = h.indexOf('a_matchTimeline'), t = a < 0 ? '' : h.slice(a, h.indexOf('tabulatedContentWrapper', a));
  const biter = t.split(/<div id="\d+" class="timelineEventLine /).slice(1);
  biter.filter(b => b.includes('fiksId=' + PID)).forEach(b => console.log('   meg:', b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)));
  r.hendelser.forEach((e, i) => { if (e.type === 'annet' || e.type === 'selvmal' || /Red"/.test(biter[i] || '') && /SportsAndOutdoorsRed/.test(biter[i])) annet.push(k.id + ' ' + e.type + ' ' + (biter[i] || '').slice(0, 900)); });
}
console.log('TOTALT', JSON.stringify(tot));
console.log('--- annet/selvmål (de 4 første) ---'); annet.slice(0, 4).forEach(x => console.log(x));
console.log('annet antall', annet.length);
