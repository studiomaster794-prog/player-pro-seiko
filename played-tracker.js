// Conta trechos distintos realmente apresentados, sem contar saltos e repeticoes.
export class PlayedTracker {
  constructor(duration) {
    this.limit = Math.min(30, duration / 2);
    this.ranges = [];
    this.heardSeconds = 0;
    this.previous = null;
    this.marked = false;
    this.eligible = false;
  }

  sample({ now, position, audible, rate }) {
    const previous = this.previous;
    this.previous = { now, position, audible };
    if (this.marked || !this.eligible || !audible || !previous?.audible || !Number.isFinite(position)) return false;
    const elapsed = now - previous.now;
    const advance = position - previous.position;
    // Descarta pausas longas, saltos, scratch, VOLTA e o trecho repetido do roll.
    if (elapsed <= 0 || elapsed > 1 || advance <= 0 || advance > elapsed * Math.max(1.5, Math.abs(rate) + 0.4) + 0.08) return false;
    const start = previous.position, end = position;
    let fresh = end - start;
    for (const [a, b] of this.ranges) fresh -= Math.max(0, Math.min(end, b) - Math.max(start, a));
    // Conta tempo real; pequenas oscilações na posição do motor não podem atrasar a marca.
    this.heardSeconds += elapsed * Math.max(0, Math.min(1, fresh / advance));
    let a = start, b = end;
    const merged = [];
    for (const [x, y] of this.ranges) {
      if (y < a) merged.push([x, y]);
      else if (x > b) { merged.push([a, b]); a = x; b = y; }
      else { a = Math.min(a, x); b = Math.max(b, y); }
    }
    merged.push([a, b]);
    this.ranges = merged;
    if (this.limit > 0 && this.heardSeconds >= this.limit) { this.marked = true; return true; }
    return false;
  }
}
