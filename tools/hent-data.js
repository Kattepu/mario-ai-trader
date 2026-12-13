// Henter testdata fra Kraken (offentlig): 720 candles per mynt og tidsramme.
// Kjør:  node tools/hent-data.js <mappe>
const fs = require('fs'), path = require('path');
const DIR = process.argv[2] || path.join(__dirname, 'data');
const PAIRS = ['XBTEUR', 'ETHEUR', 'SOLEUR', 'XRPEUR', 'ADAEUR', 'DOTEUR', 'LINKEUR', 'LTCEUR', 'XDGEUR', 'AVAXEUR'];
const TFS = [60, 240];
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  for (const p of PAIRS) for (const tf of TFS) {
    const j = await (await fetch(`https://api.kraken.com/0/public/OHLC?pair=${p}&interval=${tf}`)).json();
    if (j.error && j.error.length) { console.log(p, tf, j.error); continue; }
    const key = Object.keys(j.result).find(k => k !== 'last');
    const k = j.result[key].map(x => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[6] })).slice(0, -1);
    fs.writeFileSync(path.join(DIR, `${p}-${tf}.json`), JSON.stringify(k));
    console.log(p, tf, k.length, 'candles');
    await sleep(1200);
  }
})();
