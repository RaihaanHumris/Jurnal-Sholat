import type {
  FieldRole,
  FormConfig,
  FormFieldMapping,
  GoogleFormFieldType,
  PhotoQueueItem,
  PrayerName,
  PrayerWindow,
} from '../types/app.ts';
import {
  DEFAULT_PRAYER_WINDOWS,
  formatDateForOutput,
  formatTimeForOutput,
} from './prayerTime.ts';

export const DEFAULT_FORM_URL = '';

export const ENTRY_KEY_REGEX =
  /^entry\.\d+(_year|_month|_day|_hour|_minute|_sentinel)?$/;

export function normalizeGoogleFormUrl(rawUrl: string): {
  valid: boolean;
  viewformUrl?: string;
  responseUrl?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'URL Google Form tidak boleh kosong.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Format URL tidak valid.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'URL harus menggunakan HTTPS.' };
  }

  if (parsed.hostname !== 'docs.google.com') {
    return {
      valid: false,
      error: 'URL harus berasal dari domain docs.google.com/forms.',
    };
  }

  if (!parsed.pathname.startsWith('/forms/')) {
    return {
      valid: false,
      error: 'Path URL harus mengarah ke Google Forms (/forms/...).',
    };
  }

  const cleanPath = parsed.pathname
    .replace(/\/formResponse\/?$/, '/viewform')
    .replace(/\/edit\/?$/, '/viewform');

  const viewformPath = cleanPath.endsWith('/viewform')
    ? cleanPath
    : `${cleanPath.replace(/\/+$/, '')}/viewform`;

  const responsePath = viewformPath.replace(/\/viewform$/, '/formResponse');

  return {
    valid: true,
    viewformUrl: `https://docs.google.com${viewformPath}`,
    responseUrl: `https://docs.google.com${responsePath}`,
  };
}

function mapGoogleTypeCode(code: number): GoogleFormFieldType {
  switch (code) {
    case 0:
      return 'short_text';
    case 1:
      return 'paragraph';
    case 2:
      return 'radio';
    case 3:
      return 'dropdown';
    case 4:
      return 'checkbox';
    case 9:
      return 'date';
    case 10:
      return 'time';
    case 13:
      return 'file_upload';
    default:
      return 'unknown';
  }
}

const PRAYER_KEYWORDS: Record<PrayerName, string[]> = {
  Subuh: ['subuh', 'shubuh', 'fajr', 'fajar'],
  Dzuhur: ['dzuhur', 'zuhur', 'dhuhur', 'duhur', 'dhuhr', 'zhuhur', 'jumat'],
  Ashar: ['ashar', 'asar', 'asr', 'ashr'],
  Maghrib: ['maghrib', 'magrib', 'maghreb'],
  Isya: ['isya', 'isha', 'isyaa'],
};

export function matchPrayerOptionLabel(
  prayer: PrayerName,
  options: string[],
): string | null {
  const keywords = PRAYER_KEYWORDS[prayer];
  for (const opt of options) {
    const normalized = opt.toLowerCase().trim();
    if (keywords.some((kw) => normalized.includes(kw))) {
      return opt;
    }
  }
  return null;
}

function inferFieldRole(
  label: string,
  fieldType: GoogleFormFieldType,
  options: string[],
): FieldRole {
  if (fieldType === 'file_upload') return 'ignore';
  if (fieldType === 'date') return 'date';
  if (fieldType === 'time') return 'time';

  const lower = label.toLowerCase();
  const joinedOpts = options.join(' ').toLowerCase();

  // Check if options look like prayer times
  const prayerOptMatches = (Object.keys(PRAYER_KEYWORDS) as PrayerName[]).filter(
    (p) => PRAYER_KEYWORDS[p].some((kw) => joinedOpts.includes(kw)),
  );
  if (prayerOptMatches.length >= 2) {
    return 'prayer';
  }

  if (
    lower.includes('sholat') ||
    lower.includes('shalat') ||
    lower.includes('salat') ||
    lower.includes('waktu sholat') ||
    lower.includes('jenis sholat') ||
    lower.includes('ibadah')
  ) {
    return 'prayer';
  }

  if (
    (lower.includes('tanggal') || lower.includes('tgl') || lower.includes('date')) &&
    (lower.includes('jam') || lower.includes('waktu') || lower.includes('pukul') || lower.includes('time'))
  ) {
    return 'datetime';
  }

  if (lower.includes('tanggal') || lower.includes('tgl') || lower.includes('date') || lower.includes('hari')) {
    return 'date';
  }

  if (lower.includes('jam') || lower.includes('pukul') || lower.includes('waktu') || lower.includes('time')) {
    return 'time';
  }

  if (
    lower.includes('foto') ||
    lower.includes('photo') ||
    lower.includes('gambar') ||
    lower.includes('bukti') ||
    lower.includes('lampiran') ||
    lower.includes('link') ||
    lower.includes('tautan') ||
    lower.includes('drive') ||
    lower.includes('url') ||
    lower.includes('image')
  ) {
    return 'photo_url';
  }

  return 'static';
}

