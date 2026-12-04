import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  ENTRY_KEY_REGEX,
  normalizeGoogleFormUrl,
  parseGoogleFormHtml,
} from './src/lib/googleForm.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum terkonfigurasi di server. Periksa panel Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function resolveSafeGoogleFormUrl(rawUrl: string): Promise<{
  ok: boolean;
  viewformUrl?: string;
  responseUrl?: string;
  error?: string;
}> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'URL Google Form tidak boleh kosong.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Format URL Google Form tidak valid.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Hanya URL HTTPS yang diizinkan.' };
  }

  // Support short forms.gle links safely by reading redirect Location once without following arbitrary hosts
  if (parsed.hostname === 'forms.gle') {
    const shortRes = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const loc = shortRes.headers.get('location');
    if (!loc) {
      return {
        ok: false,
        error: 'Link pendek forms.gle tidak mengarah ke Google Form.',
      };
    }
    const normalized = normalizeGoogleFormUrl(loc);
    if (!normalized.valid) {
      return { ok: false, error: normalized.error };
    }
    return {
      ok: true,
      viewformUrl: normalized.viewformUrl,
      responseUrl: normalized.responseUrl,
    };
  }

  const normalized = normalizeGoogleFormUrl(trimmed);
  if (!normalized.valid) {
    return { ok: false, error: normalized.error };
  }

  return {
    ok: true,
    viewformUrl: normalized.viewformUrl,
    responseUrl: normalized.responseUrl,
  };
}

