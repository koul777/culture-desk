/** KOPIS writes "HOL(14:00)" for public holidays. The rest of the text is shown as published. */
export function scheduleText(schedule: string): string {
  return schedule.replace(/\bHOL\b/g, '공휴일');
}
