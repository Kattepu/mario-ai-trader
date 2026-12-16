const FB = 'https://www.fotball.no', PID = '3825686';
const hent = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } }); return [r.status, (await r.text()).replace(/\s+/g, ' ')]; };
const sider = [
  `${FB}/fotballdata/person/profil/?fiksId=${PID}`,
  `${FB}/fotballdata/person/statistikk/?fiksId=${PID}`,
  `${FB}/fotballdata/person/kamper/?fiksId=${PID}`,
  `${FB}/fotballdata/lag/statistikk/?fiksId=206540`,
  `${FB}/fotballdata/lag/spillere/?fiksId=206540`,
  `${FB}/fotballdata/kamp/?fiksId=8987626`,
];
for (const u of sider) {
  const [s, h] = await hent(u);
  const tekst = h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  console.log('=== ', s, u, 'lengde', h.length);
  for (const ord of ['assist', 'Assist', 'målgiv', 'Målgiv', 'Målpass', 'Statistikk', 'Toppscorer']) { const i = tekst.indexOf(ord); if (i >= 0) console.log('  ', ord, '→', tekst.slice(Math.max(0, i - 150), i + 250)); }
  const lenker = [...new Set([...h.matchAll(/href="(\/fotballdata\/[^"?]+)/g)].map(m => m[1]))];
  console.log('  lenker:', lenker.join(' '));
  if (u.includes('profil')) { const i = tekst.indexOf('Nilsskog'); console.log('  PROFIL:', tekst.slice(i, i + 1500)); }
}
