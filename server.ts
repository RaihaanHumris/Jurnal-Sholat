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
      return { ok: false, error: 'Link pendek forms.gle tidak mengarah ke Google Form.' };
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

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Analyze uploaded photo with Gemini Vision to read date & time stamps
  app.post('/api/analyze-photo', async (req, res) => {
    try {
      const { imageBase64, mimeType, exifDate, exifTime } = req.body ?? {};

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

      const safeMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
      const ai = getGeminiClient();

      const exifContext =
        typeof exifDate === 'string' && typeof exifTime === 'string' && exifDate && exifTime
          ? `Sebagai referensi tambahan (EXIF metadata kamera), file ini tercatat diambil pada tanggal ${exifDate} jam ${exifTime}. Prioritaskan teks stempel waktu / watermark yang terlihat jelas di dalam gambar apabila ada.`
          : 'Prioritaskan teks stempel waktu / watermark / jam digital yang terlihat jelas di dalam gambar.';

      const prompt = [
        'Analisis foto ini untuk keperluan pencatatan waktu sholat di Indonesia.',
        'Cari stempel tanggal dan jam (watermark Timestamp Camera / OpenCamera / GPS Map Camera, jam digital masjid, status bar ponsel, atau teks tanggal & waktu lain yang terlihat pada gambar).',
        exifContext,
        'Aturan konversi ketat:',
        '1. date harus berformat YYYY-MM-DD (jika tidak terlihat di gambar, isi string kosong ""). Perhatikan format tanggal Indonesia (DD/MM/YYYY atau "04 Des 2026" berarti 2026-12-04).',
        '2. time harus berformat 24 jam HH:MM (contoh "04:42", "12:15", "18:05", konversi AM/PM jika 12 jam; jika tidak terlihat di gambar, isi string kosong "").',
        '3. rawTimestampText berisi salinan persis teks tanggal/jam yang terlihat di foto (atau "" jika tidak ada).',
        '4. foundTimestamp bernilai true jika tanggal atau jam berhasil terbaca secara visual dari foto.',
        '5. confidence bernilai "high" jika stempel tanggal dan jam terbaca tajam, "medium" jika agak buram/sebagian, atau "low" jika tidak ditemukan stempel visual.',
        '6. notes berisi keterangan singkat 1 kalimat dalam Bahasa Indonesia mengenai lokasi/sumber pembacaan waktu pada foto.',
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
              time: { type: Type.STRING },
              rawTimestampText: { type: Type.STRING },
              confidence: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: [
              'foundTimestamp',
              'date',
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
        time?: string;
        rawTimestampText?: string;
        confidence?: string;
        notes?: string;
      };

      const cleanDate =
        typeof extracted.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(extracted.date.trim())
          ? extracted.date.trim()
          : '';
      const cleanTime =
        typeof extracted.time === 'string' && /^\d{1,2}:\d{2}$/.test(extracted.time.trim())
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
        foundTimestamp: Boolean(extracted.foundTimestamp && (cleanDate || cleanTime)),
        date: cleanDate,
        time: cleanTime,
        rawTimestampText:
          typeof extracted.rawTimestampText === 'string'
            ? extracted.rawTimestampText.trim()
            : '',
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
        res.status(400).json({ error: resolved.error ?? 'URL Google Form tidak valid.' });
        return;
      }

      const response = await fetch(resolved.viewformUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
        },
      });

      const location = response.headers.get('location') ?? '';
      if (
        response.status >= 300 &&
        response.status < 400 &&
        (location.includes('accounts.google.com') || location.includes('ServiceLogin'))
      ) {
        res.json({
          ok: true,
          requiresLogin: true,
          viewformUrl: resolved.viewformUrl,
          formTitle: '',
          hasFileUpload: false,
          fields: [],
          message:
            'Google Form ini mewajibkan login akun Google (biasanya karena fitur upload file, pembatasan organisasi, atau batas 1 jawaban). Anda tetap bisa menghubungkan field-nya lewat Link Pre-Fill atau Kode Sumber Halaman (Ctrl+U).',
        });
        return;
      }

      const html = await response.text();
      if (
        html.includes('accounts.google.com/ServiceLogin') ||
        html.includes('request-storage-access') ||
        !html.includes('FB_PUBLIC_LOAD_DATA_')
      ) {
        res.json({
          ok: true,
          requiresLogin: true,
          viewformUrl: resolved.viewformUrl,
          formTitle: '',
          hasFileUpload: false,
          fields: [],
          message:
            'Google Form ini memerlukan login akun Google sebelum dapat dibaca otomatis. Gunakan metode Link Pre-Fill atau Tempel Kode Sumber (Ctrl+U) agar semua kolom terdeteksi.',
        });
        return;
      }

      const parsed = parseGoogleFormHtml(html);
      if (!parsed.ok) {
        res.status(422).json({ error: parsed.error ?? 'Gagal membaca struktur form.' });
        return;
      }

      res.json({
        ok: true,
        requiresLogin: false,
        viewformUrl: resolved.viewformUrl,
        formTitle: parsed.formTitle,
        hasFileUpload: parsed.hasFileUpload,
        fields: parsed.fields,
        syncedPrayerWindows: parsed.syncedPrayerWindows,
        message: `Berhasil mendeteksi ${parsed.fields.length} kolom dari "${parsed.formTitle}".`,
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
        res.status(400).json({ error: resolved.error ?? 'URL Google Form tidak valid.' });
        return;
      }

      const formParams = new URLSearchParams();
      let entryCount = 0;

      for (const [key, value] of Object.entries(entries as Record<string, unknown>)) {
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
            'Belum ada Entry ID yang dipetakan. Atur kolom Google Form terlebih dahulu di menu Konfigurasi Form.',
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
        submitRes.status >= 300 &&
        submitRes.status < 400 &&
        (location.includes('accounts.google.com') || location.includes('ServiceLogin'))
      ) {
        res.json({
          ok: false,
          requiresLogin: true,
          message:
            'Google Form ini mewajibkan login akun Google sehingga pengiriman latar belakang ditolak Google. Klik "Buka Form Terisi" untuk mengirim langsung dengan akun Google browser Anda.',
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
          !responseBody.includes('freebirdFormviewerViewResponseConfirmationMessage');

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
        error instanceof Error ? error.message : 'Gagal mengirim data ke Google Form.';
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
