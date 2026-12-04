import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';

interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

declare const __FIREBASE_WEB_CONFIG__: FirebaseWebConfig | null | undefined;

export const SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Keep access token strictly in memory (never in localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedFolderId: string | null = null;
let cachedAuth: Auth | null = null;
let authInstancePromise: Promise<Auth> | null = null;

function readInlineFirebaseConfig(): FirebaseWebConfig | null {
  try {
    if (
      typeof __FIREBASE_WEB_CONFIG__ !== 'undefined' &&
      __FIREBASE_WEB_CONFIG__ &&
      __FIREBASE_WEB_CONFIG__.apiKey &&
      __FIREBASE_WEB_CONFIG__.authDomain &&
      __FIREBASE_WEB_CONFIG__.projectId
    ) {
      return __FIREBASE_WEB_CONFIG__;
    }
  } catch {
    // Ignore when __FIREBASE_WEB_CONFIG__ is not defined
  }

  const env = import.meta.env as Record<string, string | undefined>;
  if (
    env.VITE_FIREBASE_API_KEY &&
    env.VITE_FIREBASE_AUTH_DOMAIN &&
    env.VITE_FIREBASE_PROJECT_ID
  ) {
    return {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID || '',
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    };
  }

  return null;
}

function getSyncFirebaseAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const inlineCfg = readInlineFirebaseConfig();
  if (!inlineCfg) return null;
  const app = getApps().length > 0 ? getApp() : initializeApp(inlineCfg);
  cachedAuth = getAuth(app);
  return cachedAuth;
}

// Eagerly initialize Firebase Auth on module load so signInWithPopup runs
// synchronously inside the user's click/tap gesture without popup blocking.
try {
  getSyncFirebaseAuth();
} catch {
  // Will retry cleanly via getFirebaseAuthInstance()
}

async function getFirebaseAuthInstance(): Promise<Auth> {
  const syncAuth = getSyncFirebaseAuth();
  if (syncAuth) return syncAuth;
  if (authInstancePromise) return authInstancePromise;

  authInstancePromise = (async () => {
    try {
      const res = await fetch('/api/auth-config', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'Konfigurasi login Google belum tersedia di hosting ini. Jika dijalankan di luar server utama, tambahkan variabel VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, dan VITE_FIREBASE_PROJECT_ID.',
        );
      }
      const data = (await res.json()) as {
        ok?: boolean;
        config?: FirebaseWebConfig;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.config) {
        throw new Error(
          data.error ||
            'Konfigurasi masuk Google belum tersedia di environment server.',
        );
      }
      const app = getApps().length > 0 ? getApp() : initializeApp(data.config);
      cachedAuth = getAuth(app);
      return cachedAuth;
    } catch (err) {
      // Never poison the cached promise on failure so the user can retry cleanly
      authInstancePromise = null;
      throw err;
    }
  })();

  return authInstancePromise;
}

function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const suffix = code ? ` (${code})` : '';

  switch (code) {
    case 'auth/popup-blocked':
      return `Popup login Google diblokir oleh browser. Izinkan popup untuk situs ini atau ketuk "Buka di Tab Baru" di bawah lalu login lagi.${suffix}`;
    case 'auth/popup-closed-by-user':
      return `Jendela login Google tertutup sebelum proses selesai. Jika Anda membuka aplikasi di dalam pratinjau/WebView, ketuk "Buka di Tab Baru" lalu coba login lagi.${suffix}`;
    case 'auth/cancelled-popup-request':
      return `Permintaan login sebelumnya dibatalkan. Silakan ketuk "Sign in with Google" sekali lagi.${suffix}`;
    case 'auth/unauthorized-domain': {
      const host =
        typeof window !== 'undefined' ? window.location.hostname : 'domain ini';
      return `Domain "${host}" belum diizinkan untuk login Google. Daftarkan domain ini di Firebase Console → Authentication → Settings → Authorized domains.${suffix}`;
    }
    case 'auth/operation-not-allowed':
      return `Provider Google Sign-In belum aktif di Firebase Console → Authentication → Sign-in method.${suffix}`;
    case 'auth/internal-error':
      return `Browser memblokir jendela/cookie pihak ketiga saat login Google. Ketuk "Buka di Tab Baru" atau gunakan Chrome/Safari biasa (bukan mode penyamaran).${suffix}`;
    case 'auth/network-request-failed':
      return `Koneksi internet terputus saat login Google. Periksa jaringan Anda lalu coba lagi.${suffix}`;
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return `Mode browser ini tidak mendukung login Google (cookie/penyimpanan dibatasi). Buka aplikasi langsung di browser Chrome/Safari biasa.${suffix}`;
    default: {
      const base =
        error instanceof Error
          ? error.message
          : 'Gagal masuk dengan Google Drive. Silakan coba lagi.';
      return code && !base.includes(code) ? `${base}${suffix}` : base;
    }
  }
}

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
): () => void {
  let active = true;
  let unsubscribeAuth: (() => void) | null = null;

  const attachListener = (auth: Auth) => {
    if (!active) return;
    unsubscribeAuth = onAuthStateChanged(auth, (user: User | null) => {
      if (user) {
        if (cachedAccessToken) {
          onAuthSuccess?.(user, cachedAccessToken);
        } else if (!isSigningIn) {
          cachedAccessToken = null;
          cachedFolderId = null;
          onAuthFailure?.();
        }
      } else {
        cachedAccessToken = null;
        cachedFolderId = null;
        onAuthFailure?.();
      }
    });
  };

  const syncAuth = getSyncFirebaseAuth();
  if (syncAuth) {
    attachListener(syncAuth);
  } else {
    void getFirebaseAuthInstance()
      .then((auth) => attachListener(auth))
      .catch(() => {
        if (active) {
          onAuthFailure?.();
        }
      });
  }

  return () => {
    active = false;
    unsubscribeAuth?.();
  };
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  // Always use synchronous cachedAuth when available so signInWithPopup executes
  // directly inside the click/tap gesture (preventing browser popup blockers).
  let auth = getSyncFirebaseAuth();
  if (!auth) {
    auth = await getFirebaseAuthInstance();
  }

  try {
    isSigningIn = true;
    const result = await signInWithPopup(
      auth,
      provider,
      browserPopupRedirectResolver,
    );
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Izin akses Google Drive belum diberikan. Silakan login ulang dan pastikan izin Google Drive dicentang.',
      );
    }
    cachedAccessToken = credential.accessToken;
    cachedFolderId = null;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err: unknown) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleDrive(): Promise<void> {
  try {
    const auth = getSyncFirebaseAuth() ?? (await getFirebaseAuthInstance());
    await auth.signOut();
  } finally {
    cachedAccessToken = null;
    cachedFolderId = null;
  }
}

