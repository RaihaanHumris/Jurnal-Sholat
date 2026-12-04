import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import type {
  FormConfig,
  FormFieldMapping,
  HistoryRecord,
  PrayerName,
  PrayerWindow,
} from '../types/app.ts';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

declare const __FIREBASE_WEB_CONFIG__: FirebaseWebConfig | null | undefined;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let initPromise: Promise<{ app: FirebaseApp; auth: Auth; db: Firestore }> | null =
  null;
let hasTestedConnection = false;

const appletConfigModules = import.meta.glob<Record<string, unknown>>(
  '../../firebase-applet-config.json',
  { eager: true, import: 'default' },
);

export function readInlineFirebaseConfig(): FirebaseWebConfig | null {
  try {
    const fileCfg = Object.values(appletConfigModules)[0];
    if (
      fileCfg &&
      typeof fileCfg.apiKey === 'string' &&
      typeof fileCfg.authDomain === 'string' &&
      typeof fileCfg.projectId === 'string' &&
      fileCfg.apiKey &&
      fileCfg.authDomain &&
      fileCfg.projectId
    ) {
      return {
        apiKey: fileCfg.apiKey,
        authDomain: fileCfg.authDomain,
        projectId: fileCfg.projectId,
        appId: typeof fileCfg.appId === 'string' ? fileCfg.appId : '',
        storageBucket:
          typeof fileCfg.storageBucket === 'string' ? fileCfg.storageBucket : '',
        messagingSenderId:
          typeof fileCfg.messagingSenderId === 'string'
            ? fileCfg.messagingSenderId
            : '',
        firestoreDatabaseId:
          typeof fileCfg.firestoreDatabaseId === 'string'
            ? fileCfg.firestoreDatabaseId
            : '',
      };
    }
  } catch {
    // Ignore when firebase-applet-config.json is absent
  }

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
      firestoreDatabaseId: env.VITE_FIREBASE_DATABASE_ID || '',
    };
  }

  return null;
}

function initializeFirebaseServices(cfg: FirebaseWebConfig): {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
} {
  const app =
    cachedApp ?? (getApps().length > 0 ? getApp() : initializeApp(cfg));
  const auth = cachedAuth ?? getAuth(app);
  const db =
    cachedDb ??
    (cfg.firestoreDatabaseId
      ? getFirestore(app, cfg.firestoreDatabaseId)
      : getFirestore(app));

  cachedApp = app;
  cachedAuth = auth;
  cachedDb = db;

  if (!hasTestedConnection) {
    hasTestedConnection = true;
    void testConnection(db);
  }

  return { app, auth, db };
}

async function testConnection(db: Firestore): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error(
        'Please check your Firebase configuration. Firestore client is offline.',
      );
    }
  }
}

export function getSyncFirebaseServices(): {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
} | null {
  if (cachedApp && cachedAuth && cachedDb) {
    return { app: cachedApp, auth: cachedAuth, db: cachedDb };
  }
  const inlineCfg = readInlineFirebaseConfig();
  if (!inlineCfg) return null;
  return initializeFirebaseServices(inlineCfg);
}

export function getSyncFirebaseAuth(): Auth | null {
  return getSyncFirebaseServices()?.auth ?? null;
}

export function getSyncFirestoreDb(): Firestore | null {
  return getSyncFirebaseServices()?.db ?? null;
}

// Eagerly initialize Firebase App, Auth, and Firestore on module load so
// signInWithPopup runs synchronously inside click/tap gestures and testConnection() runs on boot.
try {
  getSyncFirebaseServices();
} catch {
  // Retries cleanly via getFirebaseServices()
}

export async function getFirebaseServices(): Promise<{
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}> {
  const sync = getSyncFirebaseServices();
  if (sync) return sync;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const res = await fetch('/api/auth-config', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'Konfigurasi Firebase belum tersedia di hosting ini. Tambahkan variabel VITE_FIREBASE_* atau jalankan lewat server aplikasi.',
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
            'Konfigurasi Firebase belum tersedia di environment server.',
        );
      }
      return initializeFirebaseServices(data.config);
    } catch (err) {
      initPromise = null;
      throw err;
    }
  })();

  return initPromise;
}

export async function getFirebaseAuthInstance(): Promise<Auth> {
  const { auth } = await getFirebaseServices();
  return auth;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const currentUser = cachedAuth?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function clampString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.slice(0, maxLen) : '';
}

function sanitizeDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `rec_${Date.now()}`;
}

