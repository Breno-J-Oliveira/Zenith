/** Calendar timestamps describe civil clock fields, rather than UTC instants. */
export interface CapacityEvent {
  type: string;
  done?: boolean;
  start?: string;
  end?: string;
}

function civilDayStart(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return Number.NaN;
  const instant = Date.parse(date + 'T00:00:00.000Z');
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === date ? instant : Number.NaN;
}

function civilTimestamp(value: string | undefined): number {
  // Offset suffixes from the calendar describe its grid; keep the chosen civil fields.
  const match = typeof value === 'string'
    ? /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(value)
    : null;
  if (!match || match[0] !== value || !Number.isFinite(civilDayStart(match[1]))) return Number.NaN;
  return Date.parse(`${match[1]}T${match[2]}:${match[3] ?? '00'}.${(match[4] ?? '0').padEnd(3, '0')}Z`);
}

/** Union of pending routine/appointment intervals clipped to [date 00:00, next day 00:00). */
export function reservedMinutesForDay(date: string, items: CapacityEvent[]): number {
  const dayStart = civilDayStart(date);
  if (!Number.isFinite(dayStart)) return 0;
  const dayEnd = dayStart + 86_400_000;
  const intervals = items
    .filter(item => (item.type === 'routine' || item.type === 'appointment') && !item.done)
    .map(item => [Math.max(dayStart, civilTimestamp(item.start)), Math.min(dayEnd, civilTimestamp(item.end))])
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let previousEnd = dayStart;
  for (const [start, end] of intervals) {
    total += Math.max(0, end - Math.max(start, previousEnd));
    previousEnd = Math.max(previousEnd, end);
  }
  return Math.round(total / 60_000);
}
