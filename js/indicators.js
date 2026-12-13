/*
 * Mario AI Trader – indikatorer
 * --------------------------------
 * Rene beregninger uten nettverk eller grafikk. Hver funksjon tar inn
 * en liste med candles: { t, o, h, l, c, v }
 *   t = starttid (sekunder), o = open, h = high, l = low, c = close, v = volum
 * Filen fungerer både i nettleseren (window.Indicators) og i Node (tester).
 */
(function (root) {
  'use strict';

  // Glidende snitt (Simple Moving Average). Returnerer en liste like lang
  // som inndata, med null der det ikke finnes nok data ennå.
  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  // RSI med Wilders utjevning (samme metode som TradingView bruker).
  function rsi(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= period; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    let avgG = gain / period, avgL = loss / period;
    out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    for (let i = period + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      avgG = (avgG * (period - 1) + Math.max(d, 0)) / period;
      avgL = (avgL * (period - 1) + Math.max(-d, 0)) / period;
      out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    }
    return out;
  }

  // ATR (Average True Range): hvor mye prisen typisk beveger seg per candle.
  // Brukes til å plassere stop-loss et fornuftig stykke unna prisen.
  function atr(candles, period = 14) {
    const out = new Array(candles.length).fill(null);
    if (candles.length <= period) return out;
    const tr = candles.map((k, i) => i === 0 ? k.h - k.l :
      Math.max(k.h - k.l, Math.abs(k.h - candles[i - 1].c), Math.abs(k.l - candles[i - 1].c)));
    let a = 0;
    for (let i = 1; i <= period; i++) a += tr[i];
    a /= period;
    out[period] = a;
    for (let i = period + 1; i < candles.length; i++) {
      a = (a * (period - 1) + tr[i]) / period;
      out[i] = a;
    }
    return out;
  }

  // Pivot-punkter (swing-topper og swing-bunner). En topp er en candle der
  // high er høyere enn de `side` candlene på hver side.
  function pivots(candles, side = 3) {
    const highs = [], lows = [];
    for (let i = side; i < candles.length - side; i++) {
      let isHigh = true, isLow = true;
      for (let j = 1; j <= side; j++) {
        if (candles[i - j].h >= candles[i].h || candles[i + j].h > candles[i].h) isHigh = false;
        if (candles[i - j].l <= candles[i].l || candles[i + j].l < candles[i].l) isLow = false;
      }
      if (isHigh) highs.push({ i, price: candles[i].h });
      if (isLow) lows.push({ i, price: candles[i].l });
    }
    return { highs, lows };
  }

  // Prisstruktur: høyere topper + høyere bunner = opptrend (bullish),
  // lavere topper + lavere bunner = nedtrend (bearish), ellers sidelengs.
  function structure(piv) {
    const h = piv.highs.slice(-2), l = piv.lows.slice(-2);
    if (h.length < 2 || l.length < 2) return 'range';
    const hh = h[1].price > h[0].price, hl = l[1].price > l[0].price;
    const lh = h[1].price < h[0].price, ll = l[1].price < l[0].price;
    if (hh && hl) return 'bullish';
    if (lh && ll) return 'bearish';
    return 'range';
  }

  // Støtte og motstand: pivot-punkter som ligger nær hverandre slås sammen
  // til ett nivå. Jo flere berøringer, jo sterkere nivå.
  function levels(candles, price, atrValue, lookback = 250) {
    const start = Math.max(0, candles.length - lookback);
    const piv = pivots(candles.slice(start), 3);
    const pts = piv.highs.concat(piv.lows).map(p => p.price).sort((a, b) => a - b);
    const tol = Math.max(atrValue * 0.6, price * 0.0015);
    const clusters = [];
    for (const p of pts) {
      const last = clusters[clusters.length - 1];
      // Slå sammen bare hvis punktet ligger nær snittet av sonen (hindrer at
      // en lang kjede av punkter blir til én altfor bred sone).
      if (last && p - last.sum / last.n <= tol) {
        last.sum += p; last.n++; last.max = p;
      } else clusters.push({ sum: p, n: 1, max: p });
    }
    const lv = clusters.map(c => ({ price: c.sum / c.n, touches: c.n }));
    return {
      supports: lv.filter(x => x.price < price).sort((a, b) => b.price - a.price),
      resistances: lv.filter(x => x.price > price).sort((a, b) => a.price - b.price),
    };
  }

  // Volum på siste candle sammenlignet med snittet av de `period` forrige.
  function volume(candles, period = 20) {
    const n = candles.length;
    if (n < period + 1) return { last: n ? candles[n - 1].v : 0, avg: 0, ratio: 1 };
    let s = 0;
    for (let i = n - 1 - period; i < n - 1; i++) s += candles[i].v;
    const avg = s / period;
    return { last: candles[n - 1].v, avg, ratio: avg > 0 ? candles[n - 1].v / avg : 1 };
  }

  const api = { sma, rsi, atr, pivots, structure, levels, volume };
  root.Indicators = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
