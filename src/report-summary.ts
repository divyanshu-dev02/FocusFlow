import type { SavedSessionSummary } from "./account-api";

export function reportDay(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function summarizeReport(sessions: SavedSessionSummary[], days: number, now = new Date()) {
  const firstDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  firstDay.setDate(firstDay.getDate() - days + 1);
  const firstKey = reportDay(firstDay);
  const lastKey = reportDay(now);
  const included = sessions.flatMap((session) => {
    const date = new Date(session.createdAt);
    if (!Number.isFinite(date.getTime())) return [];
    const day = reportDay(date);
    return days && (day < firstKey || day > lastKey) ? [] : [{ day, timestamp: date.getTime(), session }];
  }).sort((a, b) => a.timestamp - b.timestamp);

  const totals = new Map<string, { day: string; seconds: number; sessions: number }>();
  let seconds = 0;
  let cameraSessions = 0;
  for (const { day, session } of included) {
    const group = totals.get(day) ?? { day, seconds: 0, sessions: 0 };
    group.seconds += session.durationSeconds;
    group.sessions += 1;
    totals.set(day, group);
    seconds += session.durationSeconds;
    if (session.signalQuality !== "idle") cameraSessions += 1;
  }
  return {
    included,
    days: [...totals.values()],
    seconds,
    cameraSessions,
    averageSeconds: included.length ? Math.round(seconds / included.length) : 0,
  };
}