const VALID_PRAYERS = new Set<PrayerName>([
  'Subuh',
  'Dzuhur',
  'Ashar',
  'Maghrib',
  'Isya',
]);

const VALID_METHODS = new Set<HistoryRecord['method']>([
  'auto_submit',
  'prefill_link',
  'local_log',
]);

const VALID_STATUSES = new Set<HistoryRecord['status']>([
  'submitted',
  'opened_prefill',
  'saved_local',
]);

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.emailVerified) return;
  const { db } = await getFirebaseServices();
  const profilePath = `users/${user.uid}`;
  const profileRef = doc(db, 'users', user.uid);

  const displayName = clampString(user.displayName || 'Pengguna CatatSholat', 120);
  const email = clampString(user.email || '', 200);

  let snap;
  try {
    snap = await getDoc(profileRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, profilePath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(profileRef, {
        ownerId: user.uid,
        displayName,
        email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, profilePath);
    }
  } else {
    const existingData = snap.data();
    if (
      existingData.displayName !== displayName ||
      existingData.email !== email
    ) {
      try {
        await updateDoc(profileRef, {
          displayName,
          email,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, profilePath);
      }
    }
  }
}

export async function loadCloudFormConfig(
  uid: string,
): Promise<FormConfig | null> {
  const { db } = await getFirebaseServices();
  const configPath = `users/${uid}/configs/default`;
  const configRef = doc(db, 'users', uid, 'configs', 'default');

  try {
    const snap = await getDoc(configRef);
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      formUrl: clampString(data.formUrl, 2048),
      formTitle: clampString(data.formTitle, 200),
      requiresLogin: Boolean(data.requiresLogin),
      hasFileUpload: Boolean(data.hasFileUpload),
      autoSubmitOnUpload: Boolean(data.autoSubmitOnUpload),
      fields: Array.isArray(data.fields)
        ? (data.fields.slice(0, 50) as FormFieldMapping[])
        : [],
      prayerWindows: Array.isArray(data.prayerWindows)
        ? (data.prayerWindows.slice(0, 10) as PrayerWindow[])
        : [],
      ...(typeof data.lastInspectedAt === 'string' && data.lastInspectedAt
        ? { lastInspectedAt: data.lastInspectedAt }
        : {}),
      ...(typeof data.prefillSourceUrl === 'string' && data.prefillSourceUrl
        ? { prefillSourceUrl: data.prefillSourceUrl }
        : {}),
      ...(typeof data.fieldsLocked === 'boolean'
        ? { fieldsLocked: data.fieldsLocked }
        : {}),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, configPath);
  }
}

function buildSanitizedConfigFields(config: FormConfig) {
  const sanitizedFields = (config.fields ?? []).slice(0, 50).map((f) => ({
    id: clampString(f.id, 128),
    entryId: clampString(f.entryId, 128),
    label: clampString(f.label, 200),
    fieldType: clampString(f.fieldType, 32),
    role: clampString(f.role, 32),
    required: Boolean(f.required),
    options: Array.isArray(f.options)
      ? f.options.slice(0, 50).map((opt) => clampString(opt, 120))
      : [],
    ...(f.dateFormat ? { dateFormat: clampString(f.dateFormat, 32) } : {}),
    ...(f.timeFormat ? { timeFormat: clampString(f.timeFormat, 32) } : {}),
    ...(typeof f.staticValue === 'string'
      ? { staticValue: clampString(f.staticValue, 500) }
      : {}),
  }));

  const sanitizedWindows = (config.prayerWindows ?? []).slice(0, 10).map((w) => ({
    name: clampString(w.name, 20),
    start: clampString(w.start, 10),
    end: clampString(w.end, 10),
    formOptionLabel: clampString(w.formOptionLabel, 120),
  }));

  const base: Record<string, unknown> = {
    formUrl: clampString(config.formUrl, 2048),
    formTitle: clampString(config.formTitle, 200),
    requiresLogin: Boolean(config.requiresLogin),
    hasFileUpload: Boolean(config.hasFileUpload),
    autoSubmitOnUpload: Boolean(config.autoSubmitOnUpload),
    fields: sanitizedFields,
    prayerWindows: sanitizedWindows,
  };

  if (config.lastInspectedAt) {
    base.lastInspectedAt = clampString(config.lastInspectedAt, 64);
  }
  if (config.prefillSourceUrl) {
    base.prefillSourceUrl = clampString(config.prefillSourceUrl, 4096);
  }
  if (typeof config.fieldsLocked === 'boolean') {
    base.fieldsLocked = config.fieldsLocked;
  }

  return base;
}