export class DriveAuthExpiredError extends Error {
  constructor() {
    super('Sesi Google Drive sudah berakhir. Silakan masuk Google kembali.');
    this.name = 'DriveAuthExpiredError';
  }
}

async function ensureAppFolderId(accessToken: string): Promise<string | null> {
  if (cachedFolderId) return cachedFolderId;

  const query = encodeURIComponent(
    "mimeType='application/vnd.google-apps.folder' and name='CatatSholat' and trashed=false",
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (searchRes.status === 401) {
    cachedAccessToken = null;
    cachedFolderId = null;
    throw new DriveAuthExpiredError();
  }

  if (searchRes.ok) {
    const searchData = (await searchRes.json()) as {
      files?: Array<{ id?: string }>;
    };
    const existingId = searchData.files?.[0]?.id;
    if (existingId) {
      cachedFolderId = existingId;
      return existingId;
    }
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'CatatSholat',
        mimeType: 'application/vnd.google-apps.folder',
      }),
    },
  );

  if (createRes.status === 401) {
    cachedAccessToken = null;
    cachedFolderId = null;
    throw new DriveAuthExpiredError();
  }

  if (createRes.ok) {
    const created = (await createRes.json()) as { id?: string };
    if (created.id) {
      cachedFolderId = created.id;
      return created.id;
    }
  }

  return null;
}

function buildDriveFileName(
  originalName: string,
  options?: { date?: string; time?: string; prayer?: string },
): string {
  const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(originalName);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const parts: string[] = [];
  if (options?.date) parts.push(options.date);
  if (options?.time) parts.push(options.time.replace(':', '-'));
  if (options?.prayer) parts.push(options.prayer);
  if (parts.length > 0) {
    return `Sholat_${parts.join('_')}.${ext}`;
  }
  return originalName || `Sholat_${Date.now()}.${ext}`;
}

export async function uploadPhotoToGoogleDrive(
  file: File,
  options?: { date?: string; time?: string; prayer?: string },
): Promise<{
  fileId: string;
  fileName: string;
  webViewLink: string;
}> {
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new DriveAuthExpiredError();
  }

  const folderId = await ensureAppFolderId(accessToken);
  const uploadName = buildDriveFileName(file.name, options);
  const metadata: Record<string, unknown> = {
    name: uploadName,
    mimeType: file.type || 'image/jpeg',
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = `catatsholat_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadataPart =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${file.type || 'image/jpeg'}\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;

  const bodyBlob = new Blob([metadataPart, file, closingPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const uploadRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: bodyBlob,
    },
  );

  if (uploadRes.status === 401) {
    cachedAccessToken = null;
    cachedFolderId = null;
    throw new DriveAuthExpiredError();
  }

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(
      `Gagal mengunggah foto ke Google Drive (${uploadRes.status}): ${errText.slice(0, 140)}`,
    );
  }

  const uploaded = (await uploadRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };

  if (!uploaded.id) {
    throw new Error('Google Drive tidak mengembalikan ID file.');
  }

  // Make link readable so reviewers opening the Google Form spreadsheet can view the photo
  try {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploaded.id)}/permissions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
        }),
      },
    );
  } catch {
    // Domain policies may restrict public sharing; webViewLink still works for authorized users
  }

  const webViewLink =
    uploaded.webViewLink ||
    `https://drive.google.com/file/d/${uploaded.id}/view`;

  return {
    fileId: uploaded.id,
    fileName: uploaded.name || uploadName,
    webViewLink,
  };
}
