import exifr from 'exifr';
import type { TimestampSource } from '../types/app.ts';

export interface PhotoAnalysisResult {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  rawTimestampText: string;
  source: TimestampSource;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
  error?: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  peb: 2,
  februari: 2,
  pebruari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  aug: 8,
  agustus: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oct: 10,
  oktober: 10,
  october: 10,
  nov: 11,
  nop: 11,
  november: 11,
  nopember: 11,
  des: 12,
  dec: 12,
  desember: 12,
  december: 12,
};

function formatDateParts(dt: Date): { date: string; time: string } {
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return {
    date: `${yyyy}-${mm}-${dd}`,
    time: `${hh}:${min}`,
  };
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeYear(yr: number): number {
  return yr > 0 && yr < 100 ? yr + 2000 : yr;
}

function parseWeekdayIdx(raw: string): number | null {
  const s = raw.toLowerCase();
  if (/\b(minggu|ahad|min|sunday|sun)\b/.test(s)) return 0;
  if (/\b(senin|sen|monday|mon)\b/.test(s)) return 1;
  if (/\b(selasa|sel|tuesday|tue|tues)\b/.test(s)) return 2;
  if (/\b(rabu|rab|wednesday|wed)\b/.test(s)) return 3;
  if (/\b(kamis|kam|thursday|thu|thur|thurs)\b/.test(s)) return 4;
  if (/\b(jumat|jum'at|jum’at|jum|friday|fri)\b/.test(s)) return 5;
  if (/\b(sabtu|sab|saturday|sat)\b/.test(s)) return 6;
  return null;
}

export function extractDateTimeFromOcrText(rawText: string): {
  date: string;
  time: string;
  matchedSnippet: string;
} {
  if (!rawText || !rawText.trim()) {
    return { date: '', time: '', matchedSnippet: '' };
  }

  const normalized = rawText.replace(/\r/g, '\n');
  const weekdayIdx = parseWeekdayIdx(normalized);

  let year = 0;
  let month = 0;
  let day = 0;
  let ambiguousDm = false;
  let dateSnippet = '';

  // 1. Named month: "25 Nov, 2026" / "3 Des 2026" / "03 Desember 2026"
  const dmyNamed =
    /\b(\d{1,2})[\s./-]+([a-zA-Z]{3,10})\.?[\s,./-]+(\d{2,4})\b/.exec(
      normalized,
    );
  if (dmyNamed) {
    const d = Number(dmyNamed[1]);
    const m = MONTH_MAP[dmyNamed[2].toLowerCase()];
    const y = normalizeYear(Number(dmyNamed[3]));
    if (m && isValidYmd(y, m, d)) {
      year = y;
      month = m;
      day = d;
      dateSnippet = dmyNamed[0];
    }
  }

  // 2. Named month: "Nov 25, 2026"
  if (!year) {
    const mdyNamed =
      /\b([a-zA-Z]{3,10})\.?\s+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{2,4})\b/.exec(
        normalized,
      );
    if (mdyNamed) {
      const m = MONTH_MAP[mdyNamed[1].toLowerCase()];
      const d = Number(mdyNamed[2]);
      const y = normalizeYear(Number(mdyNamed[3]));
      if (m && isValidYmd(y, m, d)) {
        year = y;
        month = m;
        day = d;
        dateSnippet = mdyNamed[0];
      }
    }
  }

  // 3. Year-first numeric: "2026-11-29" / "2026/11/29"
  if (!year) {
    const ymdNumeric = /\b(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\b/.exec(
      normalized,
    );
    if (ymdNumeric) {
      const y = Number(ymdNumeric[1]);
      const m = Number(ymdNumeric[2]);
      const d = Number(ymdNumeric[3]);
      if (isValidYmd(y, m, d)) {
        year = y;
        month = m;
        day = d;
        dateSnippet = ymdNumeric[0];
      }
    }
  }

  // 4. Day/Month/Year numeric: "29/11/2026" / "03-12-2026" / "03.12.2026"
  if (!year) {
    const dmyNumeric = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/.exec(
      normalized,
    );
    if (dmyNumeric) {
      const first = Number(dmyNumeric[1]);
      const second = Number(dmyNumeric[2]);
      const y = normalizeYear(Number(dmyNumeric[3]));
      if (isValidYmd(y, second, first)) {
        year = y;
        month = second;
        day = first;
        ambiguousDm = first <= 12 && second <= 12 && first !== second;
        dateSnippet = dmyNumeric[0];
      } else if (isValidYmd(y, first, second)) {
        year = y;
        month = first;
        day = second;
        dateSnippet = dmyNumeric[0];
      }
    }
  }

  // Cross-check DD/MM vs MM/DD using printed weekday if ambiguous
  if (
    ambiguousDm &&
    weekdayIdx !== null &&
    isValidYmd(year, month, day) &&
    day <= 12 &&
    month <= 12 &&
    day !== month
  ) {
    const currentWd = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const swappedWd = isValidYmd(year, day, month)
      ? new Date(Date.UTC(year, day - 1, month)).getUTCDay()
      : -1;
    if (currentWd !== weekdayIdx && swappedWd === weekdayIdx) {
      const prevM = month;
      month = day;
      day = prevM;
    }
  }

  const date = isValidYmd(year, month, day)
    ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    : '';

  // Time extraction: strip GMT/UTC offsets, GPS coordinates, and date strings first
  const sanitizedForTime = normalized
    .replace(/\b(?:gmt|utc)\s*[+-]\s*\d{1,2}(?:[:.]\d{2})?\b/gi, ' ')
    .replace(/-?\d{1,3}\.\d{3,}/g, ' ')
    .replace(/\b20\d{2}[./-]\d{1,2}[./-]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ');

  const colonMatch =
    /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\b/i.exec(sanitizedForTime);
  const timeMatch =
    colonMatch ??
    /\b(\d{1,2})\.(\d{2})(?:\.\d{2})?(?!\.\d{4})\s*(am|pm|wib|wita|wit)?\b/i.exec(
      sanitizedForTime,
    );

  let time = '';
  let timeSnippet = '';
  if (timeMatch) {
    let hh = Number(timeMatch[1]);
    const mm = Number(timeMatch[2]);
    const meridiem = timeMatch[3]?.toLowerCase();
    if (mm >= 0 && mm <= 59) {
      if (meridiem === 'pm' && hh >= 1 && hh <= 11) hh += 12;
      else if (meridiem === 'am' && hh === 12) hh = 0;
      if (hh >= 0 && hh <= 23) {
        time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        timeSnippet = timeMatch[0].trim();
      }
    }
  }

  const matchedSnippet = [dateSnippet, timeSnippet].filter(Boolean).join(' ');
  return { date, time, matchedSnippet };
}

// Parse common Android/WhatsApp/Camera/Screenshot filename timestamps as a last-resort fallback
function parseFilenameDateTime(
  fileName: string,
): { date: string; time: string } | null {
  if (!fileName) return null;

  const fullCompact =
    /(?:^|[^0-9])(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[_-]([01]\d|2[0-3])([0-5]\d)(?:[0-5]\d)?(?:[^0-9]|$)/.exec(
      fileName,
    );
  if (fullCompact) {
    const y = Number(fullCompact[1]);
    const m = Number(fullCompact[2]);
    const d = Number(fullCompact[3]);
    if (isValidYmd(y, m, d)) {
      return {
        date: `${fullCompact[1]}-${fullCompact[2]}-${fullCompact[3]}`,
        time: `${fullCompact[4]}:${fullCompact[5]}`,
      };
    }
  }

  const dashed =
    /(20\d{2})[-_](0[1-9]|1[0-2])[-_](0[1-9]|[12]\d|3[01])[-_\sT]([01]\d|2[0-3])[-.:_]([0-5]\d)/.exec(
      fileName,
    );
  if (dashed) {
    const y = Number(dashed[1]);
    const m = Number(dashed[2]);
    const d = Number(dashed[3]);
    if (isValidYmd(y, m, d)) {
      return {
        date: `${dashed[1]}-${dashed[2]}-${dashed[3]}`,
        time: `${dashed[4]}:${dashed[5]}`,
      };
    }
  }

  const waDate =
    /(?:^|[^0-9])(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:[^0-9]|$)/.exec(
      fileName,
    );
  if (waDate) {
    const y = Number(waDate[1]);
    const m = Number(waDate[2]);
    const d = Number(waDate[3]);
    if (isValidYmd(y, m, d)) {
      return {
        date: `${waDate[1]}-${waDate[2]}-${waDate[3]}`,
        time: '',
      };
    }
  }

  return null;
}

async function readExifDateTime(
  file: File,
): Promise<{ date: string; time: string } | null> {
  try {
    const parsed = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
    const rawDate = parsed?.DateTimeOriginal ?? parsed?.CreateDate;
    if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
      return formatDateParts(rawDate);
    }
    return null;
  } catch {
    return null;
  }
}

interface PreparedPhotoPayload {
  base64: string;
  mimeType: string;
  bottomCropBase64?: string;
  topCropBase64?: string;
  bottomCropDataUrl?: string;
  topCropDataUrl?: string;
  fullDataUrl?: string;
}

function renderCropToJpegDataUrl(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxDim: number,
  quality: number,
): string | undefined {
  if (sw < 60 || sh < 40) return undefined;
  let tw = sw;
  let th = sh;
  if (tw > maxDim || th > maxDim) {
    const ratio = Math.min(maxDim / tw, maxDim / th);
    tw = Math.max(1, Math.round(tw * ratio));
    th = Math.max(1, Math.round(th * ratio));
  }
  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return dataUrl.length > 100 ? dataUrl : undefined;
}

// Create a high-contrast inverted grayscale canvas for white-on-dark camera watermarks (GPS Map Camera)
async function buildHighContrastOcrInput(
  sourceDataUrl: string,
): Promise<string> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('load failed'));
      el.src = sourceDataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return sourceDataUrl;
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    // Invert bright white watermark text onto clean light background for Tesseract
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const v = lum > 170 ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return sourceDataUrl;
  }
}

async function runClientSideOcrFallback(
  payload: PreparedPhotoPayload,
): Promise<{ date: string; time: string; rawTimestampText: string } | null> {
  try {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try {
      const candidates: string[] = [];
      if (payload.bottomCropDataUrl) {
        candidates.push(await buildHighContrastOcrInput(payload.bottomCropDataUrl));
        candidates.push(payload.bottomCropDataUrl);
      }
      if (payload.topCropDataUrl) {
        candidates.push(await buildHighContrastOcrInput(payload.topCropDataUrl));
      }
      if (candidates.length === 0 && payload.fullDataUrl) {
        candidates.push(payload.fullDataUrl);
      }

      let bestDate = '';
      let bestTime = '';
      let bestSnippet = '';

      for (const src of candidates) {
        const {
          data: { text },
        } = await worker.recognize(src);
        const parsed = extractDateTimeFromOcrText(text);
        if (parsed.date && !bestDate) bestDate = parsed.date;
        if (parsed.time && !bestTime) bestTime = parsed.time;
        if (parsed.matchedSnippet && parsed.matchedSnippet.length > bestSnippet.length) {
          bestSnippet = parsed.matchedSnippet;
        }
        if (bestDate && bestTime) break;
      }

      if (bestDate || bestTime) {
        return {
          date: bestDate,
          time: bestTime,
          rawTimestampText: bestSnippet || `${bestDate} ${bestTime}`.trim(),
        };
      }
      return null;
    } finally {
      await worker.terminate();
    }
  } catch {
    return null;
  }
}

async function prepareImagePayload(
  file: File,
  includeEdgeCrops: boolean,
): Promise<PreparedPhotoPayload> {
  try {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = objectUrl;
    });
    URL.revokeObjectURL(objectUrl);

    const natW = img.naturalWidth;
    const natH = img.naturalHeight;

    const fullDataUrl = renderCropToJpegDataUrl(
      img,
      0,
      0,
      natW,
      natH,
      1600,
      0.9,
    );

    if (fullDataUrl) {
      let bottomCropDataUrl: string | undefined;
      let topCropDataUrl: string | undefined;

      if (includeEdgeCrops && natW >= 320 && natH >= 320) {
        const bottomH = Math.round(natH * 0.35);
        bottomCropDataUrl = renderCropToJpegDataUrl(
          img,
          0,
          natH - bottomH,
          natW,
          bottomH,
          1800,
          0.92,
        );
        const topH = Math.round(natH * 0.25);
        topCropDataUrl = renderCropToJpegDataUrl(
          img,
          0,
          0,
          natW,
          topH,
          1800,
          0.92,
        );
      }

      return {
        base64: fullDataUrl.split(',')[1] ?? '',
        mimeType: 'image/jpeg',
        bottomCropBase64: bottomCropDataUrl?.split(',')[1],
        topCropBase64: topCropDataUrl?.split(',')[1],
        bottomCropDataUrl,
        topCropDataUrl,
        fullDataUrl,
      };
    }
  } catch {
    // Fallback to raw FileReader below
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const inferredMime =
    file.type && file.type.startsWith('image/')
      ? file.type
      : /\.png$/i.test(file.name)
        ? 'image/png'
        : /\.webp$/i.test(file.name)
          ? 'image/webp'
          : /\.heic$/i.test(file.name)
            ? 'image/heic'
            : 'image/jpeg';

  return {
    base64,
    mimeType: inferredMime,
    fullDataUrl: dataUrl,
  };
}

