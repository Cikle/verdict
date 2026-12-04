const W = 640;
const H = 350;
// Rows and margins fit the phone label size (28 viewBox units, ~16px at 390 px wide).
const PAD = { l: 8, r: 8, t: 132, b: 44 };
const BINS = 60;
const ROW = [28, 70, 112]; // label rows: pass line, median, your rule (lowest, so its line crosses no other label)

const pct = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(0)}%`;

/** SVG histogram of twin returns with your rule, the pass line (95th-percentile twin) and the median marked. `twins` need not be sorted.
 *  `liveTotal` = live build of that many twins: while some are missing, bars only (scaled so they grow toward their final height);
 *  once all are in, the marks drop in by CSS and the bars do not replay their grow animation. */
export function histogramSvg(twins: number[], real: number, liveTotal?: number): string {
  const s = [...twins].sort((a, b) => a - b);
  const n = s.length;
  const building = liveTotal !== undefined && n < liveTotal;
  const median = s[Math.floor(n / 2)] ?? 0; // same index as runVerdict
  const bar95 = s[Math.max(0, Math.ceil(n * 0.95) - 1)] ?? 0; // PASS needs a return strictly above this twin
  const lo = Math.min(real, s[0] ?? real);
  const hi = Math.max(real, s[n - 1] ?? real);
  const span = hi - lo || 1;
  const counts = new Array<number>(BINS).fill(0);
  for (const t of s) counts[Math.min(BINS - 1, Math.floor(((t - lo) / span) * BINS))]!++;
  // While building, the tallest bar's height tracks the share of twins done, so bars grow instead of jumping to full height.
  const max = Math.max(...counts, 1) * (building ? liveTotal! / Math.max(n, 1) : 1);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const base = PAD.t + ih;
  const x = (v: number) => PAD.l + ((v - lo) / span) * iw;
  const bw = iw / BINS;
  const bars = counts
    .map((c, i) => {
      const h = (c / max) * ih;
      return `<rect x="${(PAD.l + i * bw + 0.75).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(bw - 1.5).toFixed(1)}" height="${h.toFixed(1)}" fill="#4a4f58" style="animation-delay:${i * 2}ms"/>`;
    })
    .join("");

  const mark = (v: number, row: number, cls: string, label: string, stroke: string, extra: string) => {
    const mx = x(v);
    const w = label.length * 17; // ~0.6em per char at the 28-unit mono label size
    const end = mx + 7 + w > W - PAD.r; // label goes right of its own line unless it would run off the chart
    const tx = (mx + (end ? -7 : 7)).toFixed(1);
    return [
      `<line class="${cls}" x1="${mx.toFixed(1)}" x2="${mx.toFixed(1)}" y1="${ROW[row]! - 12}" y2="${base}" stroke="${stroke}" ${extra}/>`,
      `<text class="${cls}-label" x="${tx}" y="${ROW[row]}" text-anchor="${end ? "end" : "start"}" fill="${stroke}">${label}</text>`,
    ];
  };
  // All lines first, then all labels, so a label's background stroke masks lines crossing it.
  const marks = building ? [] : [
    mark(median, 1, "median", `median ${pct(median)}`, "#9095a0", 'stroke-width="1"'),
    mark(bar95, 0, "bar95", `pass line ${pct(bar95)}`, "#d7dae0", 'stroke-width="1" stroke-dasharray="4 4"'),
    mark(real, 2, "real", `your rule ${pct(real)}`, real > bar95 ? "#c6f23f" : "#ff8f87", 'stroke-width="2"'),
  ];

  const ticks = [lo, hi, ...(lo < 0 && hi > 0 && x(0) - PAD.l > 110 && W - PAD.r - x(0) > 110 ? [0] : [])];
  const tickText = ticks
    .map((v) => {
      const a = v === lo ? "start" : v === hi ? "end" : "middle";
      return `<line x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="${base}" y2="${base + 5}" stroke="#ffffff40"/><text x="${x(v).toFixed(1)}" y="${H - 6}" text-anchor="${a}" fill="#9095a0">${pct(v)}</text>`;
    })
    .join("");

  return (
    `<figure class="hist${liveTotal === undefined ? "" : " live"}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of ${n} twin returns` +
    (building ? `, still running">` : `: your rule ${pct(real)}, pass line ${pct(bar95)}, median ${pct(median)}">`) +
    (building ? "" : `<rect class="pass-zone" x="${x(bar95).toFixed(1)}" y="${ROW[0]! - 12}" width="${(W - PAD.r - x(bar95)).toFixed(1)}" height="${(base - ROW[0]! + 12).toFixed(1)}" fill="#c6f23f" fill-opacity="0.07"/>`) +
    `<g class="bars">${bars}</g>` +
    `<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${base}" y2="${base}" stroke="#ffffff33" stroke-width="1"/>` +
    tickText +
    marks.map((m) => m[0]).join("") +
    marks.map((m) => m[1]).join("") +
    `</svg><figcaption>Total return of ${n.toLocaleString("en-US")} random twins with the same number of trades and holding lengths. To pass, your rule has to land in the shaded zone right of the pass line, beating 95% of the twins.</figcaption></figure>`
  );
}
