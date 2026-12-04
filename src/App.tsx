import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Clock,
  History,
  Menu,
  Settings2,
  Upload,
  X,
} from 'lucide-react';
import type { FormConfig, HistoryRecord, PhotoQueueItem } from './types/app.ts';
import { buildSubmissionPayload } from './lib/googleForm.ts';
import { analyzePrayerPhoto } from './lib/photoExtractor.ts';
import {
  detectPrayerFromTime,
  getCurrentHHMM,
  getTodayIsoDate,
} from './lib/prayerTime.ts';
import {
  loadFormConfig,
  loadHistory,
  saveFormConfig,
  saveHistory,
} from './lib/storage.ts';
import { PhotoWorkspace } from './components/PhotoWorkspace.tsx';
import { FormConfigView } from './components/FormConfigView.tsx';
import { HistoryView } from './components/HistoryView.tsx';

type NavTab = 'upload' | 'config' | 'history';

const TAB_TITLES: Record<NavTab, string> = {
  upload: 'Input Foto',
  config: 'Konfigurasi Form',
  history: 'Riwayat Input',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('upload');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<FormConfig>(() => loadFormConfig());
  const [history, setHistory] = useState<HistoryRecord[]>(() => loadHistory());
  const [queue, setQueue] = useState<PhotoQueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Keep raw File references by item id so user can click "Pindai Ulang"
  const filesMapRef = useRef<Map<string, File>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const configRef = useRef<FormConfig>(config);
  const queueRef = useRef<PhotoQueueItem[]>(queue);

  useEffect(() => {
    configRef.current = config;
    saveFormConfig(config);
  }, [config]);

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
            'Belum ada kolom Google Form (entry.ID) yang dipetakan. Atur di menu Konfigurasi Form.',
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
              'Google Form ini mewajibkan login Google. Klik "Buka Form Terisi" agar semua kolom langsung terisi di akun Google Anda.',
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

  const runAnalysisForItem = useCallback(
    async (itemId: string, file: File) => {
      updateItem(itemId, { status: 'analyzing', errorMessage: undefined });

      try {
        const result = await analyzePrayerPhoto(file);
        const currentConfig = configRef.current;

        const date = result.date || getTodayIsoDate();
        const time = result.time || getCurrentHHMM();
        const detected = detectPrayerFromTime(time, currentConfig.prayerWindows);

        const nextPatch: Partial<PhotoQueueItem> = {
          status: 'ready',
          date,
          time,
          prayer: detected.prayer,
          rawTimestampText: result.rawTimestampText,
          source: result.source,
          confidence: result.confidence,
          notes: detected.matchedExactWindow
            ? result.notes
            : `${result.notes} Jam ${time} berada di luar rentang sholat standar; silakan verifikasi pilihan waktu sholat.`,
          errorMessage: undefined,
        };

        updateItem(itemId, nextPatch);

        // If auto-submit is enabled and timestamp was actually detected, submit automatically
        const hasMapped = currentConfig.fields.some((f) => f.role !== 'ignore');
        if (
          currentConfig.autoSubmitOnUpload &&
          hasMapped &&
          result.source !== 'none'
        ) {
          const existing = queueRef.current.find((q) => q.id === itemId);
          if (existing) {
            await submitItemWithSnapshot({ ...existing, ...nextPatch });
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
    [submitItemWithSnapshot, updateItem],
  );

  const handleFilesAdded = useCallback(
    (incoming: FileList | File[]) => {
      const files = Array.from(incoming).filter((f) =>
        f.type.startsWith('image/'),
      );
      if (files.length === 0) return;

      const defaultDate = getTodayIsoDate();
      const defaultTime = getCurrentHHMM();
      const defaultPrayer = detectPrayerFromTime(
        defaultTime,
        configRef.current.prayerWindows,
      ).prayer;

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
          date: defaultDate,
          time: defaultTime,
          prayer: defaultPrayer,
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

      // Analyze uploaded photos
      for (const item of created) {
        const file = filesMapRef.current.get(item.id);
        if (file) {
          void runAnalysisForItem(item.id, file);
        }
      }
    },
    [runAnalysisForItem],
  );

  const handleReanalyzeItem = useCallback(
    (id: string) => {
      const file = filesMapRef.current.get(id);
      if (file) {
        void runAnalysisForItem(id, file);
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
        formTitle: configRef.current.formTitle,
        createdAt: new Date().toISOString(),
      });
    },
    [appendHistory],
  );

  const mappedFieldCount = config.fields.filter(
    (f) => f.role !== 'ignore',
  ).length;

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { id: 'upload', label: 'Input Foto', icon: Camera, count: queue.length || undefined },
    {
      id: 'config',
      label: 'Konfigurasi Form',
      icon: Settings2,
      count: mappedFieldCount || undefined,
    },
    {
      id: 'history',
      label: 'Riwayat Input',
      icon: History,
      count: history.length || undefined,
    },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
          <span className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap">
            CatatSholat
          </span>
          <button
            type="button"
            aria-label="Tutup menu"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="space-y-1 p-3" aria-label="Navigasi utama">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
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

        {/* Active Prayer Schedule Quick Reference */}
        <div className="mx-3 mt-4 border-t border-slate-200 pt-4 px-2">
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

      <div className="border-t border-slate-200 p-4 text-xs text-slate-500">
        <p className="font-medium text-slate-700 truncate">{config.formTitle}</p>
        <p className="mt-0.5 tabular-nums">
          {mappedFieldCount > 0
            ? `${mappedFieldCount} kolom terhubung`
            : 'Belum ada kolom terhubung'}
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Hidden Global File Input */}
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

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 max-w-[80vw] border-r border-slate-200 bg-white">
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Desktop Fixed Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-slate-200 bg-white lg:block">
          <div className="sticky top-0 h-screen overflow-y-auto">
            {sidebarContent}
          </div>
        </aside>

        {/* Right Workspace Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Header Bar */}
          <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Buka menu navigasi"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="font-display font-bold text-slate-900 lg:hidden whitespace-nowrap">
                  CatatSholat
                </span>
                <span className="hidden text-slate-400 lg:inline">CatatSholat</span>
                <span className="text-slate-300" aria-hidden="true">
                  /
                </span>
                <span className="truncate font-semibold text-slate-900">
                  {TAB_TITLES[activeTab]}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveTab('upload');
                fileInputRef.current?.click();
              }}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
            >
              <Upload className="h-3.5 w-3.5" />
              Unggah Foto
            </button>
          </header>

          {/* Main Content Viewport */}
          <main className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {activeTab === 'upload' && (
              <PhotoWorkspace
                config={config}
                queue={queue}
                selectedId={selectedId}
                onSelectId={setSelectedId}
                onFilesAdded={handleFilesAdded}
                onUpdateItem={updateItem}
                onReanalyzeItem={handleReanalyzeItem}
                onRemoveItem={handleRemoveItem}
                onClearQueue={handleClearQueue}
                onSubmitItem={handleSubmitItem}
                onSubmitAllReady={handleSubmitAllReady}
                onRecordPrefillOpen={handleRecordPrefillOpen}
                onToggleAutoSubmit={(enabled) =>
                  setConfig((prev) => ({ ...prev, autoSubmitOnUpload: enabled }))
                }
                onGoToConfig={() => setActiveTab('config')}
                fileInputRef={fileInputRef}
              />
            )}

            {activeTab === 'config' && (
              <FormConfigView
                config={config}
                onChangeConfig={setConfig}
                onGoToUpload={() => setActiveTab('upload')}
              />
            )}

            {activeTab === 'history' && (
              <HistoryView
                records={history}
                onClearHistory={() => setHistory([])}
                onGoToUpload={() => setActiveTab('upload')}
              />
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
