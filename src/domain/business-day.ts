import { CommerceError } from "./commerce";

// Find the first UTC millisecond on each side of a local date. Offsets may
// differ across the two midnights, and a timezone can skip midnight itself.
export function businessDay(timezone: string, date?: string, now = Date.now()) {
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const day = date ?? local.format(now);
  const midnight = Date.parse(day + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(midnight) ||
    new Date(midnight).toISOString().slice(0, 10) !== day
  )
    throw new CommerceError(
      422,
      "INVALID_DATE",
      "Supply a valid business date in YYYY-MM-DD format.",
    );
  const boundary = (after: boolean) => {
    let low = midnight - 2 * 86_400_000;
    let high = midnight + 2 * 86_400_000;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const value = local.format(mid);
      if (after ? value <= day : value < day) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return { date: day, timezone, start: boundary(false), end: boundary(true) };
}
