import { lesLagkamper, lesKamprapport, spillerStat } from '../../whoop/src/index.js';
import zlib from 'node:zlib';
const FB = 'https://www.fotball.no', PID = '3789703';
const hent = async u => (await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } })).text();
const kamper = lesLagkamper(await hent(`${FB}/fotballdata/lag/kamper/?fiksId=206540`));
console.log('kamper', kamper.length);
const ukjent = new Map(); const raa = {};
for (const k of kamper.filter(k => k.res)) {
  const html = await hent(`${FB}/fotballdata/kamp/?fiksId=${k.id}`);
  const r = lesKamprapport(html), m = spillerStat(r, PID);
  const mH = r.hendelser.filter(e => e.type === 'mal' && e.side === 'H').length, mB = r.hendelser.filter(e => e.type === 'mal' && e.side === 'B').length;
  const sH = r.hendelser.filter(e => e.type === 'selvmal' && e.side === 'H').length, sB = r.hendelser.filter(e => e.type === 'selvmal' && e.side === 'B').length;
  const avvik = r.res && (mH + sH !== r.res[0] || mB + sB !== r.res[1]);
  console.log(k.dato, k.id, (k.turnering||'').slice(0,25), 'res', JSON.stringify(r.res), 'mål-hendelser', mH + sH, mB + sB, avvik ? 'AVVIK' : '', m && m.spilt ? `MEG min=${m.min} mål=${m.mal} start=${m.start}` : m && m.itroppen ? 'benk' : '-');
  r.hendelser.filter(e => e.type === 'annet').forEach(e => ukjent.set(e.tekst, (ukjent.get(e.tekst) || 0) + 1));
  if (avvik || (m && m.spilt)) {
    const h = html.replace(/\s+/g, ' '), a = h.indexOf('a_matchTimeline');
    raa[k.id] = a < 0 ? 'INGEN TIMELINE' : h.slice(a, h.indexOf('tabulatedContentWrapper', a));
  }
}
console.log('ukjente hendelser', JSON.stringify([...ukjent]));
// mine hendelser (bare der jeg er nevnt)
for (const [id, t] of Object.entries(raa)) {
  const biter = t.split(/<div id="\d+" class="timelineEventLine /).slice(1).filter(b => b.includes(PID)).map(b => b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  console.log('MEG', id, JSON.stringify(biter));
  const ikoner = [...new Set([...t.matchAll(/data-icon="([A-Za-z0-9]+)"/g)].map(m => m[1]))];
  console.log('IKONER', id, ikoner.join(','));
}
