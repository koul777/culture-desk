/** KOPIS writes "HOL(14:00)" for public holidays. The rest of the text is shown as published. */
export function scheduleText(schedule: string): string {
  return schedule.replace(/\bHOL\b/g, '공휴일');
}

const WEEKDAYS = '일월화수목금토';
/** Weekdays (0 is Sunday) of "화요일 ~ 금요일(19:30), 토요일(15:00)". Null when the text says anything else, such as public holidays. */
function scheduledWeekdays(schedule: string): Set<number> | null {
  const days = new Set<number>();
  const rest = schedule.replace(/\([^)]*\)/g, '').replace(/([일월화수목금토])요일(?:\s*~\s*([일월화수목금토])요일)?/g, (_, first: string, last?: string) => {
    const end = WEEKDAYS.indexOf(last ?? first);
    for (let day = WEEKDAYS.indexOf(first); ; day = (day + 1) % 7) { days.add(day); if (day === end) return ''; }
  });
  return days.size && !/[^\s,]/.test(rest) ? days : null;
}
function hasWeekday(days: Set<number>, from: string, to: string): boolean {
  const first = Date.parse(from), last = Date.parse(to);
  for (let at = first, n = 0; at <= last && n < 7; at += 86_400_000, n++) if (days.has(new Date(at).getUTCDay())) return true;
  return false;
}
/**
 * A long run overlaps a Tuesday search even when it plays only at weekends. True when the published weekdays rule out
 * every day of the period. A run whose own dates never reach its weekdays contradicts itself, so nothing is concluded.
 */
export function offSchedule(p: { schedule: string; startDate: string; endDate: string }, from = '', to = ''): boolean {
  const start = from > p.startDate ? from : p.startDate, end = to && to < p.endDate ? to : p.endDate;
  if (!p.schedule || (Date.parse(end) - Date.parse(start)) / 86_400_000 >= 6) return false;
  const days = scheduledWeekdays(p.schedule);
  return !!days && !hasWeekday(days, start, end) && hasWeekday(days, p.startDate, p.endDate);
}
/** Written on cards, tables and spreadsheets, so that one search or filter finds every such row. */
export const OFF_SCHEDULE = '조회 기간에 공연 요일 없음';
