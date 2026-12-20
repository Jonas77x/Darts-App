/**
 * What the station did, kept in memory for a report (camera restarts,
 * still pictures, realignments, corrections). With the pictures it lets
 * Claude see what went wrong on the phone.
 */
export type LogEntry = { seq: number; t: number; type: string; data?: unknown };

const MAX = 500;
const entries: LogEntry[] = [];
let seq = 0;

export function log(type: string, data?: unknown) {
  entries.push({ seq: ++seq, t: Math.round(performance.now()), type, data });
  if (entries.length > MAX) entries.shift();
}

export function logEntries(): LogEntry[] {
  return entries.slice();
}

/** Entries after the given sequence number (for sending them on). */
export function logSince(after: number): LogEntry[] {
  return entries.filter((e) => e.seq > after);
}