export interface ParsedGoogleFormResult {
  ok: boolean;
  formTitle: string;
  hasFileUpload: boolean;
  fields: FormFieldMapping[];
  syncedPrayerWindows: PrayerWindow[];
  error?: string;
}

export function parseGoogleFormHtml(
  html: string,
  existingWindows: PrayerWindow[] = DEFAULT_PRAYER_WINDOWS,
): ParsedGoogleFormResult {
  const match = /var\s+FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/.exec(
    html,
  );
  const fallbackMatch =
    match ?? /var\s+FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);/.exec(html);

  if (!fallbackMatch) {
    return {
      ok: false,
      formTitle: '',
      hasFileUpload: false,
      fields: [],
      syncedPrayerWindows: existingWindows,
      error:
        'Struktur FB_PUBLIC_LOAD_DATA_ tidak ditemukan. Pastikan kode sumber diambil dari halaman Google Form yang sudah terbuka (bukan halaman login).',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fallbackMatch[1]);
  } catch {
    return {
      ok: false,
      formTitle: '',
      hasFileUpload: false,
      fields: [],
      syncedPrayerWindows: existingWindows,
      error: 'Gagal membaca JSON struktur Google Form.',
    };
  }

  if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) {
    return {
      ok: false,
      formTitle: '',
      hasFileUpload: false,
      fields: [],
      syncedPrayerWindows: existingWindows,
      error: 'Format data Google Form tidak dikenali.',
    };
  }

  const formMeta = parsed[1] as unknown[];
  const formTitle =
    typeof formMeta[8] === 'string' && formMeta[8].trim()
      ? formMeta[8].trim()
      : 'Google Form Sholat';

  const rawItems = Array.isArray(formMeta[1]) ? (formMeta[1] as unknown[]) : [];
  const fields: FormFieldMapping[] = [];
  let hasFileUpload = false;
  let prayerOptionsFound: string[] = [];

  for (const item of rawItems) {
    if (!Array.isArray(item)) continue;
    const label = typeof item[1] === 'string' ? item[1].trim() : '';
    const typeCode = typeof item[3] === 'number' ? item[3] : -1;
    const fieldType = mapGoogleTypeCode(typeCode);

    if (fieldType === 'file_upload') {
      hasFileUpload = true;
    }

    const questionGroup = Array.isArray(item[4]) ? (item[4] as unknown[]) : [];
    for (const q of questionGroup) {
      if (!Array.isArray(q)) continue;
      const entryNumericId = q[0];
      if (typeof entryNumericId !== 'number') continue;

      const required = q[2] === 1;
      const rawOptions = Array.isArray(q[1]) ? (q[1] as unknown[]) : [];
      const options = rawOptions
        .map((opt) => (Array.isArray(opt) && typeof opt[0] === 'string' ? opt[0] : ''))
        .filter((opt) => opt.length > 0);

      const role = inferFieldRole(label, fieldType, options);
      if (role === 'prayer' && options.length > 0) {
        prayerOptionsFound = options;
      }

      fields.push({
        id: `field_${entryNumericId}`,
        entryId: `entry.${entryNumericId}`,
        label: label || `Pertanyaan ${entryNumericId}`,
        fieldType,
        role,
        required,
        options,
        dateFormat: fieldType === 'date' ? 'google_date' : 'DD/MM/YYYY',
        timeFormat: fieldType === 'time' ? 'google_time' : 'HH:MM',
        staticValue: '',
      });
    }
  }

  const syncedPrayerWindows = existingWindows.map((win) => {
    if (prayerOptionsFound.length === 0) return win;
    const exactMatch = matchPrayerOptionLabel(win.name, prayerOptionsFound);
    return exactMatch ? { ...win, formOptionLabel: exactMatch } : win;
  });

  return {
    ok: true,
    formTitle,
    hasFileUpload,
    fields,
    syncedPrayerWindows,
  };
}