async function fetchGoogleFormHtmlSafely(startUrl: string): Promise<{
  requiresLogin: boolean;
  httpStatus: number;
  finalUrl: string;
  html: string;
}> {
  let currentUrl = startUrl;

  for (let hop = 0; hop < 3; hop += 1) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
      },
    });

    if (response.status === 401 || response.status === 403) {
      return {
        requiresLogin: true,
        httpStatus: response.status,
        finalUrl: currentUrl,
        html: '',
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location') ?? '';
      if (!loc) {
        return {
          requiresLogin: true,
          httpStatus: response.status,
          finalUrl: currentUrl,
          html: '',
        };
      }
      if (loc.includes('accounts.google.com') || loc.includes('ServiceLogin')) {
        return {
          requiresLogin: true,
          httpStatus: response.status,
          finalUrl: currentUrl,
          html: '',
        };
      }

      // Only follow redirects that stay strictly inside https://docs.google.com/forms/
      const nextResolved = new URL(loc, currentUrl);
      if (
        nextResolved.protocol === 'https:' &&
        nextResolved.hostname === 'docs.google.com' &&
        nextResolved.pathname.startsWith('/forms/')
      ) {
        currentUrl = nextResolved.toString();
        continue;
      }

      return {
        requiresLogin: true,
        httpStatus: response.status,
        finalUrl: currentUrl,
        html: '',
      };
    }

    const html = await response.text();
    const isLoginGate =
      html.includes('accounts.google.com/ServiceLogin') ||
      html.includes('request-storage-access') ||
      !html.includes('FB_PUBLIC_LOAD_DATA_');

    return {
      requiresLogin: isLoginGate,
      httpStatus: response.status,
      finalUrl: currentUrl,
      html,
    };
  }

  return {
    requiresLogin: true,
    httpStatus: 302,
    finalUrl: currentUrl,
    html: '',
  };
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Analyze uploaded prayer photo with Gemini Vision to read date & time stamps
  app.post('/api/analyze-photo', async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body ?? {};

      if (typeof imageBase64 !== 'string' || imageBase64.length < 32) {
        res.status(400).json({ error: 'Data gambar tidak valid atau kosong.' });
        return;
      }

      const normalizedMime =
        typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : '';
      if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: 'Format gambar harus JPG, PNG, WebP, atau HEIC.',
        });
        return;
      }

      const safeMime =
        normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
      const ai = getGeminiClient();

      const prompt = [
        'Baca stempel tanggal dan jam yang TERLIHAT SECARA VISUAL di dalam foto ini (misalnya watermark Timestamp Camera, GPS Map Camera, OpenCamera, watermark kamera Xiaomi/Samsung/Oppo/Vivo, jam digital masjid, atau status bar HP).',
        'PENTING: Baca HANYA dari teks yang benar-benar tertulis di dalam gambar. JANGAN menebak tanggal hari ini jika tidak tertulis di gambar.',
        'Aturan pembacaan tanggal dan jam yang sangat ketat:',
        '1. rawTimestampText: salin PERSIS seluruh teks tanggal dan jam seperti yang tertulis di foto (termasuk nama hari jika ada, contoh: "Kamis, 03/12/2026 12:15:08" atau "4 Des 2026 04:42"). Isi "" jika tidak ada.',
        '2. rawDateText: salin PERSIS bagian tanggalnya saja dari foto (contoh: "03/12/2026", "4 Des 2026", "2026-12-03"). Isi "" jika tidak terlihat.',
        '3. dayOfWeek: nama hari yang terlihat di foto (contoh: "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"). Isi "" jika tidak tertulis.',
        '4. day (integer 1-31), month (integer 1-12), year (integer 4 digit, misal 2026): ekstrak angka tanggal, bulan, dan tahun PERSIS dari foto. Di Indonesia, format numerik dengan garis miring atau strip seperti 04/12/2026 atau 04-12-2026 menggunakan urutan HARI/BULAN/TAHUN (day=4, month=12, year=2026), BUKAN bulan/hari/tahun, KECUALI nama hari yang tertulis di foto membuktikan sebaliknya. Nama bulan Indonesia: Jan=1, Feb=2, Mar=3, Apr=4, Mei/May=5, Jun=6, Jul=7, Agu/Agt/Aug=8, Sep=9, Okt/Oct=10, Nov=11, Des/Dec=12. Jika tahun hanya 2 digit (mis. 26), ubah ke 2026. Jika tanggal tidak tertulis di foto, isi 0.',
        '5. date: format YYYY-MM-DD yang sesuai persis dengan year-month-day hasil pembacaan foto (atau "" jika tidak terlihat di foto).',
        '6. time: format 24 jam HH:MM (contoh "04:42", "12:15", "18:05", konversi AM/PM dengan benar jika 12 jam; atau "" jika tidak terlihat di foto).',
        '7. foundTimestamp: true jika tanggal atau jam terbaca secara visual dari foto.',
        '8. confidence: "high" jika terbaca jelas, "medium" jika agak buram/sebagian, "low" jika tidak ditemukan.',
        '9. notes: keterangan singkat 1 kalimat dalam Bahasa Indonesia (contoh: "Tanggal 03/12/2026 dan jam 12:15 dibaca dari watermark kanan bawah").',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: imageBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              foundTimestamp: { type: Type.BOOLEAN },
              date: { type: Type.STRING },
              day: { type: Type.INTEGER },
              month: { type: Type.INTEGER },
              year: { type: Type.INTEGER },
              dayOfWeek: { type: Type.STRING },
              rawDateText: { type: Type.STRING },
              time: { type: Type.STRING },
              rawTimestampText: { type: Type.STRING },
              confidence: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: [
              'foundTimestamp',
              'date',
              'day',
              'month',
              'year',
              'dayOfWeek',
              'rawDateText',
              'time',
              'rawTimestampText',
              'confidence',
              'notes',
            ],
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      const extracted = JSON.parse(rawJson) as {
        foundTimestamp?: boolean;
        date?: string;
        day?: number;
        month?: number;
        year?: number;
        dayOfWeek?: string;
        rawDateText?: string;
        time?: string;
        rawTimestampText?: string;
        confidence?: string;
        notes?: string;
      };

      const parseWeekdayIndex = (raw: string): number | null => {
        const s = raw.toLowerCase().trim();
        if (!s) return null;
        if (s.startsWith('min') || s.startsWith('ahad') || s.startsWith('sun')) return 0;
        if (s.startsWith('sen') || s.startsWith('mon')) return 1;
        if (s.startsWith('sel') || s.startsWith('tue')) return 2;
        if (s.startsWith('rab') || s.startsWith('wed')) return 3;
        if (s.startsWith('kam') || s.startsWith('thu')) return 4;
        if (s.startsWith('jum') || s.startsWith('fri')) return 5;
        if (s.startsWith('sab') || s.startsWith('sat')) return 6;
        return null;
      };

      const isValidCalendarDate = (y: number, m: number, d: number): boolean => {
        if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return (
          dt.getUTCFullYear() === y &&
          dt.getUTCMonth() === m - 1 &&
          dt.getUTCDate() === d
        );
      };

      const formatIso = (y: number, m: number, d: number): string =>
        `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

      let year = typeof extracted.year === 'number' ? Math.trunc(extracted.year) : 0;
      let month = typeof extracted.month === 'number' ? Math.trunc(extracted.month) : 0;
      let day = typeof extracted.day === 'number' ? Math.trunc(extracted.day) : 0;
      if (year > 0 && year < 100) year += 2000;

      // Fallback parse from extracted.date if numeric fields missing
      if (!isValidCalendarDate(year, month, day) && typeof extracted.date === 'string') {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(extracted.date.trim());
        if (m) {
          year = Number(m[1]);
          month = Number(m[2]);
          day = Number(m[3]);
        }
      }

      // If rawDateText is explicitly DD/MM/YYYY or DD-MM-YYYY (without month word), prefer Indonesian DD/MM order
      const rawDateText =
        typeof extracted.rawDateText === 'string' ? extracted.rawDateText.trim() : '';
      const numericSlashMatch = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(
        rawDateText,
      );
      if (numericSlashMatch) {
        const first = Number(numericSlashMatch[1]);
        const second = Number(numericSlashMatch[2]);
        let yr = Number(numericSlashMatch[3]);
        if (yr < 100) yr += 2000;
        if (isValidCalendarDate(yr, second, first)) {
          year = yr;
          month = second;
          day = first;
        } else if (isValidCalendarDate(yr, first, second)) {
          year = yr;
          month = first;
          day = second;
        }
      }

      // Cross-verify against printed dayOfWeek if both day and month <= 12
      const weekdayIdx = parseWeekdayIndex(
        typeof extracted.dayOfWeek === 'string' ? extracted.dayOfWeek : '',
      );
      if (
        weekdayIdx !== null &&
        isValidCalendarDate(year, month, day) &&
        day <= 12 &&
        month <= 12 &&
        day !== month
      ) {
        const currentWd = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
        const swappedWd = isValidCalendarDate(year, day, month)
          ? new Date(Date.UTC(year, day - 1, month)).getUTCDay()
          : -1;
        if (currentWd !== weekdayIdx && swappedWd === weekdayIdx) {
          const origMonth = month;
          month = day;
          day = origMonth;
        }
      }

      const cleanDate = isValidCalendarDate(year, month, day)
        ? formatIso(year, month, day)
        : '';

      const cleanTime =
        typeof extracted.time === 'string' &&
        /^\d{1,2}:\d{2}$/.test(extracted.time.trim())
          ? extracted.time
              .trim()
              .split(':')
              .map((p) => p.padStart(2, '0'))
              .join(':')
          : '';

      const confidence =
        extracted.confidence === 'high' ||
        extracted.confidence === 'medium' ||
        extracted.confidence === 'low'
          ? extracted.confidence
          : cleanDate && cleanTime
            ? 'high'
            : 'low';

      res.json({
        ok: true,
        foundTimestamp: Boolean(
          extracted.foundTimestamp && (cleanDate || cleanTime),
        ),
        date: cleanDate,
        time: cleanTime,
        rawTimestampText:
          typeof extracted.rawTimestampText === 'string'
            ? extracted.rawTimestampText.trim()
            : rawDateText,
        confidence,
        notes:
          typeof extracted.notes === 'string' && extracted.notes.trim()
            ? extracted.notes.trim()
            : cleanDate || cleanTime
              ? 'Tanggal dan jam berhasil dibaca dari foto.'
              : 'Tidak ditemukan stempel tanggal/jam pada gambar.',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gagal menganalisis gambar.';
      const status =
        message.includes('403') || message.includes('PERMISSION_DENIED')
          ? 403
          : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : 500;
      res.status(status).json({ error: message });
    }
  });

  // Analyze a screenshot of a Google Form to extract question labels, field types, and exact choice options
  app.post('/api/form/analyze-screenshot', async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body ?? {};
      if (typeof imageBase64 !== 'string' || imageBase64.length < 32) {
        res.status(400).json({ error: 'Screenshot form tidak valid.' });
        return;
      }
      const normalizedMime =
        typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : '';
      if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: 'Format gambar harus JPG, PNG, WebP, atau HEIC.',
        });
        return;
      }

      const safeMime =
        normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
      const ai = getGeminiClient();

      const prompt = [
        'Baca screenshot halaman Google Form ini dan ekstrak seluruh pertanyaan/kolom input yang terlihat.',
        'Aturan ketat:',
        '1. formTitle: judul Google Form yang terlihat di bagian atas (atau "Google Form Sholat" jika terpotong).',
        '2. fields: daftar pertanyaan yang terlihat secara berurutan dari atas ke bawah:',
        '   - label: teks judul pertanyaan (tanpa tanda bintang *).',
        '   - fieldType: salah satu dari "date", "time", "radio", "dropdown", "checkbox", "short_text", "paragraph", "file_upload".',
        '   - role: salah satu dari "date" (tanggal), "time" (jam/waktu), "datetime" (tanggal & jam gabungan), "prayer" (pilihan waktu sholat seperti Subuh/Dzuhur/Ashar/Maghrib/Isya), "static" (nama/kelas/keterangan/teks tetap), atau "ignore" (jika upload file).',
        '   - required: true jika ada tanda bintang merah * wajib diisi.',
        '   - options: array teks opsi persis seperti tertulis di screenshot (penting untuk ejaan tepat seperti "Zuhur" vs "Dzuhur", "Asar" vs "Ashar", dll.). Kosong [] jika bukan pilihan.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: imageBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              formTitle: { type: Type.STRING },
              fields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    fieldType: { type: Type.STRING },
                    role: { type: Type.STRING },
                    required: { type: Type.BOOLEAN },
                    options: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['label', 'fieldType', 'role', 'required', 'options'],
                },
              },
            },
            required: ['formTitle', 'fields'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        formTitle?: string;
        fields?: Array<{
          label?: string;
          fieldType?: string;
          role?: string;
          required?: boolean;
          options?: string[];
        }>;
      };

      const validTypes = new Set([
        'date',
        'time',
        'radio',
        'dropdown',
        'checkbox',
        'short_text',
        'paragraph',
        'file_upload',
      ]);
      const validRoles = new Set([
        'date',
        'time',
        'datetime',
        'prayer',
        'static',
        'ignore',
      ]);

      const rawFields = Array.isArray(parsed.fields) ? parsed.fields : [];
      const fields = rawFields
        .filter((f) => typeof f.label === 'string' && f.label.trim().length > 0)
        .map((f, idx) => {
          const fieldType = validTypes.has(f.fieldType ?? '')
            ? f.fieldType!
            : 'short_text';
          const role = validRoles.has(f.role ?? '') ? f.role! : 'static';
          return {
            id: `screen_${Date.now()}_${idx}`,
            entryId: 'entry.',
            label: f.label!.trim(),
            fieldType,
            role,
            required: Boolean(f.required),
            options: Array.isArray(f.options)
              ? f.options.filter((o): o is string => typeof o === 'string')
              : [],
            dateFormat: fieldType === 'date' ? 'google_date' : 'DD/MM/YYYY',
            timeFormat: fieldType === 'time' ? 'google_time' : 'HH:MM',
            staticValue: '',
          };
        });

      res.json({
        ok: true,
        formTitle:
          typeof parsed.formTitle === 'string' && parsed.formTitle.trim()
            ? parsed.formTitle.trim()
            : 'Google Form Sholat',
        hasFileUpload: fields.some((f) => f.fieldType === 'file_upload'),
        fields,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Gagal membaca screenshot Google Form.';
      res.status(500).json({ error: message });
    }
  });

  // Inspect public Google Form to extract FB_PUBLIC_LOAD_DATA_ schema
  app.post('/api/form/inspect', async (req, res) => {
    try {
      const { formUrl } = req.body ?? {};
      if (typeof formUrl !== 'string') {
        res.status(400).json({ error: 'URL Google Form wajib diisi.' });
        return;
      }

      const resolved = await resolveSafeGoogleFormUrl(formUrl);
      if (!resolved.ok || !resolved.viewformUrl) {
        res
          .status(400)
          .json({ error: resolved.error ?? 'URL Google Form tidak valid.' });
        return;
      }

      const fetched = await fetchGoogleFormHtmlSafely(resolved.viewformUrl);

      if (fetched.requiresLogin) {
        res.json({
          ok: true,
          requiresLogin: true,
          httpStatus: fetched.httpStatus,
          viewformUrl: resolved.viewformUrl,
          formTitle: '',
          hasFileUpload: false,
          fields: [],
          message:
            'Google Form ini mengembalikan status login wajib (HTTP 401/Login Google), sehingga Google memblokir pembacaan kolom otomatis dari luar. Matikan "Batasi ke 1 tanggapan / Wajib login" di pengaturan Google Form agar langsung terbaca otomatis, ATAU hubungkan sekali lewat Link Pre-Fill / Kode Sumber.',
        });
        return;
      }

      const parsed = parseGoogleFormHtml(fetched.html);
      if (!parsed.ok) {
        res
          .status(422)
          .json({ error: parsed.error ?? 'Gagal membaca struktur form.' });
        return;
      }

      res.json({
        ok: true,
        requiresLogin: false,
        httpStatus: fetched.httpStatus,
        viewformUrl: resolved.viewformUrl,
        formTitle: parsed.formTitle,
        hasFileUpload: parsed.hasFileUpload,
        fields: parsed.fields,
        syncedPrayerWindows: parsed.syncedPrayerWindows,
        message: `Berhasil membaca otomatis ${parsed.fields.length} inputan dari "${parsed.formTitle}".`,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gagal memeriksa Google Form.';
      res.status(500).json({ error: message });
    }
  });

  // Submit directly to Google Form /formResponse (for public Google Forms)
  app.post('/api/form/submit', async (req, res) => {
    try {
      const { formUrl, entries } = req.body ?? {};
      if (typeof formUrl !== 'string') {
        res.status(400).json({ error: 'URL Google Form wajib diisi.' });
        return;
      }

      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
        res.status(400).json({ error: 'Data kolom (entries) tidak valid.' });
        return;
      }

      const resolved = await resolveSafeGoogleFormUrl(formUrl);
      if (!resolved.ok || !resolved.responseUrl) {
        res
          .status(400)
          .json({ error: resolved.error ?? 'URL Google Form tidak valid.' });
        return;
      }

      const formParams = new URLSearchParams();
      let entryCount = 0;

      for (const [key, value] of Object.entries(
        entries as Record<string, unknown>,
      )) {
        if (!ENTRY_KEY_REGEX.test(key)) {
          res.status(400).json({
            error: `Format Entry ID tidak valid: ${key}`,
          });
          return;
        }
        if (typeof value === 'string') {
          formParams.append(key, value);
          entryCount += 1;
        }
      }

      if (entryCount === 0) {
        res.status(400).json({
          error:
            'Belum ada Entry ID yang terhubung. Hubungkan Google Form terlebih dahulu di tab Atur Form.',
        });
        return;
      }

      const submitRes = await fetch(resolved.responseUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        body: formParams.toString(),
      });

      const location = submitRes.headers.get('location') ?? '';
      if (
        submitRes.status === 401 ||
        submitRes.status === 403 ||
        (submitRes.status >= 300 &&
          submitRes.status < 400 &&
          (location.includes('accounts.google.com') ||
            location.includes('ServiceLogin')))
      ) {
        res.json({
          ok: false,
          requiresLogin: true,
          message:
            'Google Form ini mewajibkan login akun Google sehingga pengiriman latar belakang ditolak Google. Ketuk "Buka Form Terisi" agar semua kolom langsung terisi di akun Google Anda.',
        });
        return;
      }

      const responseBody = await submitRes.text();
      if (
        responseBody.includes('accounts.google.com/ServiceLogin') ||
        responseBody.includes('request-storage-access')
      ) {
        res.json({
          ok: false,
          requiresLogin: true,
          message:
            'Google Form ini mewajibkan login akun Google. Gunakan tombol "Buka Form Terisi" agar semua kolom langsung terisi otomatis di akun Google Anda.',
        });
        return;
      }

      if (submitRes.status === 200) {
        const hasValidationError =
          responseBody.includes('freebirdFormviewerViewItemsItemErrorMessage') &&
          !responseBody.includes(
            'freebirdFormviewerViewResponseConfirmationMessage',
          );

        if (hasValidationError) {
          res.status(422).json({
            ok: false,
            requiresLogin: false,
            error:
              'Google Form menolak sebagian jawaban. Periksa apakah semua kolom wajib sudah dipetakan dan ejaan opsi Waktu Sholat cocok persis dengan form.',
          });
          return;
        }

        res.json({
          ok: true,
          submitted: true,
          message: 'Data berhasil dikirim otomatis ke Google Form.',
        });
        return;
      }

      res.status(422).json({
        ok: false,
        requiresLogin: false,
        error: `Google Form mengembalikan status HTTP ${submitRes.status}. Pastikan Entry ID dan pilihan jawaban cocok dengan Google Form.`,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Gagal mengirim data ke Google Form.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`CatatSholat server running on http://0.0.0.0:${port}`);
  });
}

createApp();
