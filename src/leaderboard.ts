import type { RegistryEntry } from "./registry";
import type { VerdictLabel } from "./twins";

const DAY_MS = 86_400_000;

/** One registered rule's forward test as of now. ret and hold are null until a candle has closed after registration. */
export interface BoardRow {
  entry: RegistryEntry;
  trades: number;
  ret: number | null;
  hold: number | null;
  closed: boolean; // the window has ended
  verdict?: VerdictLabel; // closed only
  percentile?: number; // closed with enough trades only
}

export const daysLeft = (e: RegistryEntry, nowMs: number) => Math.max(0, Math.ceil((Date.parse(e.rule.window.end) - nowMs) / DAY_MS));

/** Closed verdicts first (highest percentile; no-verdict last), then open tests by trades, then return so far. */
export function rankBoard(rows: BoardRow[]): BoardRow[] {
  const closed = (r: BoardRow) => (r.closed ? 1 : 0);
  return [...rows].sort(
    (a, b) =>
      closed(b) - closed(a) ||
      (b.percentile ?? -1) - (a.percentile ?? -1) ||
      b.trades - a.trades ||
      (b.ret ?? -Infinity) - (a.ret ?? -Infinity) ||
      a.entry.name.localeCompare(b.entry.name),
  );
}