export function parsePrefilledGoogleFormUrl(
  prefillUrl: string,
  existingWindows: PrayerWindow[] = DEFAULT_PRAYER_WINDOWS,
): {
  ok: boolean;
  viewformUrl?: string;
  fields: FormFieldMapping[];
  syncedPrayerWindows: PrayerWindow[];
  error?: string;
} {
  const normalized = normalizeGoogleFormUrl(prefillUrl);
  if (!normalized.valid || !normalized.viewformUrl) {
    return {
      ok: false,
      fields: [],
      syncedPrayerWindows: existingWindows,
      error: normalized.error ?? 'Link pre-fill tidak valid.',
    };
  }

  const parsed = new URL(prefillUrl.trim());
  const fields: FormFieldMapping[] = [];
  const seen = new Set<string>();
  const syncedWindows = [...existingWindows];

  for (const [rawKey, value] of parsed.searchParams.entries()) {
    const splitMatch = /^(entry\.\d+)(?:_(year|month|day|hour|minute))$/.exec(rawKey);
    const key = splitMatch ? splitMatch[1] : rawKey;
    const splitSuffix = splitMatch ? splitMatch[2] : null;

    if (!/^entry\.\d+$/.test(key) || seen.has(key)) continue;
    seen.add(key);

    const trimmedVal = value.trim();
    const lowerVal = trimmedVal.toLowerCase();

    let role: FieldRole = 'static';
    let fieldType: GoogleFormFieldType = 'short_text';
    let label = `Field ${key}`;
    let dateFormat: FormFieldMapping['dateFormat'] = 'YYYY-MM-DD';
    let timeFormat: FormFieldMapping['timeFormat'] = 'HH:MM';
    let staticValue = trimmedVal;

    // Detect split Google Date / Time params first
    if (splitSuffix === 'year' || splitSuffix === 'month' || splitSuffix === 'day') {
      role = 'date';
      fieldType = 'date';
      label = 'Tanggal';
      dateFormat = 'google_date';
      staticValue = '';
    } else if (splitSuffix === 'hour' || splitSuffix === 'minute') {
      role = 'time';
      fieldType = 'time';
      label = 'Jam / Waktu';
      timeFormat = 'google_time';
      staticValue = '';
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedVal)) {
      role = 'date';
      fieldType = 'date';
      label = 'Tanggal';
      dateFormat = 'google_date';
      staticValue = '';
    } else if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(trimmedVal)) {
      role = 'date';
      fieldType = 'short_text';
      label = 'Tanggal';
      dateFormat = trimmedVal.includes('/') ? 'DD/MM/YYYY' : 'DD-MM-YYYY';
      staticValue = '';
    } else if (/^\d{1,2}\s+[a-zA-Z]{3,10},?\s+\d{4}$/.test(trimmedVal)) {
      role = 'date';
      fieldType = 'short_text';
      label = 'Tanggal';
      dateFormat = 'DD MMMM YYYY';
      staticValue = '';
    } else if (
      /^\d{1,2}[:.]\d{2}(?::\d{2})?(\s*(am|pm|wib|wita|wit))?$/i.test(trimmedVal)
    ) {
      role = 'time';
      fieldType = trimmedVal.includes(':') && !/am|pm|wib|wita|wit/i.test(trimmedVal)
        ? 'time'
        : 'short_text';
      label = 'Jam / Waktu';
      timeFormat =
        fieldType === 'time'
          ? 'google_time'
          : trimmedVal.includes('.')
            ? 'HH.MM'
            : /wib/i.test(trimmedVal)
              ? 'HH:MM WIB'
              : 'HH:MM';
      staticValue = '';
    } else if (
      /^https?:\/\//i.test(trimmedVal) ||
      lowerVal.includes('drive.google.com')
    ) {
      role = 'photo_url';
      fieldType = 'short_text';
      label = 'Link Foto (Google Drive)';
      staticValue = '';
    } else {
      // Check if value matches a prayer name
      const matchedPrayer = (Object.keys(PRAYER_KEYWORDS) as PrayerName[]).find(
        (p) => PRAYER_KEYWORDS[p].some((kw) => lowerVal.includes(kw)),
      );
      if (matchedPrayer) {
        role = 'prayer';
        fieldType = 'radio';
        label = 'Waktu Sholat';
        staticValue = '';
        const idx = syncedWindows.findIndex((w) => w.name === matchedPrayer);
        if (idx >= 0) {
          syncedWindows[idx] = {
            ...syncedWindows[idx],
            formOptionLabel: trimmedVal,
          };
        }
      }
    }

    fields.push({
      id: `prefill_${key.replace('.', '_')}`,
      entryId: key,
      label,
      fieldType,
      role,
      required: role !== 'static',
      options: [],
      dateFormat,
      timeFormat,
      staticValue,
    });
  }

  if (fields.length === 0) {
    return {
      ok: false,
      fields: [],
      syncedPrayerWindows: existingWindows,
      error:
        'Tidak ditemukan parameter entry.XXXX di link tersebut. Pastikan link berasal dari menu "Dapatkan link yang sudah diisi sebelumnya" di Google Forms.',
    };
  }

  return {
    ok: true,
    viewformUrl: normalized.viewformUrl,
    fields,
    syncedPrayerWindows: syncedWindows,
  };
}

