import type {
  DateOutputFormat,
  PrayerName,
  PrayerWindow,
  TimeOutputFormat,
} from '../types/app.ts';

export const PRAYER_ORDER: PrayerName[] = [
  'Subuh',
  'Dzuhur',
  'Ashar',
  'Maghrib',
  'Isya',
];

export const DEFAULT_PRAYER_WINDOWS: PrayerWindow[] = [
  { name: 'Subuh', start: '03:30', end: '06:00', formOptionLabel: 'Subuh' },
  { name: 'Dzuhur', start: '11:30', end: '14:44', formOptionLabel: 'Dzuhur' },
  { name: 'Ashar', start: '14:45', end: '17:44', formOptionLabel: 'Ashar' },
  { name: 'Maghrib', start: '17:45', end: '18:59', formOptionLabel: 'Maghrib' },
  { name: 'Isya', start: '19:00', end: '03:29', formOptionLabel: 'Isya' },
];

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function timeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function isTimeInRange(
  currentMin: number,
  startMin: number,
  endMin: number,
): boolean {
  if (startMin <= endMin) {
    return currentMin >= startMin && currentMin <= endMin;
  }
  // Wrap-around midnight (e.g., Isya 19:00 - 03:29)
  return currentMin >= startMin || currentMin <= endMin;
}

export function detectPrayerFromTime(
  timeHHMM: string,
  windows: PrayerWindow[] = DEFAULT_PRAYER_WINDOWS,
): { prayer: PrayerName; matchedExactWindow: boolean } {
  const mins = timeToMinutes(timeHHMM);
  if (mins === null) {
    return { prayer: 'Dzuhur', matchedExactWindow: false };
  }

  for (const w of windows) {
    const startMin = timeToMinutes(w.start);
    const endMin = timeToMinutes(w.end);
    if (startMin !== null && endMin !== null && isTimeInRange(mins, startMin, endMin)) {
      return { prayer: w.name, matchedExactWindow: true };
    }
  }

  // Fallback for morning gap between Subuh end (06:00) and Dzuhur start (11:30)
  if (mins < 9 * 60) {
    return { prayer: 'Subuh', matchedExactWindow: false };
  }
  if (mins < 14 * 60 + 45) {
    return { prayer: 'Dzuhur', matchedExactWindow: false };
  }
  if (mins < 17 * 60 + 45) {
    return { prayer: 'Ashar', matchedExactWindow: false };
  }
  if (mins < 19 * 60) {
    return { prayer: 'Maghrib', matchedExactWindow: false };
  }
  return { prayer: 'Isya', matchedExactWindow: false };
}

export function formatDateForOutput(
  isoDate: string,
  format: DateOutputFormat = 'YYYY-MM-DD',
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return isoDate;
  const [, yyyy, mm, dd] = match;
  const monthIdx = Number(mm) - 1;

  switch (format) {
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'DD-MM-YYYY':
      return `${dd}-${mm}-${yyyy}`;
    case 'DD MMMM YYYY': {
      const monthName = INDONESIAN_MONTHS[monthIdx] ?? mm;
      return `${Number(dd)} ${monthName} ${yyyy}`;
    }
    case 'google_date':
    case 'YYYY-MM-DD':
    default:
      return `${yyyy}-${mm}-${dd}`;
  }
}

export function formatTimeForOutput(
  timeHHMM: string,
  format: TimeOutputFormat = 'HH:MM',
): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeHHMM.trim());
  if (!match) return timeHHMM;
  const hh = match[1].padStart(2, '0');
  const mm = match[2];

  switch (format) {
    case 'HH.MM':
      return `${hh}.${mm}`;
    case 'HH:MM WIB':
      return `${hh}:${mm} WIB`;
    case 'google_time':
    case 'HH:MM':
    default:
      return `${hh}:${mm}`;
  }
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentHHMM(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}
