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

async function prepareImageBase64(
  file: File,
): Promise<{ base64: string; mimeType: string }> {
  const maxDimension = 2560;

  // Preserve crisp corner watermarks while fixing EXIF orientation via canvas
  if (
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    file.type === 'image/webp'
  ) {
    try {
      const objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = objectUrl;
      });
      URL.revokeObjectURL(objectUrl);

      let width = img.naturalWidth;
      let height = img.naturalHeight;
      if (width > maxDimension || height > maxDimension) {
        const ratio = Math.min(maxDimension / width, maxDimension / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
        const base64 = dataUrl.split(',')[1] ?? '';
        if (base64) {
          return { base64, mimeType: 'image/jpeg' };
        }
      }
    } catch {
      // Fallback to raw FileReader below
    }
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return {
    base64,
    mimeType: file.type || 'image/jpeg',
  };
}

export async function analyzePrayerPhoto(
  file: File,
): Promise<PhotoAnalysisResult> {
  const [exifInfo, imagePayload] = await Promise.all([
    readExifDateTime(file),
    prepareImageBase64(file),
  ]);

  const response = await fetch('/api/analyze-photo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: imagePayload.base64,
      mimeType: imagePayload.mimeType,
    }),
  });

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

  // Prefer visual timestamp read strictly from the photo; only fall back to EXIF for missing parts
  if (data.foundTimestamp && (data.date || data.time)) {
    const resolvedDate = data.date || exifInfo?.date || '';
    const resolvedTime = data.time || exifInfo?.time || '';
    const extraNotes =
      !data.date && exifInfo?.date
        ? ' Tanggal tidak tertulis di foto sehingga diambil dari EXIF asli kamera.'
        : !data.date
          ? ' Tanggal tidak terlihat di dalam foto.'
          : '';
    return {
      date: resolvedDate,
      time: resolvedTime,
      rawTimestampText: data.rawTimestampText || '',
      source: 'photo_watermark',
      confidence: data.confidence || 'high',
      notes: `${data.notes || 'Tanggal dan jam dibaca dari foto.'}${extraNotes}`.trim(),
    };
  }

  if (exifInfo) {
    return {
      date: exifInfo.date,
      time: exifInfo.time,
      rawTimestampText: `EXIF ${exifInfo.date} ${exifInfo.time}`,
      source: 'exif',
      confidence: 'medium',
      notes:
        'Tidak ada stempel teks di foto; tanggal & jam diambil otomatis dari metadata EXIF kamera.',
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
      'Stempel tanggal/jam tidak terdeteksi di foto maupun EXIF. Silakan isi manual di kolom kanan.',
  };
}

export async function analyzeFormScreenshot(file: File): Promise<{
  formTitle: string;
  hasFileUpload: boolean;
  fields: import('../types/app.ts').FormFieldMapping[];
}> {
  const imagePayload = await prepareImageBase64(file);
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
