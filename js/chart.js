/*
 * Mario AI Trader – candlestick-chart (tegnes med <canvas>, ingen biblioteker)
 * Hovedchart: candles + MA50 + støtte/motstand + volum + signalnivåer.
 * RSI-chart: egen liten rute under.
 * Dra sideveis for å se eldre candles, trykk/hold for å se OHLC.
 */
(function (root) {
  'use strict';

  function Chart(main, rsiCanvas, onHover) {
    this.main = main; this.rsiC = rsiCanvas; this.onHover = onHover;
    this.count = 96; this.offset = 0; this.hover = null; this.data = null;
    const self = this;
    let dragX = null, startOff = 0, moved = false;
    const xToIdx = x => {
      const v = self.view; if (!v) return null;
      const i = Math.floor((x - v.left) / v.step);
      return i >= 0 && i < v.items.length ? i : null;
    };
    const pos = e => { const r = main.getBoundingClientRect(); const p = e.touches ? e.touches[0] : e; return p.clientX - r.left; };
    const down = e => { dragX = pos(e); startOff = self.offset; moved = false; };
    const move = e => {
      const x = pos(e);
      if (dragX !== null && Math.abs(x - dragX) > 6 && self.view) {
        moved = true;
        const max = Math.max(0, self.data.candles.length - self.count);
        self.offset = Math.max(0, Math.min(max, startOff + Math.round((x - dragX) / self.view.step)));
      }
      self.hover = xToIdx(x);
      self.draw();
      if (e.cancelable && moved) e.preventDefault();
    };
    const up = () => { dragX = null; };
    const leave = () => { dragX = null; self.hover = null; self.draw(); };
    main.addEventListener('mousedown', down); main.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up); main.addEventListener('mouseleave', leave);
    main.addEventListener('touchstart', e => { down(e); move(e); }, { passive: true });
    main.addEventListener('touchmove', move, { passive: false });
    main.addEventListener('touchend', () => { up(); setTimeout(leave, 2500); });
    this.ro = new ResizeObserver(() => self.draw());
    this.ro.observe(main);
  }

  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function setup(c) {
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h };
  }

  const pf = p => Math.round(p).toLocaleString('nb-NO');
  const p2 = n => n.toString().padStart(2, '0');
  const tf = (t, long) => { const d = new Date(t * 1000); const hm = p2(d.getHours()) + ':' + p2(d.getMinutes()); return long ? p2(d.getDate()) + '.' + p2(d.getMonth() + 1) + ' ' + hm : hm; };

  Chart.prototype.setData = function (d) { this.data = d; this.draw(); };
  Chart.prototype.zoom = function (n) { this.count = n; this.offset = 0; this.draw(); };

  Chart.prototype.draw = function () {
    if (!this.data || !this.main.clientWidth) return;
    const C = {
      up: css('--up'), down: css('--down'), grid: css('--grid'), text: css('--muted'),
      ma: css('--ma'), sup: css('--up'), res: css('--down'), acc: css('--accent'), ink: css('--ink'),
    };
    const { candles, ma, rsi, levels, plan } = this.data;
    const longT = (this.data.tf || 900) >= 3600; // vis dato på 1t og 4t
    const N = candles.length;
    const end = N - this.offset, start = Math.max(0, end - this.count);
    const items = candles.slice(start, end);
    const maV = ma.slice(start, end), rsiV = rsi.slice(start, end);

    // ---------- hovedchart ----------
    const { g, w, h } = setup(this.main);
    const axis = 62, left = 4, plotW = w - axis - left;
    const timeH = 18, volH = Math.round((h - timeH) * 0.2), priceH = h - timeH - volH - 6;
    const step = plotW / this.count;
    this.view = { left, step, items };

    let hi = -Infinity, lo = Infinity;
    items.forEach((k, i) => { hi = Math.max(hi, k.h, maV[i] || -Infinity); lo = Math.min(lo, k.l, maV[i] || Infinity); });
    if (plan) { hi = Math.max(hi, plan.tp, plan.stop); lo = Math.min(lo, plan.tp, plan.stop); }
    const pad = (hi - lo) * 0.06; hi += pad; lo -= pad;
    const y = p => 6 + (hi - p) / (hi - lo) * priceH;
    let vmax = 0; items.forEach(k => vmax = Math.max(vmax, k.v));

    g.font = '11px system-ui, -apple-system, sans-serif';
    g.textBaseline = 'middle';
    // rutenett + prisakse
    const ticks = 5;
    for (let i = 0; i <= ticks; i++) {
      const p = lo + (hi - lo) * i / ticks, yy = Math.round(y(p)) + 0.5;
      g.strokeStyle = C.grid; g.lineWidth = 1;
      g.beginPath(); g.moveTo(left, yy); g.lineTo(left + plotW, yy); g.stroke();
      g.fillStyle = C.text; g.fillText(pf(p), left + plotW + 6, yy);
    }
    // tidsakse
    g.textAlign = 'center';
    const every = Math.max(1, Math.ceil((longT ? 90 : 70) / step));
    items.forEach((k, i) => {
      if ((start + i) % every) return;
      const x = left + i * step + step / 2;
      const edge = longT ? 38 : 20;
      if (x < left + edge || x > left + plotW - edge) return;
      g.fillStyle = C.text; g.fillText(tf(k.t, longT), x, h - timeH / 2);
      g.strokeStyle = C.grid; g.beginPath(); g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, h - timeH); g.stroke();
    });
    g.textAlign = 'left';

    // støtte / motstand. Prisetikettene samles og tegnes til slutt uten overlapp.
    const tags = [], names = [];
    const hline = (p, color, label, dash) => {
      if (p < lo || p > hi) return;
      const yy = Math.round(y(p)) + 0.5;
      g.strokeStyle = color; g.globalAlpha = 0.85; g.setLineDash(dash || [6, 4]); g.lineWidth = 1;
      g.beginPath(); g.moveTo(left, yy); g.lineTo(left + plotW, yy); g.stroke(); g.setLineDash([]);
      g.globalAlpha = 1;
      tags.push({ y: yy, color, text: pf(p) });
      if (label && !names.some(n => Math.abs(n - yy) < 14)) { names.push(yy); g.fillStyle = color; g.fillText(label, left + 4, yy - 9); }
    };
    const drawTags = () => {
      tags.sort((a, b) => a.y - b.y);
      for (let i = 1; i < tags.length; i++) tags[i].y = Math.max(tags[i].y, tags[i - 1].y + 17);
      tags.forEach(t => {
        g.fillStyle = t.color; g.fillRect(left + plotW + 1, t.y - 8, axis - 2, 16);
        g.fillStyle = '#fff'; g.fillText(t.text, left + plotW + 6, t.y);
      });
    };
    (levels.supports || []).forEach(l => hline(l.price, C.sup, 'Støtte'));
    (levels.resistances || []).forEach(l => hline(l.price, C.res, 'Motstand'));
    if (plan) {
      hline(plan.entry, C.acc, 'Inngang', [2, 3]);
      hline(plan.stop, C.res, 'Stop-loss', [2, 3]);
      hline(plan.tp, C.sup, 'Take-profit', [2, 3]);
    }

    // volum
    const vTop = 6 + priceH + 6;
    items.forEach((k, i) => {
      const vh = vmax ? k.v / vmax * volH : 0;
      g.fillStyle = k.c >= k.o ? C.up : C.down; g.globalAlpha = 0.35;
      g.fillRect(left + i * step + step * 0.15, vTop + volH - vh, Math.max(1, step * 0.7), vh);
    });
    g.globalAlpha = 1;

    // candles
    items.forEach((k, i) => {
      const x = left + i * step, cx = Math.round(x + step / 2) + 0.5;
      const col = k.c >= k.o ? C.up : C.down;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(cx, y(k.h)); g.lineTo(cx, y(k.l)); g.stroke();
      const top = y(Math.max(k.o, k.c)), bh = Math.max(1, Math.abs(y(k.o) - y(k.c)));
      g.fillRect(x + step * 0.15, top, Math.max(1, step * 0.7), bh);
    });

    // MA50
    g.strokeStyle = C.ma; g.lineWidth = 1.6; g.beginPath();
    let started = false;
    maV.forEach((m, i) => {
      if (m == null) return;
      const x = left + i * step + step / 2;
      started ? g.lineTo(x, y(m)) : g.moveTo(x, y(m)); started = true;
    });
    g.stroke();

    // siste pris
    if (this.offset === 0 && items.length) {
      const k = items[items.length - 1];
      const col = k.c >= k.o ? C.up : C.down;
      hline(k.c, col, '', [1, 2]);
    }
    drawTags();

    // trådkors
    if (this.hover != null && items[this.hover]) {
      const k = items[this.hover], x = Math.round(left + this.hover * step + step / 2) + 0.5;
      g.strokeStyle = C.text; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h - timeH); g.stroke(); g.setLineDash([]);
      this.onHover && this.onHover(k, maV[this.hover], rsiV[this.hover]);
    } else this.onHover && this.onHover(null);

    // ---------- RSI ----------
    const R = setup(this.rsiC), rg = R.g;
    const ry = v => 4 + (100 - v) / 100 * (R.h - 8);
    rg.fillStyle = C.acc; rg.globalAlpha = 0.08;
    rg.fillRect(left, ry(70), plotW, ry(30) - ry(70)); rg.globalAlpha = 1;
    rg.font = '11px system-ui, -apple-system, sans-serif'; rg.textBaseline = 'middle';
    [30, 50, 70].forEach(v => {
      rg.strokeStyle = C.grid; rg.setLineDash(v === 50 ? [] : [4, 4]);
      rg.beginPath(); rg.moveTo(left, Math.round(ry(v)) + 0.5); rg.lineTo(left + plotW, Math.round(ry(v)) + 0.5); rg.stroke();
      rg.fillStyle = C.text; rg.fillText(v, left + plotW + 6, ry(v));
    });
    rg.setLineDash([]);
    rg.strokeStyle = C.acc; rg.lineWidth = 1.6; rg.beginPath(); started = false;
    rsiV.forEach((v, i) => {
      if (v == null) return;
      const x = left + i * step + step / 2;
      started ? rg.lineTo(x, ry(v)) : rg.moveTo(x, ry(v)); started = true;
    });
    rg.stroke();
    if (this.hover != null) {
      const x = Math.round(left + this.hover * step + step / 2) + 0.5;
      rg.strokeStyle = C.text; rg.setLineDash([3, 3]);
      rg.beginPath(); rg.moveTo(x, 0); rg.lineTo(x, R.h); rg.stroke(); rg.setLineDash([]);
    }
  };

  root.TradeChart = Chart;
})(window);
