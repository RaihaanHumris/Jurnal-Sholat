import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Clock,
  History,
  Settings2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { FormConfig, HistoryRecord, PhotoQueueItem } from './types/app.ts';
import {
  buildSubmissionPayload,
  normalizeGoogleFormUrl,
} from './lib/googleForm.ts';
import {
  DriveAuthExpiredError,
  getDriveAccessToken,
  initDriveAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadPhotoToGoogleDrive,
} from './lib/googleDriveAuth.ts';
import {
  addCloudHistoryRecord,
  deleteCloudHistoryRecord,
  ensureUserProfile,
  loadCloudFormConfig,
  saveCloudFormConfig,
  subscribeCloudHistory,
} from './lib/firebase.ts';
import { analyzePrayerPhoto } from './lib/photoExtractor.ts';
import { detectPrayerFromTime } from './lib/prayerTime.ts';
import {
  fetchServerFormConfig,
  loadCachedFormConfig,
  loadFormConfig,
  loadHistory,
  readConfigFromUrlHash,
  saveFormConfig,
  saveHistory,
  saveServerFormConfig,
} from './lib/storage.ts';
import { PhotoWorkspace } from './components/PhotoWorkspace.tsx';
import { FormConfigView } from './components/FormConfigView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';

type NavTab = 'upload' | 'config' | 'history';

