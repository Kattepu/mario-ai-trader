const r = await fetch('https://www.fotball.no/fotballdata/person/profil/?fiksId=3825686', { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } });
const h = (await r.text()).replace(/\s+/g, ' ');
const i = h.indexOf('Sesongstatistikk'); console.log('RAW1', h.slice(i - 300, i + 2600));
const k = h.indexOf('Karriere i tall'); console.log('RAW2', h.slice(k - 200, k + 1200));
