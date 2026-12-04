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

// Parse common Android/WhatsApp/Camera/Screenshot filename timestamps as a last-resort fallback
function parseFilenameDateTime(
  fileName: string,
): { date: string; time: string } | null {
  if (!fileName) return null;

  // e.g. IMG_20261203_121508.jpg / PXL_20261203_044218123.jpg / VID_20261203_180500.jpg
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

  // e.g. Screenshot_2026-12-03-12-15-08.png or 2026-12-03_12.15.08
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

  // e.g. WhatsApp IMG-20261203-WA0012.jpg (date only)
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
}

function renderCropToJpegBase64(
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
  const b64 = dataUrl.split(',')[1] ?? '';
  return b64.length > 64 ? b64 : undefined;
}

async function prepareImagePayload(
  file: File,
  includeEdgeCrops: boolean,
): Promise<PreparedPhotoPayload> {
  // Try browser <img> -> <canvas> first (handles EXIF auto-orientation + generates crisp zoomed crops)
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

    const fullBase64 = renderCropToJpegBase64(
      img,
      0,
      0,
      natW,
      natH,
      1600,
      0.9,
    );

    if (fullBase64) {
      let bottomCropBase64: string | undefined;
      let topCropBase64: string | undefined;

      // Zoomed native-resolution top & bottom strips make small corner watermarks 3x sharper for OCR
      if (includeEdgeCrops && natW >= 320 && natH >= 320) {
        const bottomH = Math.round(natH * 0.35);
        bottomCropBase64 = renderCropToJpegBase64(
          img,
          0,
          natH - bottomH,
          natW,
          bottomH,
          1800,
          0.92,
        );
        const topH = Math.round(natH * 0.25);
        topCropBase64 = renderCropToJpegBase64(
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
        base64: fullBase64,
        mimeType: 'image/jpeg',
        bottomCropBase64,
        topCropBase64,
      };
    }
  } catch {
    // Fallback to raw FileReader below (e.g. HEIC on non-Safari browsers)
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
  if (!contentType.includes('application/json')) {
    throw new Error(
      response.status === 413
        ? 'Ukuran foto terlalu besar. Coba pilih foto dengan ukuran lebih kecil.'
        : `Server mengembalikan respons tidak valid (HTTP ${response.status}). Coba ketuk Pindai Ulang.`,
    );
  }

  const data = (await response.json()) as {
    ok?: boolean;
    foundTimestamp?: boolean;
    date?: string;
    time?: string;
    rawTimestampText?: string;
    confidence?: 'high' | 'medium' | 'low';
    notes?: string;
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || 'Gagal membaca stempel waktu dari foto.');
  }

  // Priority 1: Visual timestamp read strictly from the photo (full + zoomed edge crops)
  if (data.foundTimestamp && (data.date || data.time)) {
    const resolvedDate = data.date || exifInfo?.date || filenameInfo?.date || '';
    const resolvedTime = data.time || exifInfo?.time || filenameInfo?.time || '';
    const fallbackNoteParts: string[] = [];
    if (!data.date && exifInfo?.date) {
      fallbackNoteParts.push('Tanggal diambil dari EXIF asli kamera.');
    } else if (!data.date && filenameInfo?.date) {
      fallbackNoteParts.push('Tanggal diambil dari nama file foto.');
    }
    if (!data.time && exifInfo?.time) {
      fallbackNoteParts.push('Jam diambil dari EXIF asli kamera.');
    } else if (!data.time && filenameInfo?.time) {
      fallbackNoteParts.push('Jam diambil dari nama file foto.');
    }

    return {
      date: resolvedDate,
      time: resolvedTime,
      rawTimestampText: data.rawTimestampText || '',
      source: 'photo_watermark',
      confidence: data.confidence || 'high',
      notes: [
        data.notes || 'Tanggal dan jam dibaca dari foto.',
        ...fallbackNoteParts,
      ]
        .filter(Boolean)
        .join(' '),
    };
  }

  // Priority 2: Original camera EXIF metadata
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

  // Priority 3: Embedded timestamp inside Android/WhatsApp/Screenshot filename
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
      data.notes ||
      'Stempel tanggal/jam tidak terdeteksi di foto, EXIF, maupun nama file. Silakan isi manual di kolom kanan.',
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
