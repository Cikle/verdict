const W = 640;
const H = 220;
const PAD = { l: 8, r: 8, t: 22, b: 28 };
const BINS = 30;

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

/** Plain SVG histogram of twin returns with the real return marked. `twins` need not be sorted. */
export function histogramSvg(twins: number[], real: number): string {
  const lo = Math.min(real, ...twins);
  const hi = Math.max(real, ...twins);
  const span = hi - lo || 1;
  const counts = new Array<number>(BINS).fill(0);
  for (const t of twins) counts[Math.min(BINS - 1, Math.floor(((t - lo) / span) * BINS))]!++;
  const max = Math.max(...counts, 1);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (v: number) => PAD.l + ((v - lo) / span) * iw;
  const bw = iw / BINS;
  const bars = counts
    .map((c, i) => {
      const h = (c / max) * ih;
      return `<rect x="${(PAD.l + i * bw + 1).toFixed(1)}" y="${(PAD.t + ih - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="#9a9a9a"/>`;
    })
    .join("");
  const rx = x(real).toFixed(1);
  const anchor = x(real) > W * 0.7 ? "end" : "start";
  const tx = (x(real) + (anchor === "end" ? -6 : 6)).toFixed(1);
  return (
    `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Histogram of twin returns with the real rule marked">` +
    bars +
    `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${PAD.t + ih}" y2="${PAD.t + ih}" stroke="#111" stroke-width="1"/>` +
    `<line class="real" x1="${rx}" x2="${rx}" y1="${PAD.t - 6}" y2="${PAD.t + ih}" stroke="#0b5fff" stroke-width="2"/>` +
    `<text x="${tx}" y="${PAD.t - 8}" text-anchor="${anchor}" font-size="12" fill="#0b5fff">real ${pct(real)}</text>` +
    `<text x="${PAD.l}" y="${H - 8}" font-size="12" fill="#111">${pct(lo)}</text>` +
    `<text x="${W - PAD.r}" y="${H - 8}" text-anchor="end" font-size="12" fill="#111">${pct(hi)}</text>` +
    `<text x="${W / 2}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#555">total return of ${twins.length} twins</text>` +
    `</svg>`
  );
}
