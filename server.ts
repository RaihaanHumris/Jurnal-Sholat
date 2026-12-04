import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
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

const VISION_MODELS = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'] as const;

async function generateVisionWithFallback(
  ai: GoogleGenAI,
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
  config: Parameters<GoogleGenAI['models']['generateContent']>[0]['config'],
) {
  let lastError: unknown;
  for (const model of VISION_MODELS) {
    try {
      return await ai.models.generateContent({
        model,
        contents,
        config,
      });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('high demand') ||
        msg.includes('overloaded');
      if (!isRetryable) {
        throw err;
      }
    }
  }
  throw lastError ?? new Error('Layanan pembacaan foto sedang sibuk. Coba lagi sebentar.');
}

function formatGeminiError(error: unknown, fallback: string): {
  status: number;
  message: string;
} {
  const raw = error instanceof Error ? error.message : fallback;
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return {
      status: 503,
      message: 'Server pembacaan foto sedang ramai. Ketuk Pindai Ulang beberapa detik lagi.',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Batas permintaan pembacaan foto sementara tercapai. Coba lagi beberapa detik lagi.',
    };
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message: 'Akses API pembacaan foto ditolak. Periksa pengaturan GEMINI_API_KEY.',
    };
  }
  return { status: 500, message: raw || fallback };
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
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  const dataDir = path.resolve(__dirname, 'data');
  const formConfigPath = path.resolve(dataDir, 'form-config.json');

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Load saved permanent Google Form configuration from server disk (gitignored data/)
  app.get('/api/form/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!fs.existsSync(formConfigPath)) {
        res.json({ ok: true, config: null });
        return;
      }
      const raw = JSON.parse(fs.readFileSync(formConfigPath, 'utf-8')) as unknown;
      res.json({ ok: true, config: raw });
    } catch {
      res.json({ ok: true, config: null });
    }
  });

  // Save permanent Google Form configuration to server disk (gitignored data/)
  app.post('/api/form/config', (req, res) => {
    try {
      const incoming = req.body?.config;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        res.status(400).json({ ok: false, error: 'Konfigurasi form tidak valid.' });
        return;
      }
      const rawUrl = typeof incoming.formUrl === 'string' ? incoming.formUrl.trim() : '';
      if (rawUrl) {
        try {
          const parsedUrl = new URL(rawUrl);
          if (
            parsedUrl.protocol !== 'https:' ||
            (parsedUrl.hostname !== 'docs.google.com' &&
              parsedUrl.hostname !== 'forms.gle')
          ) {
            res.status(400).json({
              ok: false,
              error: 'URL Google Form harus berasal dari docs.google.com atau forms.gle.',
            });
            return;
          }
        } catch {
          res.status(400).json({ ok: false, error: 'Format URL Google Form tidak valid.' });
          return;
        }
      }
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(formConfigPath, JSON.stringify(incoming, null, 2), 'utf-8');
      res.json({ ok: true });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Gagal menyimpan konfigurasi form.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Provide Firebase Auth web config at runtime from env vars or gitignored local config
  // so no keys are ever hardcoded in source code or committed to GitHub.
  app.get('/api/auth-config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let fileCfg: Record<string, string> = {};
    try {
      const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<
          string,
          unknown
        >;
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v === 'string') fileCfg[k] = v;
        }
      }
    } catch {
      fileCfg = {};
    }

    const apiKey = process.env.FIREBASE_API_KEY || fileCfg.apiKey || '';
    const authDomain =
      process.env.FIREBASE_AUTH_DOMAIN || fileCfg.authDomain || '';
    const projectId =
      process.env.FIREBASE_PROJECT_ID || fileCfg.projectId || '';
    const appId = process.env.FIREBASE_APP_ID || fileCfg.appId || '';
    const storageBucket =
      process.env.FIREBASE_STORAGE_BUCKET || fileCfg.storageBucket || '';
    const messagingSenderId =
      process.env.FIREBASE_MESSAGING_SENDER_ID ||
      fileCfg.messagingSenderId ||
      '';
    const firestoreDatabaseId =
      process.env.FIREBASE_DATABASE_ID ||
      fileCfg.firestoreDatabaseId ||
      '';

    if (!apiKey || !authDomain || !projectId) {
      res.status(503).json({
        ok: false,
        error:
          'Konfigurasi Google Drive Auth belum diatur di environment server.',
      });
      return;
    }

    res.json({
      ok: true,
      config: {
        apiKey,
        authDomain,
        projectId,
        appId,
        storageBucket,
        messagingSenderId,
        firestoreDatabaseId,
      },
    });
  });

  // Analyze uploaded prayer photo with Gemini Vision to read date & time stamps
  app.post('/api/analyze-photo', async (req, res) => {
    try {
      const { imageBase64, bottomCropBase64, topCropBase64, mimeType } =
        req.body ?? {};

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

      const hasBottomCrop =
        typeof bottomCropBase64 === 'string' && bottomCropBase64.length > 64;
      const hasTopCrop =
        typeof topCropBase64 === 'string' && topCropBase64.length > 64;

      const imageParts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [
        {
          inlineData: {
            mimeType: safeMime,
            data: imageBase64,
          },
        },
      ];
      if (hasBottomCrop) {
        imageParts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: bottomCropBase64,
          },
        });
      }
      if (hasTopCrop) {
        imageParts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: topCropBase64,
          },
        });
      }

      const prompt = [
        'Tugasmu: BACA TANGGAL DAN JAM YANG TERTULIS SECARA VISUAL DI DALAM FOTO INI dengan akurasi 100%.',
        hasBottomCrop || hasTopCrop
          ? 'Kamu diberikan beberapa potongan dari foto yang SAMA: Gambar 1 = foto penuh, Gambar 2 = perbesaran tajam bagian BAWAH foto (tempat watermark tanggal/jam kamera biasanya berada), Gambar 3 = perbesaran tajam bagian ATAS foto (tempat status bar HP / watermark atas). Gunakan gambar yang paling jelas untuk membaca setiap angka!'
          : 'Periksa seluruh bagian gambar secara teliti: keempat sudut (kiri atas, kanan atas, kiri bawah, kanan bawah), tepi atas/bawah, kotak watermark GPS Map Camera / Timestamp Camera / NoteCam / OpenCamera, watermark kamera HP (Xiaomi, Samsung, Oppo, Vivo, Realme, Infinix, iPhone), layar jam digital masjid, dan status bar HP.',
        'ATURAN WAJIB:',
        '- BACA HANYA teks tanggal dan jam yang BENAR-BENAR TERTULIS di dalam gambar. JANGAN PERNAH mengarang atau menebak tanggal hari ini jika tidak terlihat di foto.',
        '- Perhatikan setiap digit angka dengan sangat cermat (bedakan 0/8, 1/7, 2/3, 5/6, 6/9).',
        '- Untuk watermark GPS Map Camera / Timestamp Camera, kenali 2 format umum berikut:',
        '  * Format 1 baris: "Minggu, 29/11/2026 18:10 GMT+07.00" -> tanggal 2026-11-29, jam 18:10 (ABAIKAN angka zona waktu "GMT+07.00" / "UTC+07:00" dan ABAIKAN angka koordinat "Lat ..." / "Long ...").',
        '  * Format 2 baris: baris atas "25 Nov, 2026" dan baris bawah "Rab, 6:09 PM" -> tanggal 2026-11-25, jam 18:09 (konversi 12-jam AM/PM ke 24-jam dengan benar: 6:09 PM = 18:09, 12:15 PM = 12:15, 12:15 AM = 00:15).',
        'Isi field JSON berikut:',
        '1. rawTimestampText: salin PERSIS apa adanya seluruh teks tanggal, hari, dan jam yang terlihat di foto (contoh: "Minggu, 29/11/2026 18:10 GMT+07.00", "25 Nov, 2026 Rab, 6:09 PM", "3 Des 2026 04:42 WIB"). Isi "" jika tidak ada.',
        '2. rawDateText: salin PERSIS bagian tanggalnya saja seperti tertulis di foto (contoh: "29/11/2026", "25 Nov, 2026", "3 Des 2026", "2026/11/28"). Isi "" jika tidak ada tanggal di foto.',
        '3. dayOfWeek: nama hari yang tertulis di foto jika ada (contoh: "Senin", "Selasa", "Rabu", "Rab", "Kamis", "Jumat", "Sabtu", "Minggu", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"). Isi "" jika tidak tertulis.',
        '4. day (integer 1-31), month (integer 1-12), year (integer 4 digit, misal 2026): angka tanggal, bulan, dan tahun PERSIS dari foto. Untuk format angka XX/YY/ZZZZ atau XX-YY-ZZZZ di Indonesia, angka pertama adalah HARI (day) dan angka kedua adalah BULAN (month), KECUALI jika nama hari di foto membuktikan format bulan/hari/tahun. Nama bulan: Jan=1, Feb/Peb=2, Mar=3, Apr=4, Mei/May=5, Jun=6, Jul=7, Agu/Agt/Aug=8, Sep=9, Okt/Oct=10, Nov/Nop=11, Des/Dec=12. Jika tahun 2 digit (mis. 26), ubah ke 2026. Jika tidak tertulis di foto, isi 0.',
        '5. date: format YYYY-MM-DD yang cocok PERSIS dengan tanggal di dalam foto (atau "" jika tanggal tidak terlihat di foto).',
        '6. time: format 24 jam HH:MM (contoh "04:42", "12:15", "18:09", "18:10"; konversi AM/PM dengan benar jika 12 jam; JANGAN pernah mengambil angka offset GMT+07.00 sebagai jam; isi "" jika jam tidak terlihat di foto).',
        '7. foundTimestamp: true jika tanggal ATAU jam terlihat di dalam foto.',
        '8. confidence: "high" jika terbaca jelas, "medium" jika agak buram/sebagian, "low" jika tidak ditemukan.',
        '9. notes: keterangan singkat 1 kalimat Bahasa Indonesia mengenai posisi stempel yang dibaca (contoh: "Tanggal 29/11/2026 dan jam 18:10 dibaca dari watermark GPS Map Camera di bagian bawah foto.").',
      ].join('\n');

      imageParts.push({ text: prompt });

      const response = await generateVisionWithFallback(
        ai,
        {
          parts: imageParts,
        },
        {
          temperature: 0,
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
      );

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

      const parseWeekdayFromText = (raw: string): number | null => {
        const s = raw.toLowerCase();
        if (!s.trim()) return null;
        if (/\b(minggu|ahad|min|sunday|sun)\b/.test(s)) return 0;
        if (/\b(senin|sen|monday|mon)\b/.test(s)) return 1;
        if (/\b(selasa|sel|tuesday|tue|tues)\b/.test(s)) return 2;
        if (/\b(rabu|rab|wednesday|wed)\b/.test(s)) return 3;
        if (/\b(kamis|kam|thursday|thu|thur|thurs)\b/.test(s)) return 4;
        if (/\b(jumat|jum'at|jum’at|jum|friday|fri)\b/.test(s)) return 5;
        if (/\b(sabtu|sab|saturday|sat)\b/.test(s)) return 6;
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

      const normalizeYear = (yr: number): number => (yr > 0 && yr < 100 ? yr + 2000 : yr);

      const rawDateText =
        typeof extracted.rawDateText === 'string' ? extracted.rawDateText.trim() : '';
      const rawTimestampText =
        typeof extracted.rawTimestampText === 'string'
          ? extracted.rawTimestampText.trim()
          : '';
      const combinedRawText = `${rawDateText} ${rawTimestampText}`.trim();

      const weekdayIdx =
        parseWeekdayFromText(
          typeof extracted.dayOfWeek === 'string' ? extracted.dayOfWeek : '',
        ) ?? parseWeekdayFromText(combinedRawText);

      const parseDateFromRawString = (
        text: string,
      ): { year: number; month: number; day: number; ambiguousDm: boolean } | null => {
        if (!text) return null;

        // 1. Named month: "3 Des 2026" / "03 Desember 2026" / "03-Des-26"
        const dmyNamed =
          /\b(\d{1,2})[\s./-]+([a-zA-Z]{3,10})\.?[\s,./-]+(\d{2,4})\b/.exec(text);
        if (dmyNamed) {
          const d = Number(dmyNamed[1]);
          const m = MONTH_MAP[dmyNamed[2].toLowerCase()];
          const y = normalizeYear(Number(dmyNamed[3]));
          if (m && isValidCalendarDate(y, m, d)) {
            return { year: y, month: m, day: d, ambiguousDm: false };
          }
        }

        // 2. Named month: "Dec 3, 2026" / "Desember 03 2026"
        const mdyNamed =
          /\b([a-zA-Z]{3,10})\.?\s+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{2,4})\b/.exec(
            text,
          );
        if (mdyNamed) {
          const m = MONTH_MAP[mdyNamed[1].toLowerCase()];
          const d = Number(mdyNamed[2]);
          const y = normalizeYear(Number(mdyNamed[3]));
          if (m && isValidCalendarDate(y, m, d)) {
            return { year: y, month: m, day: d, ambiguousDm: false };
          }
        }

        // 3. Year-first numeric: "2026-12-03" / "2026/12/03" / "2026.12.03"
        const ymdNumeric = /\b(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\b/.exec(text);
        if (ymdNumeric) {
          const y = Number(ymdNumeric[1]);
          const m = Number(ymdNumeric[2]);
          const d = Number(ymdNumeric[3]);
          if (isValidCalendarDate(y, m, d)) {
            return { year: y, month: m, day: d, ambiguousDm: false };
          }
        }

        // 4. Day/Month/Year numeric (Indonesian standard): "03/12/2026" / "3-12-26" / "03.12.2026"
        const dmyNumeric = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/.exec(text);
        if (dmyNumeric) {
          const first = Number(dmyNumeric[1]);
          const second = Number(dmyNumeric[2]);
          const y = normalizeYear(Number(dmyNumeric[3]));
          if (isValidCalendarDate(y, second, first)) {
            return {
              year: y,
              month: second,
              day: first,
              ambiguousDm: first <= 12 && second <= 12 && first !== second,
            };
          }
          if (isValidCalendarDate(y, first, second)) {
            return { year: y, month: first, day: second, ambiguousDm: false };
          }
        }

        // 5. Named month without year: "3 Des" / "03 Desember" (e.g., status bar or mosque clock)
        const dmNamedNoYear = /\b(\d{1,2})\s+([a-zA-Z]{3,10})\b/.exec(text);
        if (dmNamedNoYear) {
          const d = Number(dmNamedNoYear[1]);
          const m = MONTH_MAP[dmNamedNoYear[2].toLowerCase()];
          if (m) {
            const currentYear = new Date().getFullYear();
            const candidateYears = [currentYear, currentYear - 1, currentYear + 1];
            if (weekdayIdx !== null) {
              const matchedYear = candidateYears.find(
                (cy) =>
                  isValidCalendarDate(cy, m, d) &&
                  new Date(Date.UTC(cy, m - 1, d)).getUTCDay() === weekdayIdx,
              );
              if (matchedYear) {
                return { year: matchedYear, month: m, day: d, ambiguousDm: false };
              }
            }
            if (isValidCalendarDate(currentYear, m, d)) {
              return { year: currentYear, month: m, day: d, ambiguousDm: false };
            }
          }
        }

        return null;
      };

      // Priority 1: Deterministic parse directly from printed rawDateText / rawTimestampText
      const parsedFromRaw =
        parseDateFromRawString(rawDateText) ??
        parseDateFromRawString(rawTimestampText);

      let year = parsedFromRaw?.year ?? 0;
      let month = parsedFromRaw?.month ?? 0;
      let day = parsedFromRaw?.day ?? 0;
      let canSwapByWeekday = parsedFromRaw ? parsedFromRaw.ambiguousDm : true;

      // Priority 2: Numeric day/month/year fields from Gemini
      if (!isValidCalendarDate(year, month, day)) {
        year = normalizeYear(
          typeof extracted.year === 'number' ? Math.trunc(extracted.year) : 0,
        );
        month = typeof extracted.month === 'number' ? Math.trunc(extracted.month) : 0;
        day = typeof extracted.day === 'number' ? Math.trunc(extracted.day) : 0;
        canSwapByWeekday = true;
      }

      // Priority 3: Fallback parse from extracted.date ISO string
      if (!isValidCalendarDate(year, month, day) && typeof extracted.date === 'string') {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(extracted.date.trim());
        if (m) {
          year = Number(m[1]);
          month = Number(m[2]);
          day = Number(m[3]);
          canSwapByWeekday = true;
        }
      }

      // Cross-verify against printed dayOfWeek if ambiguous DD/MM vs MM/DD
      if (
        canSwapByWeekday &&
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

      const parseTimeToHHMM = (raw: string): string => {
        if (!raw) return '';
        // Strip timezone offsets (GMT+07.00, UTC+07:00), GPS coords (-7.767120, 110.418730),
        // and date patterns so they are never misread as the photo's time
        const sanitized = raw
          .replace(/\b(?:gmt|utc)\s*[+-]\s*\d{1,2}(?:[:.]\d{2})?\b/gi, ' ')
          .replace(/-?\d{1,3}\.\d{3,}/g, ' ')
          .replace(/\b20\d{2}[./-]\d{1,2}[./-]\d{1,2}\b/g, ' ')
          .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, ' ')
          .trim();
        const colonMatch =
          /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\b/i.exec(sanitized);
        const dotMatch =
          colonMatch ??
          /\b(\d{1,2})\.(\d{2})(?:\.\d{2})?(?!\.\d{4})\s*(am|pm|wib|wita|wit)?\b/i.exec(
            sanitized,
          );
        if (!dotMatch) return '';
        let hh = Number(dotMatch[1]);
        const mm = Number(dotMatch[2]);
        const meridiem = dotMatch[3]?.toLowerCase();
        if (mm < 0 || mm > 59) return '';
        if (meridiem === 'pm' && hh >= 1 && hh <= 11) {
          hh += 12;
        } else if (meridiem === 'am' && hh === 12) {
          hh = 0;
        }
        if (hh < 0 || hh > 23) return '';
        return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      };

      const cleanTime =
        parseTimeToHHMM(typeof extracted.time === 'string' ? extracted.time : '') ||
        parseTimeToHHMM(rawTimestampText);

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
        foundTimestamp: Boolean(cleanDate || cleanTime),
        date: cleanDate,
        time: cleanTime,
        rawTimestampText: rawTimestampText || rawDateText,
        confidence,
        notes:
          typeof extracted.notes === 'string' && extracted.notes.trim()
            ? extracted.notes.trim()
            : cleanDate || cleanTime
              ? 'Tanggal dan jam berhasil dibaca dari foto.'
              : 'Tidak ditemukan stempel tanggal/jam pada gambar.',
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Gagal menganalisis gambar.');
      res.status(formatted.status).json({ error: formatted.message });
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

      const response = await generateVisionWithFallback(
        ai,
        {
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
        {
          temperature: 0,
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
      );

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
        'photo_url',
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

      // Standard Google Forms submission metadata for reliable direct /formResponse POST
      formParams.set('fvv', '1');
      formParams.set('pageHistory', '0');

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

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: { server: httpServer },
      },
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
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`CatatSholat server running on http://0.0.0.0:${port}`);
  });
}

createApp();