export function buildSubmissionPayload(
  config: FormConfig,
  item: Pick<
    PhotoQueueItem,
    'date' | 'time' | 'prayer' | 'customValues' | 'driveFileUrl'
  >,
): {
  postEntries: Record<string, string>;
  prefillUrl: string;
  previewSummary: Array<{ label: string; entryId: string; value: string }>;
} {
  const postEntries: Record<string, string> = {};
  const prefillParams = new URLSearchParams();
  prefillParams.set('usp', 'pp_url');
  const previewSummary: Array<{ label: string; entryId: string; value: string }> = [];

  const matchedPrayerWindow = config.prayerWindows.find(
    (w) => w.name === item.prayer,
  );
  const prayerLabel = matchedPrayerWindow?.formOptionLabel || item.prayer;

  for (const field of config.fields) {
    if (field.role === 'ignore') continue;
    const entryId = field.entryId.trim();
    if (!/^entry\.\d+$/.test(entryId)) continue;

    if (field.role === 'date') {
      const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.date);
      if (field.fieldType === 'date' || field.dateFormat === 'google_date') {
        if (dateMatch) {
          postEntries[`${entryId}_year`] = dateMatch[1];
          postEntries[`${entryId}_month`] = String(Number(dateMatch[2]));
          postEntries[`${entryId}_day`] = String(Number(dateMatch[3]));
          prefillParams.set(entryId, item.date);
          previewSummary.push({
            label: field.label,
            entryId,
            value: formatDateForOutput(item.date, 'DD MMMM YYYY'),
          });
        }
      } else {
        const formatted = formatDateForOutput(item.date, field.dateFormat ?? 'DD/MM/YYYY');
        postEntries[entryId] = formatted;
        prefillParams.set(entryId, formatted);
        previewSummary.push({ label: field.label, entryId, value: formatted });
      }
    } else if (field.role === 'time') {
      const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(item.time);
      if (field.fieldType === 'time' || field.timeFormat === 'google_time') {
        if (timeMatch) {
          postEntries[`${entryId}_hour`] = timeMatch[1].padStart(2, '0');
          postEntries[`${entryId}_minute`] = timeMatch[2];
          prefillParams.set(entryId, `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`);
          previewSummary.push({
            label: field.label,
            entryId,
            value: `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`,
          });
        }
      } else {
        const formatted = formatTimeForOutput(item.time, field.timeFormat ?? 'HH:MM');
        postEntries[entryId] = formatted;
        prefillParams.set(entryId, formatted);
        previewSummary.push({ label: field.label, entryId, value: formatted });
      }
    } else if (field.role === 'datetime') {
      const dateStr = formatDateForOutput(item.date, field.dateFormat ?? 'DD/MM/YYYY');
      const timeStr = formatTimeForOutput(item.time, field.timeFormat ?? 'HH:MM');
      const combined = `${dateStr} ${timeStr}`;
      postEntries[entryId] = combined;
      prefillParams.set(entryId, combined);
      previewSummary.push({ label: field.label, entryId, value: combined });
    } else if (field.role === 'prayer') {
      postEntries[entryId] = prayerLabel;
      prefillParams.set(entryId, prayerLabel);
      previewSummary.push({ label: field.label, entryId, value: prayerLabel });
    } else if (field.role === 'photo_url') {
      const photoLink = (item.driveFileUrl ?? '').trim();
      if (photoLink) {
        postEntries[entryId] = photoLink;
        prefillParams.set(entryId, photoLink);
        previewSummary.push({
          label: field.label,
          entryId,
          value: photoLink,
        });
      }
    } else if (field.role === 'static') {
      const val = (item.customValues[field.id] ?? field.staticValue ?? '').trim();
      if (val) {
        postEntries[entryId] = val;
        prefillParams.set(entryId, val);
        previewSummary.push({ label: field.label, entryId, value: val });
      }
    }
  }

  const normalized = normalizeGoogleFormUrl(config.formUrl);
  const prefillUrl =
    normalized.valid && normalized.viewformUrl
      ? `${normalized.viewformUrl}?${prefillParams.toString()}`
      : '';

  return { postEntries, prefillUrl, previewSummary };
}

export function createDefaultFormConfig(): FormConfig {
  return {
    formUrl: DEFAULT_FORM_URL,
    formTitle: 'Catatan Sholat',
    requiresLogin: false,
    hasFileUpload: false,
    autoSubmitOnUpload: true,
    fields: [],
    prayerWindows: DEFAULT_PRAYER_WINDOWS,
  };
}