export async function analyzePrayerPhoto(
  file: File,
): Promise<PhotoAnalysisResult> {
  const [exifInfo, imagePayload] = await Promise.all([
    readExifDateTime(file),
    prepareImagePayload(file, true),
  ]);
  const filenameInfo = parseFilenameDateTime(file.name);

  interface ServerAnalyzeResponse {
    ok?: boolean;
    foundTimestamp?: boolean;
    date?: string;
    time?: string;
    rawTimestampText?: string;
    confidence?: 'high' | 'medium' | 'low';
    notes?: string;
    error?: string;
  }

  let serverData: ServerAnalyzeResponse | null = null;
  let serverUnavailableReason = '';

  // Engine 1: Try server Gemini Vision endpoint when online & backend is available
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const response = await fetch('/api/analyze-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imagePayload.base64,
          bottomCropBase64: imagePayload.bottomCropBase64,
          topCropBase64: imagePayload.topCropBase64,
          mimeType: imagePayload.mimeType,
        }),
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const parsed = (await response.json()) as ServerAnalyzeResponse;
        if (response.ok) {
          serverData = parsed;
        } else {
          serverUnavailableReason = parsed.error || `HTTP ${response.status}`;
        }
      } else {
        serverUnavailableReason = `HTTP ${response.status}`;
      }
    } catch {
      serverUnavailableReason = 'offline';
    }
  } else {
    serverUnavailableReason = 'offline';
  }

  // Priority 1: Visual timestamp read by server Gemini Vision
  if (serverData?.foundTimestamp && (serverData.date || serverData.time)) {
    const resolvedDate =
      serverData.date || exifInfo?.date || filenameInfo?.date || '';
    const resolvedTime =
      serverData.time || exifInfo?.time || filenameInfo?.time || '';
    const fallbackNoteParts: string[] = [];
    if (!serverData.date && exifInfo?.date) {
      fallbackNoteParts.push('Tanggal diambil dari EXIF asli kamera.');
    } else if (!serverData.date && filenameInfo?.date) {
      fallbackNoteParts.push('Tanggal diambil dari nama file foto.');
    }
    if (!serverData.time && exifInfo?.time) {
      fallbackNoteParts.push('Jam diambil dari EXIF asli kamera.');
    } else if (!serverData.time && filenameInfo?.time) {
      fallbackNoteParts.push('Jam diambil dari nama file foto.');
    }

    return {
      date: resolvedDate,
      time: resolvedTime,
      rawTimestampText: serverData.rawTimestampText || '',
      source: 'photo_watermark',
      confidence: serverData.confidence || 'high',
      notes: [
        serverData.notes || 'Tanggal dan jam dibaca dari foto.',
        ...fallbackNoteParts,
      ]
        .filter(Boolean)
        .join(' '),
    };
  }

  // Engine 2: Automatic on-device OCR fallback (works offline, in PWA, and on static hosts without /api)
  const localOcr = await runClientSideOcrFallback(imagePayload);
  if (localOcr && (localOcr.date || localOcr.time)) {
    const resolvedDate =
      localOcr.date || exifInfo?.date || filenameInfo?.date || '';
    const resolvedTime =
      localOcr.time || exifInfo?.time || filenameInfo?.time || '';
    return {
      date: resolvedDate,
      time: resolvedTime,
      rawTimestampText: localOcr.rawTimestampText,
      source: 'photo_watermark',
      confidence: resolvedDate && resolvedTime ? 'high' : 'medium',
      notes:
        'Tanggal dan jam dibaca langsung di perangkat dari stempel foto (OCR lokal).',
    };
  }

  // Priority 3: Original camera EXIF metadata
  if (exifInfo) {
    return {
      date: exifInfo.date,
      time: exifInfo.time,
      rawTimestampText: `EXIF ${exifInfo.date} ${exifInfo.time}`,
      source: 'exif',
      confidence: 'medium',
      notes:
        'Tidak ada stempel teks di foto; tanggal & jam diambil otomatis dari metadata EXIF asli kamera.',
    };
  }

  // Priority 4: Embedded timestamp inside Android/WhatsApp/Screenshot filename
  if (filenameInfo && (filenameInfo.date || filenameInfo.time)) {
    return {
      date: filenameInfo.date,
      time: filenameInfo.time,
      rawTimestampText: `Nama file: ${file.name}`,
      source: 'exif',
      confidence: 'medium',
      notes: filenameInfo.time
        ? 'Stempel teks tidak terlihat di gambar; tanggal & jam dibaca dari nama file foto.'
        : 'Tanggal dibaca dari nama file foto; silakan lengkapi jam jika belum terisi.',
    };
  }

  return {
    date: '',
    time: '',
    rawTimestampText: '',
    source: 'none',
    confidence: 'low',
    notes:
      serverData?.notes ||
      (serverUnavailableReason
        ? 'Stempel tanggal/jam belum terbaca oleh OCR lokal. Silakan lengkapi manual di kolom kanan.'
        : 'Stempel tanggal/jam tidak terdeteksi di foto, EXIF, maupun nama file. Silakan isi manual di kolom kanan.'),
  };
}

export async function analyzeFormScreenshot(file: File): Promise<{
  formTitle: string;
  hasFileUpload: boolean;
  fields: import('../types/app.ts').FormFieldMapping[];
}> {
  const imagePayload = await prepareImagePayload(file, false);
  const response = await fetch('/api/form/analyze-screenshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: imagePayload.base64,
      mimeType: imagePayload.mimeType,
    }),
  });

  const data = (await response.json()) as {
    ok?: boolean;
    formTitle?: string;
    hasFileUpload?: boolean;
    fields?: import('../types/app.ts').FormFieldMapping[];
    error?: string;
  };

  if (!response.ok || !data.ok) {
    throw new Error(data.error || 'Gagal membaca kolom dari screenshot form.');
  }

  return {
    formTitle: data.formTitle || 'Google Form Sholat',
    hasFileUpload: Boolean(data.hasFileUpload),
    fields: Array.isArray(data.fields) ? data.fields : [],
  };
}
