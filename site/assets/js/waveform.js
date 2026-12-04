/** Accurate envelope plot. The vertical axis is burst presence, not optical power. */
export class Waveform {
  constructor(canvas, tooltip, onRangeChange = () => {}) {
    this.canvas = canvas;
    this.tooltip = tooltip;
    this.onRangeChange = onRangeChange;
    this.raw = [];
    this.edges = [0];
    this.total = 0;
    this.zoom = 1;
    this.pan = 0;
    this.hover = -1;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener('pointermove', (event) => this.pointerMove(event));
    canvas.addEventListener('pointerleave', () => {
      this.hover = -1;
      tooltip.hidden = true;
      this.draw();
    });
  }

  setSignal(raw) {
    this.raw = raw ? [...raw] : [];
    this.edges = [0];
    for (const duration of this.raw) this.edges.push(this.edges.at(-1) + duration);
    this.total = this.edges.at(-1);
    this.hover = -1;
    this.pan = 0;
    this.tooltip.hidden = true;
    this.canvas.setAttribute('aria-label', this.total
      ? `Enveloppe infrarouge : ${this.raw.length} intervalles, ${(this.total / 1000).toFixed(3)} millisecondes. Les valeurs exactes sont disponibles avec le bouton Données brutes et en CSV.`
      : 'Aucun signal sélectionné.');
    this.draw();
  }

  setZoom(value) {
    this.zoom = Math.max(1, Math.min(10, Number(value) || 1));
    this.hover = -1;
    this.tooltip.hidden = true;
    this.draw();
  }

  setPan(value) {
    this.pan = Math.max(0, Math.min(1, Number(value) || 0));
    this.hover = -1;
    this.tooltip.hidden = true;
    this.draw();
  }

  getWindow() {
    const total = this.total || 100000;
    const span = total / this.zoom;
    const start = (total - span) * this.pan;
    return { start, end: start + span, span };
  }

  draw() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 3);
    const w = bounds.width;
    const h = bounds.height;
    this.canvas.width = Math.round(w * scale);
    this.canvas.height = Math.round(h * scale);
    const ctx = this.canvas.getContext('2d');
    ctx.scale(scale, scale);
    const left = 43;
    const right = w - 22;
    const high = 49;
    const low = h - 52;
    const { start, end, span } = this.getWindow();
    const x = (time) => left + ((time - start) / span) * (right - left);
    this.geometry = { left, right, high, low, start, end, span, width: w, height: h };
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#e9eee6';
    ctx.setLineDash([3, 4]);
    const tickCount = w < 450 ? 4 : 8;
    ctx.font = '12px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = '#8fa08a';
    ctx.textAlign = 'center';
    for (let tick = 0; tick <= tickCount; tick += 1) {
      const xx = left + ((right - left) * tick) / tickCount;
      ctx.beginPath(); ctx.moveTo(xx, 20); ctx.lineTo(xx, low + 9); ctx.stroke();
      const time = (start + (span * tick) / tickCount) / 1000;
      ctx.fillText(time.toLocaleString('fr-FR', { maximumFractionDigits: span < 10000 ? 2 : 1 }), xx, h - 21);
    }
    for (const yy of [high, (low + high) / 2, low]) {
      ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(right, yy); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = '#93a08c';
    ctx.textAlign = 'right';
    ctx.fillText('IR', left - 14, high + 4);
    ctx.fillText('0', left - 14, low + 4);
    ctx.textAlign = 'left';
    ctx.fillText('ms', right + 5, h - 21);
    if (this.raw.length) {
      ctx.save();
      ctx.beginPath();ctx.rect(left, high - 10, right - left, low - high + 20);ctx.clip();
      for (let i = 0; i < this.raw.length; i += 1) {
        if (this.edges[i + 1] < start || this.edges[i] > end) continue;
        const x1 = x(this.edges[i]);
        const x2 = x(this.edges[i + 1]);
        if (i % 2 === 0) {
          ctx.fillStyle = i === this.hover ? '#c2e4c1' : '#edf6e9';
          ctx.fillRect(x1, high, Math.max(.4, x2 - x1), low - high);
        } else if (i === this.hover) {
          ctx.fillStyle = '#f3f7ef';
          ctx.fillRect(x1, high, x2 - x1, low - high);
        }
      }
      ctx.beginPath();
      ctx.moveTo(x(0), low);
      for (let i = 0; i < this.raw.length; i += 1) {
        const yy = i % 2 === 0 ? high : low;
        ctx.lineTo(x(this.edges[i]), yy);
        ctx.lineTo(x(this.edges[i + 1]), yy);
      }
      ctx.lineTo(x(this.total), low);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#478e73';
      ctx.lineJoin = 'miter';
      ctx.stroke();
      ctx.restore();
    }
    this.onRangeChange({ start, end, total: this.total, zoom: this.zoom });
  }

  pointerMove(event) {
    if (!this.total || !this.geometry) return;
    const rect = this.canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const { left, right, start, span, high, low, width } = this.geometry;
    if (px < left || px > right || py < high - 20 || py > low + 15) {
      this.tooltip.hidden = true;
      if (this.hover !== -1) { this.hover = -1; this.draw(); }
      return;
    }
    const time = start + ((px - left) / (right - left)) * span;
    let lo = 0;
    let hi = this.raw.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.edges[mid + 1] <= time) lo = mid + 1;
      else hi = mid;
    }
    this.hover = lo;
    this.tooltip.textContent = `${lo % 2 === 0 ? 'Salve IR' : 'Silence'} · intervalle ${lo + 1}\n${this.raw[lo].toLocaleString('fr-FR')} µs · début ${(this.edges[lo] / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} ms`;
    this.tooltip.hidden = false;
    this.tooltip.style.left = `${Math.max(5, Math.min(px + 12, width - this.tooltip.offsetWidth - 7))}px`;
    this.tooltip.style.top = `${Math.max(0, py - this.tooltip.offsetHeight - 9)}px`;
    this.draw();
  }
}