const TAB_TITLES: Record<NavTab, string> = {
  upload: 'Input Foto',
  config: 'Atur Form',
  history: 'Riwayat',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('upload');

  const [config, setConfig] = useState<FormConfig>(() => loadFormConfig());
  const [history, setHistory] = useState<HistoryRecord[]>(() => loadHistory());
  const [queue, setQueue] = useState<PhotoQueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Firebase Auth & Google Drive state (Drive access token stays in memory inside googleDriveAuth.ts)
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [isDriveLoggingIn, setIsDriveLoggingIn] = useState(false);
  const [driveAuthError, setDriveAuthError] = useState<string | null>(null);

  // Keep raw File references by item id so user can click "Pindai Ulang" or upload to Drive
  const filesMapRef = useRef<Map<string, File>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const configRef = useRef<FormConfig>(config);
  const queueRef = useRef<PhotoQueueItem[]>(queue);
  const firebaseUserRef = useRef<User | null>(null);
  const hasHydratedServerConfigRef = useRef(false);
  const serverSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (user) => {
        setDriveUser(user);
        setDriveConnected(true);
        setDriveAuthError(null);
      },
      () => {
        setDriveUser(null);
        setDriveConnected(false);
      },
      (user) => {
        firebaseUserRef.current = user;
        setFirebaseUser(user);
      },
    );
    return unsubscribe;
  }, []);

  // Sync Link Tetap, Kolom Tetap, and Riwayat with Cloud Firestore when signed in
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return;
    let cancelled = false;
    let unsubscribeHistory: (() => void) | null = null;

    void (async () => {
      try {
        await ensureUserProfile(firebaseUser);
        if (cancelled) return;

        const cloudConfig = await loadCloudFormConfig(firebaseUser.uid);
        if (cancelled) return;
        if (
          cloudConfig &&
          (cloudConfig.formUrl.trim() || cloudConfig.fields.length > 0)
        ) {
          configRef.current = cloudConfig;
          saveFormConfig(cloudConfig);
          setConfig(cloudConfig);
          void saveServerFormConfig(cloudConfig);
        } else if (
          configRef.current.formUrl.trim() ||
          configRef.current.fields.length > 0
        ) {
          void saveCloudFormConfig(firebaseUser, configRef.current).catch(
            (err) => console.error('Cloud config sync error:', err),
          );
        }

        if (cancelled) return;
        unsubscribeHistory = subscribeCloudHistory(
          firebaseUser.uid,
          (cloudRecords) => {
            if (cancelled) return;
            setHistory((prev) => {
              const merged = new Map<string, HistoryRecord>();
              for (const rec of cloudRecords) merged.set(rec.id, rec);
              for (const rec of prev) {
                if (!merged.has(rec.id)) merged.set(rec.id, rec);
              }
              return Array.from(merged.values()).sort((a, b) =>
                b.createdAt.localeCompare(a.createdAt),
              );
            });
          },
          (err) => {
            console.error('Cloud history sync error:', err);
          },
        );
      } catch (err) {
        console.error('Firebase sync initialization error:', err);
      }
    })();

    return () => {
      cancelled = true;
      unsubscribeHistory?.();
    };
  }, [firebaseUser]);

  // Hydrate fixed Google Form config from URL hash, server, or CacheStorage
  // so Link Tetap & Kolom Tetap stay identical between Web and Installed Home-Screen App
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const hashConfig = readConfigFromUrlHash();
      if (hashConfig && (hashConfig.formUrl.trim() || hashConfig.fields.length > 0)) {
        configRef.current = hashConfig;
        saveFormConfig(hashConfig);
        setConfig(hashConfig);
        void saveServerFormConfig(hashConfig);
        hasHydratedServerConfigRef.current = true;
        return;
      }

      const serverConfig = await fetchServerFormConfig();
      if (cancelled) return;
      if (serverConfig && (serverConfig.formUrl.trim() || serverConfig.fields.length > 0)) {
        configRef.current = serverConfig;
        saveFormConfig(serverConfig);
        setConfig(serverConfig);
      } else if (configRef.current.formUrl.trim() || configRef.current.fields.length > 0) {
        saveFormConfig(configRef.current);
        void saveServerFormConfig(configRef.current);
      } else {
        const cachedConfig = await loadCachedFormConfig();
        if (!cancelled && cachedConfig) {
          configRef.current = cachedConfig;
          saveFormConfig(cachedConfig);
          setConfig(cachedConfig);
        }
      }
      hasHydratedServerConfigRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    configRef.current = config;
    saveFormConfig(config);
    if (!hasHydratedServerConfigRef.current) return;
    if (serverSyncTimerRef.current) {
      window.clearTimeout(serverSyncTimerRef.current);
    }
    serverSyncTimerRef.current = window.setTimeout(() => {
      void saveServerFormConfig(configRef.current);
      if (firebaseUserRef.current?.emailVerified) {
        void saveCloudFormConfig(
          firebaseUserRef.current,
          configRef.current,
        ).catch((err) => console.error('Cloud config save error:', err));
      }
    }, 300);
    return () => {
      if (serverSyncTimerRef.current) {
        window.clearTimeout(serverSyncTimerRef.current);
      }
    };
  }, [config]);

  const handlePersistFixedConfig = useCallback(
    async (next: FormConfig): Promise<boolean> => {
      configRef.current = next;
      setConfig(next);
      saveFormConfig(next);
      hasHydratedServerConfigRef.current = true;
      const serverOk = await saveServerFormConfig(next);
      if (firebaseUserRef.current?.emailVerified) {
        try {
          await saveCloudFormConfig(firebaseUserRef.current, next);
          return true;
        } catch (err) {
          console.error('Cloud config save error:', err);
        }
      }
      return serverOk;
    },
    [],
  );

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    saveHistory(history);
  }, [history]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const appendHistory = useCallback((record: HistoryRecord) => {
    setHistory((prev) => [record, ...prev]);
    if (firebaseUserRef.current?.emailVerified) {
      void addCloudHistoryRecord(firebaseUserRef.current, record).catch((err) =>
        console.error('Cloud history save error:', err),
      );
    }
  }, []);

  const updateItem = useCallback(
    (id: string, patch: Partial<PhotoQueueItem>) => {
      setQueue((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const submitItemWithSnapshot = useCallback(
    async (item: PhotoQueueItem) => {
      const currentConfig = configRef.current;
      const { postEntries, prefillUrl } = buildSubmissionPayload(
        currentConfig,
        item,
      );

      if (Object.keys(postEntries).length === 0) {
        updateItem(item.id, {
          status: 'error',
          prefillUrl,
          errorMessage:
            'Belum ada kolom Google Form (entry.ID) yang dipetakan. Atur dulu di tab Atur Form.',
        });
        return;
      }

      updateItem(item.id, {
        status: 'submitting',
        prefillUrl,
        errorMessage: undefined,
      });

      try {
        const res = await fetch('/api/form/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            formUrl: currentConfig.formUrl,
            entries: postEntries,
          }),
        });

        const contentType = res.headers.get('content-type') ?? '';
        // If hosted statically without Express backend (HTTP 404 / HTML), fall back to direct Google Form no-cors POST
        if (!contentType.includes('application/json')) {
          const normalized = normalizeGoogleFormUrl(currentConfig.formUrl);
          if (
            normalized.valid &&
            normalized.responseUrl &&
            !currentConfig.requiresLogin &&
            !currentConfig.hasFileUpload
          ) {
            const bodyParams = new URLSearchParams();
            for (const [k, v] of Object.entries(postEntries)) {
              bodyParams.append(k, v);
            }
            bodyParams.append('fvv', '1');
            bodyParams.append('pageHistory', '0');

            await fetch(normalized.responseUrl, {
              method: 'POST',
              mode: 'no-cors',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              },
              body: bodyParams.toString(),
            });

            const submittedAt = new Date().toISOString();
            updateItem(item.id, {
              status: 'submitted',
              prefillUrl,
              submittedAt,
              errorMessage: undefined,
            });
            appendHistory({
              id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fileName: item.fileName,
              date: item.date,
              time: item.time,
              prayer: item.prayer,
              method: 'auto_submit',
              status: 'submitted',
              prefillUrl,
              driveFileUrl: item.driveFileUrl,
              formTitle: currentConfig.formTitle,
              createdAt: submittedAt,
            });
            return;
          }

          updateItem(item.id, {
            status: 'needs_login',
            prefillUrl,
            errorMessage:
              'Gunakan tombol "Buka Form Terisi" agar semua kolom langsung terisi di Google Form.',
          });
          return;
        }

        const data = (await res.json()) as {
          ok?: boolean;
          submitted?: boolean;
          requiresLogin?: boolean;
          message?: string;
          error?: string;
        };

        if (res.ok && data.ok && data.submitted) {
          const submittedAt = new Date().toISOString();
          updateItem(item.id, {
            status: 'submitted',
            prefillUrl,
            submittedAt,
            errorMessage: undefined,
          });
          setConfig((prev) =>
            prev.requiresLogin ? { ...prev, requiresLogin: false } : prev,
          );
          appendHistory({
            id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            fileName: item.fileName,
            date: item.date,
            time: item.time,
            prayer: item.prayer,
            method: 'auto_submit',
            status: 'submitted',
            prefillUrl,
            driveFileUrl: item.driveFileUrl,
            formTitle: currentConfig.formTitle,
            createdAt: submittedAt,
          });
          return;
        }

        if (data.requiresLogin) {
          setConfig((prev) =>
            prev.requiresLogin ? prev : { ...prev, requiresLogin: true },
          );
          updateItem(item.id, {
            status: 'needs_login',
            prefillUrl,
            errorMessage:
              data.message ||
              'Google Form ini mewajibkan login Google. Ketuk "Buka Form Terisi" agar semua kolom langsung terisi di akun Google Anda.',
          });
          return;
        }

        updateItem(item.id, {
          status: 'error',
          prefillUrl,
          errorMessage:
            data.error ||
            data.message ||
            'Google Form menolak input. Periksa kecocokan Entry ID dan ejaan pilihan Waktu Sholat.',
        });
      } catch (err) {
        updateItem(item.id, {
          status: 'error',
          prefillUrl,
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Gagal mengirim data ke Google Form.',
        });
      }
    },
    [appendHistory, updateItem],
  );

  const uploadItemFileToDrive = useCallback(
    async (
      itemId: string,
      file: File,
      meta?: { date?: string; time?: string; prayer?: string },
    ): Promise<string | undefined> => {
      if (!getDriveAccessToken()) return undefined;
      updateItem(itemId, { driveStatus: 'uploading', driveError: undefined });
      try {
        const uploaded = await uploadPhotoToGoogleDrive(file, meta);
        updateItem(itemId, {
          driveStatus: 'uploaded',
          driveFileId: uploaded.fileId,
          driveFileUrl: uploaded.webViewLink,
          driveError: undefined,
        });
        return uploaded.webViewLink;
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          setDriveConnected(false);
          setDriveAuthError(err.message);
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Gagal mengunggah foto ke Google Drive.';
        updateItem(itemId, {
          driveStatus: 'error',
          driveError: message,
        });
        return undefined;
      }
    },
    [updateItem],
  );

  const handleDriveSignIn = useCallback(async () => {
    setIsDriveLoggingIn(true);
    setDriveAuthError(null);
    try {
      const { user } = await signInWithGoogleDrive();
      firebaseUserRef.current = user;
      setFirebaseUser(user);
      setDriveUser(user);
      setDriveConnected(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal masuk dengan Google Drive.';
      setDriveAuthError(msg);
    } finally {
      setIsDriveLoggingIn(false);
    }
  }, []);

  const handleDriveSignOut = useCallback(async () => {
    await signOutGoogleDrive();
    firebaseUserRef.current = null;
    setFirebaseUser(null);
    setDriveUser(null);
    setDriveConnected(false);
    setDriveAuthError(null);
  }, []);

  const handleUploadItemToDrive = useCallback(
    async (itemId: string) => {
      const file = filesMapRef.current.get(itemId);
      const item = queueRef.current.find((q) => q.id === itemId);
      if (!file || !item) return;
      await uploadItemFileToDrive(itemId, file, {
        date: item.date,
        time: item.time,
        prayer: item.prayer,
      });
    },
    [uploadItemFileToDrive],
  );

  const runAnalysisForItem = useCallback(
    async (
      itemId: string,
      file: File,
      options?: { initialSnapshot?: PhotoQueueItem; allowAutoInput?: boolean },
    ) => {
      updateItem(itemId, { status: 'analyzing', errorMessage: undefined });

      try {
        const result = await analyzePrayerPhoto(file);
        const currentConfig = configRef.current;

        const date = result.date;
        const time = result.time;
        const detected = time
          ? detectPrayerFromTime(time, currentConfig.prayerWindows)
          : { prayer: 'Dzuhur' as const, matchedExactWindow: true };

        const missingParts: string[] = [];
        if (!date) missingParts.push('tanggal');
        if (!time) missingParts.push('jam');

        const nextPatch: Partial<PhotoQueueItem> = {
          status: 'ready',
          date,
          time,
          prayer: detected.prayer,
          rawTimestampText: result.rawTimestampText,
          source: result.source,
          confidence: result.confidence,
          notes:
            !time || detected.matchedExactWindow
              ? result.notes
              : `${result.notes} Jam ${time} di luar rentang standar; silakan cek pilihan waktu sholat.`,
          errorMessage:
            missingParts.length > 0
              ? `Tidak menemukan ${missingParts.join(' & ')} di dalam foto. Silakan lengkapi manual atau ketuk Pindai Ulang.`
              : undefined,
        };

        updateItem(itemId, nextPatch);

        const baseItem =
          queueRef.current.find((q) => q.id === itemId) ??
          options?.initialSnapshot;

        // If Google Drive is connected and photo not yet uploaded, upload automatically first
        let driveFileUrl = baseItem?.driveFileUrl;
        if (!driveFileUrl && getDriveAccessToken()) {
          driveFileUrl = await uploadItemFileToDrive(itemId, file, {
            date,
            time,
            prayer: detected.prayer,
          });
        }

        const shouldAutoInput =
          (options?.allowAutoInput ?? true) &&
          currentConfig.autoSubmitOnUpload &&
          result.source !== 'none' &&
          Boolean(date && time);

        if (shouldAutoInput && baseItem) {
          const mergedItem: PhotoQueueItem = {
            ...baseItem,
            ...nextPatch,
            driveFileUrl,
          };
          const hasMapped =
            Boolean(currentConfig.formUrl.trim()) &&
            currentConfig.fields.some((f) => f.role !== 'ignore');

          if (hasMapped) {
            await submitItemWithSnapshot(mergedItem);
          } else {
            const savedAt = new Date().toISOString();
            updateItem(itemId, {
              status: 'submitted',
              submittedAt: savedAt,
              errorMessage: undefined,
            });
            appendHistory({
              id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              fileName: mergedItem.fileName,
              date: mergedItem.date,
              time: mergedItem.time,
              prayer: mergedItem.prayer,
              method: 'local_log',
              status: 'saved_local',
              prefillUrl: '',
              driveFileUrl,
              formTitle: currentConfig.formTitle || 'Catatan Sholat',
              createdAt: savedAt,
            });
          }
        }
      } catch (err) {
        updateItem(itemId, {
          status: 'error',
          source: 'none',
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Gagal menganalisis foto. Silakan isi tanggal & jam secara manual.',
        });
      }
    },
    [appendHistory, submitItemWithSnapshot, updateItem, uploadItemFileToDrive],
  );

  const handleFilesAdded = useCallback(
    (incoming: FileList | File[]) => {
      const files = Array.from(incoming).filter(
        (f) =>
          f.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(f.name),
      );
      if (files.length === 0) return;

      const created: PhotoQueueItem[] = files.map((file) => {
        const id = `photo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        filesMapRef.current.set(id, file);
        return {
          id,
          fileName: file.name || `foto-sholat-${Date.now()}.jpg`,
          previewUrl: URL.createObjectURL(file),
          mimeType: file.type || 'image/jpeg',
          fileSize: file.size,
          status: 'analyzing',
          date: '',
          time: '',
          prayer: 'Dzuhur',
          rawTimestampText: '',
          source: 'none',
          confidence: 'low',
          notes: '',
          customValues: {},
        };
      });

      setQueue((prev) => [...created, ...prev]);
      setSelectedId(created[0].id);
      setActiveTab('upload');

      for (const item of created) {
        const file = filesMapRef.current.get(item.id);
        if (file) {
          void runAnalysisForItem(item.id, file, {
            initialSnapshot: item,
            allowAutoInput: true,
          });
        }
      }
    },
    [runAnalysisForItem],
  );

  const handleReanalyzeItem = useCallback(
    (id: string) => {
      const file = filesMapRef.current.get(id);
      if (file) {
        void runAnalysisForItem(id, file, { allowAutoInput: false });
      }
    },
    [runAnalysisForItem],
  );

  const handleRemoveItem = useCallback((id: string) => {
    setQueue((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      filesMapRef.current.delete(id);
      const next = prev.filter((q) => q.id !== id);
      setSelectedId((cur) => (cur === id ? (next[0]?.id ?? null) : cur));
      return next;
    });
  }, []);

  const handleClearQueue = useCallback(() => {
    for (const item of queueRef.current) {
      URL.revokeObjectURL(item.previewUrl);
    }
    filesMapRef.current.clear();
    setQueue([]);
    setSelectedId(null);
  }, []);

  const handleClearSubmitted = useCallback(() => {
    setQueue((prev) => {
      const remaining: PhotoQueueItem[] = [];
      for (const item of prev) {
        if (item.status === 'submitted') {
          URL.revokeObjectURL(item.previewUrl);
          filesMapRef.current.delete(item.id);
        } else {
          remaining.push(item);
        }
      }
      setSelectedId((cur) => {
        if (cur && remaining.some((r) => r.id === cur)) return cur;
        return remaining[0]?.id ?? null;
      });
      return remaining;
    });
  }, []);

  const handleDeleteHistoryRecord = useCallback((id: string) => {
    setHistory((prev) => prev.filter((rec) => rec.id !== id));
    if (firebaseUserRef.current?.emailVerified) {
      void deleteCloudHistoryRecord(firebaseUserRef.current, id).catch((err) =>
        console.error('Cloud history delete error:', err),
      );
    }
  }, []);

  const handleClearFormSubmittedHistory = useCallback(() => {
    setHistory((prev) => {
      if (firebaseUserRef.current?.emailVerified) {
        const currentUser = firebaseUserRef.current;
        for (const rec of prev) {
          if (rec.method === 'auto_submit' || rec.method === 'prefill_link') {
            void deleteCloudHistoryRecord(currentUser, rec.id).catch((err) =>
              console.error('Cloud history delete error:', err),
            );
          }
        }
      }
      return prev.filter(
        (rec) => rec.method !== 'auto_submit' && rec.method !== 'prefill_link',
      );
    });
  }, []);

  const handleSubmitItem = useCallback(
    async (id: string) => {
      const item = queueRef.current.find((q) => q.id === id);
      if (!item) return;
      await submitItemWithSnapshot(item);
    },
    [submitItemWithSnapshot],
  );

  const handleSubmitAllReady = useCallback(async () => {
    const targets = queueRef.current.filter(
      (q) => q.status === 'ready' || q.status === 'error',
    );
    for (const item of targets) {
      await submitItemWithSnapshot(item);
    }
  }, [submitItemWithSnapshot]);

  const handleRecordPrefillOpen = useCallback(
    (item: PhotoQueueItem, prefillUrl: string) => {
      appendHistory({
        id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        fileName: item.fileName,
        date: item.date,
        time: item.time,
        prayer: item.prayer,
        method: 'prefill_link',
        status: 'opened_prefill',
        prefillUrl,
        driveFileUrl: item.driveFileUrl,
        formTitle: configRef.current.formTitle,
        createdAt: new Date().toISOString(),
      });
    },
    [appendHistory],
  );

  const handleSaveLocalItem = useCallback(
    (id: string) => {
      const item = queueRef.current.find((q) => q.id === id);
      if (!item) return;
      const savedAt = new Date().toISOString();
      updateItem(id, {
        status: 'submitted',
        submittedAt: savedAt,
        errorMessage: undefined,
      });
      appendHistory({
        id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        fileName: item.fileName,
        date: item.date,
        time: item.time,
        prayer: item.prayer,
        method: 'local_log',
        status: 'saved_local',
        prefillUrl: '',
        driveFileUrl: item.driveFileUrl,
        formTitle: configRef.current.formTitle || 'Catatan Sholat',
        createdAt: savedAt,
      });
    },
    [appendHistory, updateItem],
  );

  const mappedFieldCount = config.fields.filter(
    (f) => f.role !== 'ignore',
  ).length;

  const navItems: Array<{
    id: NavTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    {
      id: 'upload',
      label: 'Input Foto',
      mobileLabel: 'Foto',
      icon: Camera,
      count: queue.length || undefined,
    },
    {
      id: 'config',
      label: 'Atur Form',
      mobileLabel: 'Atur Form',
      icon: Settings2,
      count: mappedFieldCount || undefined,
    },
    {
      id: 'history',
      label: 'Riwayat Input',
      mobileLabel: 'Riwayat',
      icon: History,
      count: history.length || undefined,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Hidden Global Gallery File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFilesAdded(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Hidden Direct Phone Camera Input */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFilesAdded(e.target.files);
            e.target.value = '';
          }
        }}
      />

      <div className="flex min-h-screen">
        {/* Desktop Fixed Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block">
          <div className="sticky top-0 flex h-screen flex-col justify-between overflow-y-auto">
            <div>
              <div className="flex h-16 items-center border-b border-slate-200 px-5">
                <span className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap">
                  CatatSholat
                </span>
              </div>

              <nav className="space-y-1 p-3" aria-label="Navigasi utama">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`flex w-full min-h-[44px] items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-emerald-50 text-emerald-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        />
                        {item.label}
                      </span>
                      {item.count !== undefined && (
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>

              <div className="mx-3 mt-4 border-t border-slate-200 px-2 pt-4">
                <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Clock className="h-3.5 w-3.5 text-slate-400" />
                  Rentang Waktu Sholat
                </div>
                <dl className="space-y-1.5">
                  {config.prayerWindows.map((win) => (
                    <div
                      key={win.name}
                      className="flex items-center justify-between text-xs"
                    >
                      <dt className="text-slate-600">{win.name}</dt>
                      <dd className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {win.start}–{win.end}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-200 p-4 text-xs text-slate-500">
              <PWAInstallButton variant="sidebar" />
              <div>
                <p className="truncate font-medium text-slate-700">
                  {config.formTitle}
                </p>
                <p className="mt-0.5 tabular-nums">
                  {mappedFieldCount > 0
                    ? `${mappedFieldCount} kolom terhubung`
                    : 'Belum ada kolom terhubung'}
                </p>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Workspace Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Compact Sticky Top Bar (48px mobile / 64px desktop to stay well under 15% mobile sticky cap) */}
          <header className="sticky top-0 z-20 flex h-12 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-md sm:px-6 lg:h-16 lg:px-8">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="font-display font-bold tracking-tight text-slate-900 whitespace-nowrap lg:hidden">
                CatatSholat
              </span>
              <span className="hidden text-slate-400 lg:inline">
                CatatSholat
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="truncate font-semibold text-slate-900">
                {TAB_TITLES[activeTab]}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <PWAInstallButton variant="header" />
              <button
                type="button"
                onClick={() => {
                  setActiveTab('upload');
                  fileInputRef.current?.click();
                }}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:scale-[0.98] lg:min-h-[40px] lg:px-4"
              >
                <Upload className="h-3.5 w-3.5" />
                Unggah Foto
              </button>
            </div>
          </header>

          {/* Main Content Viewport (with bottom padding on mobile for fixed thumb tab bar) */}
          <main className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-4 pb-24 sm:px-6 sm:py-6 lg:px-8 lg:pb-8">
            {activeTab === 'upload' && (
              <PhotoWorkspace
                config={config}
                queue={queue}
                selectedId={selectedId}
                driveConnected={driveConnected}
                driveUserEmail={driveUser?.email ?? driveUser?.displayName ?? null}
                isDriveLoggingIn={isDriveLoggingIn}
                driveAuthError={driveAuthError}
                onDriveSignIn={handleDriveSignIn}
                onDriveSignOut={handleDriveSignOut}
                onUploadItemToDrive={handleUploadItemToDrive}
                onSelectId={setSelectedId}
                onFilesAdded={handleFilesAdded}
                onUpdateItem={updateItem}
                onReanalyzeItem={handleReanalyzeItem}
                onRemoveItem={handleRemoveItem}
                onClearQueue={handleClearQueue}
                onClearSubmitted={handleClearSubmitted}
                onSubmitItem={handleSubmitItem}
                onSubmitAllReady={handleSubmitAllReady}
                onSaveLocalItem={handleSaveLocalItem}
                onRecordPrefillOpen={handleRecordPrefillOpen}
                onToggleAutoSubmit={(enabled) =>
                  setConfig((prev) => ({ ...prev, autoSubmitOnUpload: enabled }))
                }
                onGoToConfig={() => setActiveTab('config')}
                fileInputRef={fileInputRef}
                cameraInputRef={cameraInputRef}
              />
            )}

            {activeTab === 'config' && (
              <FormConfigView
                config={config}
                onChangeConfig={setConfig}
                onPersistFixedConfig={handlePersistFixedConfig}
                onGoToUpload={() => setActiveTab('upload')}
              />
            )}

            {activeTab === 'history' && (
              <HistoryView
                records={history}
                onDeleteRecord={handleDeleteHistoryRecord}
                onClearFormSubmitted={handleClearFormSubmittedHistory}
                onClearHistory={() => setHistory([])}
                onGoToUpload={() => setActiveTab('upload')}
              />
            )}
          </main>
        </div>
      </div>

      {/* Mobile Fixed Bottom Thumb Navigation Bar (56px height) */}
      <nav
        aria-label="Navigasi bawah"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe lg:hidden"
      >
        <div className="grid h-14 grid-cols-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
                  {item.mobileLabel}
                  {item.count !== undefined ? ` (${item.count})` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
