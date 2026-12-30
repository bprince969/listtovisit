/**
 * IST is treated as a fixed UTC+5:30 offset — India has no DST, so no timezone
 * library is needed for this (see docs/decisions.md).
 */
export const IST_OFFSET_MINUTES = 5 * 60 + 30;

export interface HHMM {
  hour: number;
  minute: number;
}

export function parseHHMM(value: string): HHMM {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) throw new Error(`Invalid HH:MM time string: ${value}`);
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`Invalid HH:MM time string: ${value}`);
  }
  return { hour, minute };
}

export function toIstParts(date: Date): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const istMs = date.getTime() + IST_OFFSET_MINUTES * 60_000;
  const ist = new Date(istMs);
  return {
    y: ist.getUTCFullYear(),
    mo: ist.getUTCMonth(),
    d: ist.getUTCDate(),
    h: ist.getUTCHours(),
    mi: ist.getUTCMinutes(),
    s: ist.getUTCSeconds()
  };
}

export function istMinutesOfDay(date: Date): number {
  const { h, mi } = toIstParts(date);
  return h * 60 + mi;
}

/** Builds a UTC Date for a given IST wall-clock date+time. */
export function istDateTime(y: number, moZeroBased: number, d: number, h: number, mi: number): Date {
  const utcMs = Date.UTC(y, moZeroBased, d, h, mi) - IST_OFFSET_MINUTES * 60_000;
  return new Date(utcMs);
}

export function isWithinIstWindow(date: Date, windowStart: string, windowEnd: string): boolean {
  const start = parseHHMM(windowStart);
  const end = parseHHMM(windowEnd);
  const minuteOfDay = istMinutesOfDay(date);
  const startMin = start.hour * 60 + start.minute;
  const endMin = end.hour * 60 + end.minute;
  return minuteOfDay >= startMin && minuteOfDay < endMin;
}

/**
 * Given `now` and a daily IST window (e.g. 09:00-21:00), returns the next UTC
 * instant at or after `now` that falls inside the window. If `now` is already
 * inside the window, returns `now` unchanged.
 */
export function nextWindowOpen(now: Date, windowStart: string, windowEnd: string): Date {
  const start = parseHHMM(windowStart);
  const end = parseHHMM(windowEnd);
  const { y, mo, d } = toIstParts(now);

  const todayStart = istDateTime(y, mo, d, start.hour, start.minute);
  const todayEnd = istDateTime(y, mo, d, end.hour, end.minute);

  if (now.getTime() < todayStart.getTime()) return todayStart;
  if (now.getTime() < todayEnd.getTime()) return now;

  // Past today's window: roll to tomorrow's start (in IST wall-clock terms).
  const tomorrow = istDateTime(y, mo, d, start.hour, start.minute);
  return new Date(tomorrow.getTime() + 24 * 60 * 60 * 1000);
}

/** "09:00" -> "9 AM", "19:00" -> "7 PM", "13:30" -> "1:30 PM". */
export function formatHHMMSpoken(value: string): string {
  const { hour, minute } = parseHHMM(value);
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour < 12 ? "AM" : "PM";
  return minute === 0 ? `${hour12} ${ampm}` : `${hour12}:${String(minute).padStart(2, "0")} ${ampm}`;
}

export function formatSpokenTimeRange(start: string, end: string): string {
  return `${formatHHMMSpoken(start)} to ${formatHHMMSpoken(end)}`;
}

export function formatIstSpoken(date: Date): string {
  const { y, mo, d, h, mi } = toIstParts(date);
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ];
  // Weekday via UTC-shifted date already anchored to IST midnight boundaries.
  const utcForWeekday = new Date(Date.UTC(y, mo, d));
  const weekday = days[utcForWeekday.getUTCDay()];
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  const ampm = h < 12 ? "AM" : "PM";
  const minutePart = mi === 0 ? "00" : String(mi).padStart(2, "0");
  return `${weekday}, ${d} ${months[mo]}, ${hour12}:${minutePart} ${ampm}`;
}
