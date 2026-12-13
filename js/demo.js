/*
 * Mario AI Trader – demodata
 * Brukes når Kraken ikke kan nås (f.eks. uten nett) eller med ?demo i adressen.
 * Lager realistisk-ish BTC/EUR-candles med trender, rekyler og volumtopper.
 */
(function (root) {
  'use strict';
  let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  function generate(count = 500, start = 90000, tf = 900) {
    const now = Math.floor(Date.now() / 1000 / tf) * tf;
    const vol = Math.sqrt(tf / 900); // lengre candles = større bevegelser
    const out = [];
    let p = start, drift = 0;
    for (let i = 0; i < count; i++) {
      if (i % 60 === 0) drift = (rnd() - 0.48) * 0.0012;
      const o = p;
      const move = (drift * p + (rnd() - 0.5) * p * 0.004) * vol;
      const c = Math.max(1000, o + move);
      const h = Math.max(o, c) + rnd() * p * 0.0015 * vol;
      const l = Math.min(o, c) - rnd() * p * 0.0015 * vol;
      const spike = rnd() > 0.93 ? 2 + rnd() * 2 : 1;
      out.push({ t: now - (count - 1 - i) * tf, o, h, l, c, v: (3 + rnd() * 8) * spike });
      p = c;
    }
    return out;
  }

  // Simulerer live-pris: små bevegelser på siste candle hvert 2. sekund.
  function live({ candles, onTicker, onCandle, onStatus, tf = 900 }) {
    onStatus && onStatus('demo');
    const id = setInterval(() => {
      const last = { ...candles[candles.length - 1] };
      const now = Math.floor(Date.now() / 1000 / tf) * tf;
      if (now > last.t) {
        const c = { t: now, o: last.c, h: last.c, l: last.c, c: last.c, v: 0 };
        onCandle(c);
        return;
      }
      last.c = last.c * (1 + (rnd() - 0.5) * 0.0008);
      last.h = Math.max(last.h, last.c); last.l = Math.min(last.l, last.c);
      last.v += rnd() * 0.3;
      onCandle(last);
      onTicker({ last: last.c, changePct: (last.c - candles[Math.max(0, candles.length - 96)].o) / candles[Math.max(0, candles.length - 96)].o * 100 });
    }, 2000);
    return () => clearInterval(id);
  }

  root.Demo = { generate, live };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Demo;
})(typeof window !== 'undefined' ? window : globalThis);
