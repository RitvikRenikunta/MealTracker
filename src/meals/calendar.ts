const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string' || !dayPattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isTimeKey(value: unknown): value is string {
  return typeof value === 'string' && timePattern.test(value);
}

export function localTimeKey(date = new Date()) {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

const dayLabel = new Intl.DateTimeFormat(undefined, {
  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const timeLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

export function formatDay(day: string) {
  return dayLabel.format(new Date(`${day}T00:00:00Z`));
}

export function formatTime(time: string) {
  return timeLabel.format(new Date(`2000-01-01T${time}:00Z`));
}

export function formatMonth(month: string) {
  return monthLabel.format(new Date(`${month}-01T00:00:00Z`));
}

export function shiftMonth(month: string, offset: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999 ? month : date.toISOString().slice(0, 7);
}

export function calendarWeeks(month: string) {
  const firstDay = new Date(`${month}-01T00:00:00Z`);
  const leading = firstDay.getUTCDay();
  firstDay.setUTCMonth(firstDay.getUTCMonth() + 1, 0);
  const days = firstDay.getUTCDate();

  return Array.from({ length: Math.ceil((days + leading) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = week * 7 + weekday - leading + 1;
      return day < 1 || day > days ? null : `${month}-${String(day).padStart(2, '0')}`;
    }),
  );
}
