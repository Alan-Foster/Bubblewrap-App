import type { PeriodName } from '../../shared/api';

const daySeconds = 86_400;

/** How long each period's tallies are kept. Long enough to see the last one through. */
export const keepSeconds: Record<PeriodName, number | undefined> = {
  day: 3 * daySeconds,
  week: 15 * daySeconds,
  month: 63 * daySeconds,
  year: 400 * daySeconds,
  all: undefined,
};

/** The day in UTC, such as 2026-12-25. */
export function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** The ISO week, such as 2026-W52. Weeks start on Monday. */
export function weekOf(time: number): string {
  const date = new Date(time);
  const thursday = new Date(time);
  thursday.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const year = thursday.getUTCFullYear();
  const day = Math.floor(
    (thursday.getTime() - Date.UTC(year, 0, 1)) / (daySeconds * 1000)
  );
  return `${year}-W${String(Math.floor(day / 7) + 1).padStart(2, '0')}`;
}

export function periodKey(period: PeriodName, time: number): string {
  const day = dayOf(time);
  switch (period) {
    case 'day':
      return day;
    case 'week':
      return weekOf(time);
    case 'month':
      return day.slice(0, 7);
    case 'year':
      return day.slice(0, 4);
    case 'all':
      return 'all';
  }
}