export async function saveCloudFormConfig(
  user: User,
  config: FormConfig,
): Promise<void> {
  if (!user.emailVerified) return;
  await ensureUserProfile(user);

  const { db } = await getFirebaseServices();
  const configPath = `users/${user.uid}/configs/default`;
  const configRef = doc(db, 'users', user.uid, 'configs', 'default');

  const payload = buildSanitizedConfigFields(config);

  let snap;
  try {
    snap = await getDoc(configRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, configPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(configRef, {
        ownerId: user.uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, configPath);
    }
  } else {
    try {
      await updateDoc(configRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, configPath);
    }
  }
}

export async function addCloudHistoryRecord(
  user: User,
  record: HistoryRecord,
): Promise<void> {
  if (!user.emailVerified) return;
  await ensureUserProfile(user);

  const { db } = await getFirebaseServices();
  const safeId = sanitizeDocId(record.id);
  const recordPath = `users/${user.uid}/history/${safeId}`;
  const recordRef = doc(db, 'users', user.uid, 'history', safeId);

  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(record.date) ? record.date : '';
  const safeTime = /^\d{2}:\d{2}$/.test(record.time) ? record.time : '';
  const safePrayer: PrayerName = VALID_PRAYERS.has(record.prayer)
    ? record.prayer
    : 'Dzuhur';
  const safeMethod: HistoryRecord['method'] = VALID_METHODS.has(record.method)
    ? record.method
    : 'local_log';
  const safeStatus: HistoryRecord['status'] = VALID_STATUSES.has(record.status)
    ? record.status
    : 'saved_local';

  const payload: Record<string, unknown> = {
    ownerId: user.uid,
    fileName: clampString(record.fileName || 'foto.jpg', 255),
    date: safeDate,
    time: safeTime,
    prayer: safePrayer,
    method: safeMethod,
    status: safeStatus,
    prefillUrl: clampString(record.prefillUrl || '', 4096),
    formTitle: clampString(record.formTitle || 'Catatan Sholat', 200),
    recordedAt: clampString(record.createdAt || new Date().toISOString(), 64),
    createdAt: serverTimestamp(),
  };

  if (record.driveFileUrl) {
    payload.driveFileUrl = clampString(record.driveFileUrl, 2048);
  }

  try {
    await setDoc(recordRef, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, recordPath);
  }
}

export async function deleteCloudHistoryRecord(
  user: User,
  recordId: string,
): Promise<void> {
  if (!user.emailVerified) return;
  const { db } = await getFirebaseServices();
  const safeId = sanitizeDocId(recordId);
  const recordPath = `users/${user.uid}/history/${safeId}`;
  const recordRef = doc(db, 'users', user.uid, 'history', safeId);

  try {
    await deleteDoc(recordRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, recordPath);
  }
}

export function subscribeCloudHistory(
  uid: string,
  onRecords: (records: HistoryRecord[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  let active = true;
  let unsub: (() => void) | null = null;
  const listPath = `users/${uid}/history`;

  void getFirebaseServices()
    .then(({ db }) => {
      if (!active) return;
      const q = query(
        collection(db, 'users', uid, 'history'),
        where('ownerId', '==', uid),
        limit(200),
      );
      unsub = onSnapshot(
        q,
        (snapshot) => {
          const items: HistoryRecord[] = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              fileName: clampString(data.fileName, 255),
              date: clampString(data.date, 20),
              time: clampString(data.time, 10),
              prayer: VALID_PRAYERS.has(data.prayer as PrayerName)
                ? (data.prayer as PrayerName)
                : 'Dzuhur',
              method: VALID_METHODS.has(data.method as HistoryRecord['method'])
                ? (data.method as HistoryRecord['method'])
                : 'local_log',
              status: VALID_STATUSES.has(data.status as HistoryRecord['status'])
                ? (data.status as HistoryRecord['status'])
                : 'saved_local',
              prefillUrl: clampString(data.prefillUrl, 4096),
              ...(typeof data.driveFileUrl === 'string' && data.driveFileUrl
                ? { driveFileUrl: data.driveFileUrl }
                : {}),
              formTitle: clampString(data.formTitle, 200),
              createdAt: clampString(data.recordedAt, 64),
            };
          });
          items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          onRecords(items);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, listPath);
          } catch (wrapped) {
            onError?.(wrapped);
          }
        },
      );
    })
    .catch((err) => {
      onError?.(err);
    });

  return () => {
    active = false;
    unsub?.();
  };
}
