/*
 * Mario AI Trader – markedsdata fra Kraken (KUN offentlige data)
 * --------------------------------
 * Ingen API-nøkler, ingen innlogging, ingen ordre. Bare lesing av priser.
 *  - REST:      https://api.kraken.com/0/public/OHLC  (historiske candles)
 *  - WebSocket: wss://ws.kraken.com/v2               (live pris og candles)
 * Hvis REST blokkeres, hentes historikken via WebSocket i stedet.
 */
(function (root) {
  'use strict';
  const REST = 'https://api.kraken.com/0/public';
  const WS = 'wss://ws.kraken.com/v2';
  let PAIR_REST = 'XBTEUR', PAIR_WS = 'BTC/EUR'; // byttes med setPair()
  const setPair = (rest, ws) => { PAIR_REST = rest; PAIR_WS = ws; };
  let INTERVAL = 15; // minutter per candle: 15, 60 eller 240
  const setTimeframe = m => { INTERVAL = m; };

  async function fetchJson(url, ms = 10000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.error && j.error.length) throw new Error(j.error.join(', '));
      return j.result;
    } finally { clearTimeout(timer); }
  }

  // Historiske candles via REST (opptil 720 stk, f.eks. 7,5 døgn på 15m).
  async function candlesRest() {
    const res = await fetchJson(`${REST}/OHLC?pair=${PAIR_REST}&interval=${INTERVAL}`);
    const key = Object.keys(res).find(k => k !== 'last');
    return res[key].map(r => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
  }

  // Candles for en annen mynt (brukes av «Test på 10 mynter»).
  async function candlesPair(pair, interval = INTERVAL) {
    const res = await fetchJson(`${REST}/OHLC?pair=${pair}&interval=${interval}`);
    const key = Object.keys(res).find(k => k !== 'last');
    return res[key].map(r => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
  }

  async function tickerRest() {
    const res = await fetchJson(`${REST}/Ticker?pair=${PAIR_REST}`);
    const d = res[Object.keys(res)[0]];
    const last = +d.c[0], open = +d.o;
    return { last, bid: +d.b[0], ask: +d.a[0], high: +d.h[1], low: +d.l[1], changePct: (last - open) / open * 100 };
  }

  // Pris og dagsendring for alle myntene i ÉN forespørsel (myntstripen øverst).
  async function tickers(coins) {
    const res = await fetchJson(`${REST}/Ticker?pair=${coins.map(c => c.pair).join(',')}`);
    const out = {};
    Object.keys(res).forEach(k => {
      const c = coins.find(x => x.pair === k || x.key === k); if (!c) return;
      const d = res[k], last = +d.c[0], open = +d.o;
      out[c.pair] = { last, high: +d.h[1], low: +d.l[1], changePct: (last - open) / open * 100 };
    });
    return out;
  }

  const fromWs = d => ({ t: Date.parse(d.interval_begin) / 1000, o: +d.open, h: +d.high, l: +d.low, c: +d.close, v: +d.volume });

  // Reserveløsning: hent historikk som "snapshot" over WebSocket.
  function candlesWs(ms = 12000) {
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(WS); } catch (e) { return reject(e); }
      const timer = setTimeout(() => { ws.close(); reject(new Error('Tidsavbrudd (WebSocket)')); }, ms);
      ws.onopen = () => ws.send(JSON.stringify({ method: 'subscribe', params: { channel: 'ohlc', symbol: [PAIR_WS], interval: INTERVAL, snapshot: true } }));
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.channel === 'ohlc' && m.type === 'snapshot') {
          clearTimeout(timer); ws.close();
          resolve(m.data.map(fromWs).sort((a, b) => a.t - b.t));
        }
      };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('WebSocket-feil')); };
    });
  }

  async function loadCandles() {
    try { return { candles: await candlesRest(), source: 'REST' }; }
    catch (e) {
      console.warn('REST feilet, prøver WebSocket:', e.message);
      return { candles: await candlesWs(), source: 'WebSocket' };
    }
  }

  // Live-strøm: kaller onTicker(pris-info) og onCandle(candle) fortløpende.
  // Kobler automatisk til igjen ved brudd.
  function live({ onTicker, onCandle, onStatus }) {
    let ws, stopped = false, wait = 1000;
    function connect() {
      onStatus && onStatus('connecting');
      ws = new WebSocket(WS);
      ws.onopen = () => {
        wait = 1000;
        onStatus && onStatus('live');
        ws.send(JSON.stringify({ method: 'subscribe', params: { channel: 'ticker', symbol: [PAIR_WS] } }));
        ws.send(JSON.stringify({ method: 'subscribe', params: { channel: 'ohlc', symbol: [PAIR_WS], interval: INTERVAL, snapshot: false } }));
      };
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.channel === 'ticker' && m.data && m.data[0]) {
          const d = m.data[0];
          onTicker && onTicker({ last: d.last, bid: d.bid, ask: d.ask, high: d.high, low: d.low, changePct: d.change_pct });
        } else if (m.channel === 'ohlc' && m.type === 'update' && m.data) {
          m.data.forEach(d => onCandle && onCandle(fromWs(d)));
        }
      };
      ws.onclose = () => {
        if (stopped) return;
        onStatus && onStatus('offline');
        setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30000);
      };
      ws.onerror = () => ws.close();
    }
    connect();
    return () => { stopped = true; ws && ws.close(); };
  }

  root.Kraken = { loadCandles, candlesPair, tickerRest, tickers, live, setTimeframe, setPair };
})(window);
