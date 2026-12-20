/**
 * What the station did, kept in memory for a report (camera restarts,
 * still pictures, realignments, corrections). With the pictures it lets
 * Claude see what went wrong on the phone.
 */
export type LogEntry = { t: number; type: string; data?: unknown };

const MAX = 500;
const entries: LogEntry[] = [];

export function log(type: string, data?: unknown) {
  entries.push({ t: Math.round(performance.now()), type, data });
  if (entries.length > MAX) entries.shift();
}

export function logEntries(): LogEntry[] {
  return entries.slice();
}
