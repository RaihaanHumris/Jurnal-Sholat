import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudUpload,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  LogOut,
  RefreshCw,
  Send,
  Settings2,
  Trash2,
} from 'lucide-react';
import type { FormConfig, PhotoQueueItem, PrayerName } from '../types/app.ts';
import {
  buildSubmissionPayload,
  normalizeGoogleFormUrl,
} from '../lib/googleForm.ts';
import {
  PRAYER_ORDER,
  detectPrayerFromTime,
  formatDateForOutput,
} from '../lib/prayerTime.ts';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';

interface PhotoWorkspaceProps {
  config: FormConfig;
  queue: PhotoQueueItem[];
  selectedId: string | null;
  driveConnected: boolean;
  driveUserEmail: string | null;
  isDriveLoggingIn: boolean;
  driveAuthError: string | null;
  onDriveSignIn: () => Promise<void>;
  onDriveSignOut: () => Promise<void>;
  onUploadItemToDrive: (id: string) => Promise<void>;
  onSelectId: (id: string) => void;
  onFilesAdded: (files: FileList | File[]) => void;
  onUpdateItem: (id: string, patch: Partial<PhotoQueueItem>) => void;
  onReanalyzeItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onClearSubmitted: () => void;
  onClearQueue: () => void;
  onSubmitItem: (id: string) => Promise<void>;
  onSubmitAllReady: () => Promise<void>;
  onSaveLocalItem: (id: string) => void;
  onRecordPrefillOpen: (item: PhotoQueueItem, prefillUrl: string) => void;
  onToggleAutoSubmit: (enabled: boolean) => void;
  onGoToConfig: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  cameraInputRef: React.RefObject<HTMLInputElement | null>;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function swapDayMonth(isoDate: string): string | null {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month === day || day > 12 || month > 12) return null;
  const swappedMonth = day;
  const swappedDay = month;
  const dt = new Date(Date.UTC(year, swappedMonth - 1, swappedDay));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== swappedMonth ||
    dt.getUTCDate() !== swappedDay
  ) {
    return null;
  }
  return `${year}-${String(swappedMonth).padStart(2, '0')}-${String(swappedDay).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getSourceLabel(source: PhotoQueueItem['source']): string {
  switch (source) {
    case 'photo_watermark':
      return 'Terbaca dari foto';
    case 'exif':
      return 'Metadata EXIF kamera';
    case 'manual':
      return 'Diubah manual';
    default:
      return 'Perlu diisi manual';
  }
}

function StatusCell({ item }: { item: PhotoQueueItem }) {
  switch (item.status) {
    case 'analyzing':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" />
          Membaca foto
        </span>
      );
    case 'submitting':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" />
          Mengirim
        </span>
      );
    case 'submitted':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Terkirim
        </span>
      );
    case 'needs_login':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <ExternalLink className="h-3.5 w-3.5" />
          Siap buka form
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
          <AlertCircle className="h-3.5 w-3.5" />
          Gagal
        </span>
      );
    case 'ready':
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
          <Clock className="h-3.5 w-3.5 text-slate-400" />
          Siap kirim
        </span>
      );
  }
}

export function PhotoWorkspace({
  config,
  queue,
  selectedId,
  driveConnected,
  driveUserEmail,
  isDriveLoggingIn,
  driveAuthError,
  onDriveSignIn,
  onDriveSignOut,
  onUploadItemToDrive,
  onSelectId,
  onFilesAdded,
  onUpdateItem,
  onReanalyzeItem,
  onRemoveItem,
  onClearSubmitted,
  onClearQueue,
  onSubmitItem,
  onSubmitAllReady,
  onSaveLocalItem,
  onRecordPrefillOpen,
  onToggleAutoSubmit,
  onGoToConfig,
  fileInputRef,
  cameraInputRef,
}: PhotoWorkspaceProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isBatchSubmitting, setIsBatchSubmitting] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        onFilesAdded(imageFiles);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [onFilesAdded]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const normalizedForm = normalizeGoogleFormUrl(config.formUrl);
  const hasValidFormUrl = Boolean(normalizedForm.valid && normalizedForm.viewformUrl);
  const mappedActiveFields = config.fields.filter((f) => f.role !== 'ignore');
  const hasMappedFields = hasValidFormUrl && mappedActiveFields.length > 0;
  const staticFields = config.fields.filter((f) => f.role === 'static');
  const directFormUrl = normalizedForm.viewformUrl ?? '';

  const selectedIndex = queue.findIndex((q) => q.id === selectedId);
  const activeItem =
    selectedIndex >= 0 ? queue[selectedIndex] : queue.length > 0 ? queue[0] : null;

  const readyCount = queue.filter(
    (q) => q.status === 'ready' || q.status === 'error',
  ).length;
  const submittedCount = queue.filter((q) => q.status === 'submitted').length;

  const activePayload = activeItem
    ? buildSubmissionPayload(config, activeItem)
    : null;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onFilesAdded(e.dataTransfer.files);
    }
  };

  const handleTimeChange = (item: PhotoQueueItem, newTime: string) => {
    const detected = detectPrayerFromTime(newTime, config.prayerWindows);
    onUpdateItem(item.id, {
      time: newTime,
      prayer: detected.prayer,
      source: 'manual',
      status: item.status === 'submitted' ? 'ready' : item.status,
      errorMessage: undefined,
    });
  };

  const handleDateChange = (item: PhotoQueueItem, newDate: string) => {
    onUpdateItem(item.id, {
      date: newDate,
      source: 'manual',
      status: item.status === 'submitted' ? 'ready' : item.status,
      errorMessage: undefined,
    });
  };

  const handlePrayerSelect = (item: PhotoQueueItem, prayer: PrayerName) => {
    onUpdateItem(item.id, {
      prayer,
      status: item.status === 'submitted' ? 'ready' : item.status,
      errorMessage: undefined,
    });
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore if clipboard API restricted
    }
  };

  const handleBatchSubmit = async () => {
    setIsBatchSubmitting(true);
    try {
      await onSubmitAllReady();
    } finally {
      setIsBatchSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Workspace Summary & Auto-Submit Strip */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:rounded-xl sm:p-5">
        <div className="min-w-0 space-y-1">
          <h1 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
            Catat Waktu Sholat dari Foto
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="max-w-[220px] truncate font-medium text-slate-700 sm:max-w-[280px]">
              {hasMappedFields
                ? `Link Tetap · ${config.formTitle}`
                : hasValidFormUrl
                  ? `Link Tetap · ${config.formTitle}`
                  : 'Mode Catat Langsung'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {hasMappedFields
                ? `${mappedActiveFields.length} kolom siap kirim otomatis`
                : hasValidFormUrl
                  ? 'Periksa kolom di tab Atur Form'
                  : 'Atur link tetap Google Form di tab Atur Form'}
            </span>
            {queue.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-emerald-700 tabular-nums">
                  {submittedCount}/{queue.length} tersimpan
                </span>
              </>
            )}
          </div>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 border-t border-slate-100 pt-3 select-none sm:min-h-0 sm:justify-end sm:border-t-0 sm:pt-0">
          <span className="text-xs font-medium text-slate-700">
            {hasMappedFields
              ? 'Input otomatis ke Google Form saat foto diunggah'
              : 'Catat otomatis saat foto diunggah'}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={config.autoSubmitOnUpload}
            onClick={() => onToggleAutoSubmit(!config.autoSubmitOnUpload)}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 sm:h-6 sm:w-11 ${
              config.autoSubmitOnUpload ? 'bg-emerald-700' : 'bg-slate-200'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform sm:h-4 sm:w-4 ${
                config.autoSubmitOnUpload
                  ? 'translate-x-6'
                  : 'translate-x-1'
              }`}
            />
          </button>
        </label>
      </div>

      {/* Google Drive Connection Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:rounded-xl sm:px-5 sm:py-3.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <CloudUpload
              className={`h-4 w-4 shrink-0 ${
                driveConnected ? 'text-emerald-700' : 'text-slate-400'
              }`}
            />
            <p className="text-xs font-semibold text-slate-900">
              {driveConnected
                ? 'Google Drive Terhubung (Folder CatatSholat)'
                : 'Hubungkan Google Drive untuk Simpan & Isi Foto Otomatis'}
            </p>
          </div>
          <p className="text-xs text-slate-500">
            {driveConnected
              ? `Akun ${driveUserEmail || 'Google'} · Foto otomatis diunggah ke Drive dan link fotonya langsung masuk ke Google Form.`
              : 'Masuk dengan Google agar setiap foto yang Anda unggah otomatis masuk ke Drive dan link-nya ikut terisi ke Google Form.'}
          </p>
          {driveAuthError && (
            <div className="mt-2 space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium leading-relaxed text-red-800">
              <p>{driveAuthError}</p>
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100/60"
              >
                <ExternalLink className="h-3 w-3" />
                Buka di Tab Baru untuk Login
              </a>
            </div>
          )}
        </div>

        <div className="shrink-0">
          {driveConnected ? (
            <button
              type="button"
              onClick={() => void onDriveSignOut()}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 sm:min-h-[36px] sm:w-auto sm:rounded-lg"
            >
              <LogOut className="h-3.5 w-3.5" />
              Putuskan Drive
            </button>
          ) : (
            <GoogleSignInButton
              onClick={() => void onDriveSignIn()}
              loading={isDriveLoggingIn}
              label="Sign in with Google"
              className="w-full sm:w-auto"
            />
          )}
        </div>
      </div>

      {/* Touch-First Upload & Camera Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-2xl border border-dashed transition-colors sm:rounded-xl ${
          queue.length === 0 ? 'p-5 sm:px-6 sm:py-10' : 'p-4 sm:px-5 sm:py-4'
        } ${
          isDragging
            ? 'border-emerald-600 bg-emerald-50/70'
            : 'border-slate-300 bg-white'
        }`}
      >
        <div
          className={`flex flex-col gap-4 ${
            queue.length === 0
              ? 'items-center text-center'
              : 'sm:flex-row sm:items-center sm:justify-between'
          }`}
        >
          <div
            className={`flex items-center gap-3 ${
              queue.length === 0 ? 'flex-col text-center' : 'flex-row'
            }`}
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-emerald-700">
              <ImagePlus className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {queue.length === 0
                  ? 'Ambil foto atau pilih dari galeri HP'
                  : 'Tambah foto lainnya ke antrean'}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Tanggal, jam, dan waktu sholat dibaca otomatis dari stempel foto atau EXIF
              </p>
            </div>
          </div>

          <div
            className={`grid grid-cols-2 gap-2.5 ${
              queue.length === 0
                ? 'w-full max-w-sm'
                : 'w-full sm:w-auto sm:flex sm:shrink-0'
            }`}
          >
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:scale-[0.98] sm:min-h-[42px] sm:rounded-lg"
            >
              <Camera className="h-4 w-4 shrink-0" />
              Ambil Kamera
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 active:scale-[0.98] sm:min-h-[42px] sm:rounded-lg"
            >
              <ImagePlus className="h-4 w-4 shrink-0" />
              Pilih Galeri
            </button>
          </div>
        </div>
      </div>

      {/* Active Photo Inspection & Submission Panel */}
      {activeItem && activePayload && (
        <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-12 items-stretch">
          {/* Left: Photo Preview */}
          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white sm:rounded-xl lg:col-span-5">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {activeItem.fileName}
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {formatBytes(activeItem.fileSize)} · {getSourceLabel(activeItem.source)}
                </p>
              </div>
              {queue.length > 1 && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Foto sebelumnya"
                    disabled={selectedIndex <= 0}
                    onClick={() => onSelectId(queue[selectedIndex - 1].id)}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40 sm:h-8 sm:w-8"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-1 font-mono text-xs text-slate-500 tabular-nums">
                    {selectedIndex + 1}/{queue.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Foto berikutnya"
                    disabled={selectedIndex >= queue.length - 1}
                    onClick={() => onSelectId(queue[selectedIndex + 1].id)}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40 sm:h-8 sm:w-8"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            <div className="relative flex min-h-[220px] max-h-[340px] flex-1 items-center justify-center overflow-hidden bg-slate-950/95 sm:min-h-[280px] sm:max-h-[440px]">
              <img
                src={activeItem.previewUrl}
                alt={`Pratinjau foto ${activeItem.fileName}`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain"
              />
              {activeItem.status === 'analyzing' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/70 text-white">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span className="text-xs font-medium">
                    Membaca tanggal & jam pada foto...
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-1.5 border-t border-slate-200 bg-slate-50/70 px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  Hasil pembacaan stempel
                </span>
                <button
                  type="button"
                  disabled={activeItem.status === 'analyzing'}
                  onClick={() => onReanalyzeItem(activeItem.id)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Pindai Ulang
                </button>
              </div>
              <p className="break-words font-mono text-xs text-slate-800">
                {activeItem.rawTimestampText || 'Tidak ada teks stempel waktu terdeteksi'}
              </p>
              {activeItem.notes && (
                <p className="text-xs text-slate-500">{activeItem.notes}</p>
              )}
            </div>
          </div>

          {/* Right: Structured Form Extraction & Submission */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 sm:rounded-xl sm:p-5 lg:col-span-7">
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Data Terdeteksi
                  </h2>
                  <p className="text-xs text-slate-500">
                    Periksa atau sesuaikan sebelum dikirim ke Google Form.
                  </p>
                </div>
                <StatusCell item={activeItem} />
              </div>

              {/* Date & Time Inputs (16px text on mobile prevents iOS Safari auto-zoom) */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="extracted-date"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Tanggal
                    </label>
                    {!hasMappedFields && activeItem.date && (
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            'date',
                            formatDateForOutput(activeItem.date, 'DD/MM/YYYY'),
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"
                      >
                        {copiedKey === 'date' ? (
                          <>
                            <Check className="h-3 w-3" /> Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" /> Salin
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <input
                    id="extracted-date"
                    type="date"
                    disabled={activeItem.status === 'analyzing'}
                    value={activeItem.date}
                    onChange={(e) => handleDateChange(activeItem, e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15 disabled:bg-slate-50 disabled:text-slate-400 sm:rounded-lg sm:text-sm"
                  />
                  {activeItem.status === 'analyzing' ? (
                    <p className="text-xs text-slate-500">
                      Membaca tanggal dari dalam foto...
                    </p>
                  ) : activeItem.date ? (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-slate-600">
                        {formatDateForOutput(activeItem.date, 'DD MMMM YYYY')}
                        <span className="ml-1.5 font-normal text-slate-400">
                          ·{' '}
                          {activeItem.source === 'photo_watermark'
                            ? 'Otomatis dari foto'
                            : activeItem.source === 'exif'
                              ? 'Dari EXIF asli foto'
                              : 'Diubah manual'}
                        </span>
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleDateChange(
                              activeItem,
                              shiftIsoDate(activeItem.date, -1),
                            )
                          }
                          className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 active:scale-[0.98] sm:min-h-[30px]"
                        >
                          -1 Hari
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleDateChange(
                              activeItem,
                              shiftIsoDate(activeItem.date, 1),
                            )
                          }
                          className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 active:scale-[0.98] sm:min-h-[30px]"
                        >
                          +1 Hari
                        </button>
                        {(() => {
                          const swapped = swapDayMonth(activeItem.date);
                          if (!swapped) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => handleDateChange(activeItem, swapped)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 active:scale-[0.98] sm:min-h-[30px]"
                            >
                              <ArrowLeftRight className="h-3 w-3" />
                              Tukar Tgl/Bln
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-700">
                      Tanggal belum terlihat di foto — pilih manual atau ketuk Pindai Ulang.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="extracted-time"
                      className="text-xs font-semibold text-slate-700"
                    >
                      Jam (Format 24 Jam)
                    </label>
                    {!hasMappedFields && activeItem.time && (
                      <button
                        type="button"
                        onClick={() => handleCopyText('time', activeItem.time)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"
                      >
                        {copiedKey === 'time' ? (
                          <>
                            <Check className="h-3 w-3" /> Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" /> Salin
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <input
                    id="extracted-time"
                    type="time"
                    value={activeItem.time}
                    onChange={(e) => handleTimeChange(activeItem, e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15 sm:rounded-lg sm:text-sm"
                  />
                  <p className="text-xs text-slate-500">
                    Ubah jam untuk memperbarui waktu sholat otomatis
                  </p>
                </div>
              </div>

              {/* Touch-Friendly Prayer Selector (3 cols on mobile, 5 on sm+) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-slate-700">
                    Waktu Sholat (Dari Jam Foto)
                  </span>
                  <span className="text-xs text-slate-500">
                    Opsi form:{' '}
                    <span className="font-medium text-slate-800">
                      {config.prayerWindows.find((w) => w.name === activeItem.prayer)
                        ?.formOptionLabel ?? activeItem.prayer}
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1.5 sm:grid-cols-5 sm:rounded-lg sm:p-1">
                  {PRAYER_ORDER.map((prayerName) => {
                    const isSelected = activeItem.prayer === prayerName;
                    return (
                      <button
                        key={prayerName}
                        type="button"
                        onClick={() => handlePrayerSelect(activeItem, prayerName)}
                        className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap active:scale-[0.98] sm:min-h-[38px] sm:rounded-md ${
                          isSelected
                            ? 'bg-emerald-700 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white hover:text-slate-900'
                        }`}
                      >
                        {prayerName}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Additional Static / Custom Fields from Form Config */}
              {staticFields.length > 0 && (
                <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
                  {staticFields.map((field) => (
                    <div key={field.id} className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        {field.label}
                      </label>
                      <input
                        type="text"
                        value={
                          activeItem.customValues[field.id] ??
                          field.staticValue ??
                          ''
                        }
                        placeholder={`Isi ${field.label}`}
                        onChange={(e) =>
                          onUpdateItem(activeItem.id, {
                            customValues: {
                              ...activeItem.customValues,
                              [field.id]: e.target.value,
                            },
                          })
                        }
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15 sm:rounded-lg sm:text-sm"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Google Drive Photo Link Status */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:rounded-lg">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <CloudUpload className="h-3.5 w-3.5 text-emerald-700" />
                    <span>Foto Google Drive</span>
                  </div>

                  {activeItem.driveStatus === 'uploading' ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" />
                      Mengunggah ke Drive...
                    </span>
                  ) : activeItem.driveFileUrl ? (
                    <div className="flex items-center gap-2">
                      <a
                        href={activeItem.driveFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Buka di Drive
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            `drive_${activeItem.id}`,
                            activeItem.driveFileUrl ?? '',
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        {copiedKey === `drive_${activeItem.id}` ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-700" />
                            Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Salin Link
                          </>
                        )}
                      </button>
                    </div>
                  ) : driveConnected ? (
                    <button
                      type="button"
                      onClick={() => void onUploadItemToDrive(activeItem.id)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      Unggah ke Drive
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isDriveLoggingIn}
                      onClick={() => void onDriveSignIn()}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 disabled:opacity-60"
                    >
                      {isDriveLoggingIn && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {isDriveLoggingIn
                        ? 'Membuka login Google...'
                        : 'Masuk Google untuk unggah'}
                    </button>
                  )}
                </div>

                {activeItem.driveFileUrl && (
                  <p className="mt-1.5 truncate font-mono text-[11px] text-slate-500">
                    {activeItem.driveFileUrl}
                  </p>
                )}
                {activeItem.driveError && (
                  <p className="mt-1.5 text-xs text-red-700">
                    {activeItem.driveError}
                  </p>
                )}
                {!driveConnected && driveAuthError && (
                  <div className="mt-2 space-y-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-800">
                    <p>{driveAuthError}</p>
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '/'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 hover:text-red-950"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Buka di Tab Baru untuk Login
                    </a>
                  </div>
                )}
              </div>

              {/* Mapped Payload Summary */}
              {activePayload.previewSummary.length > 0 && (
                <div className="border-t border-slate-200 pt-4">
                  <p className="mb-2 text-xs font-semibold text-slate-700">
                    Ringkasan Isian ke Google Form
                  </p>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60 sm:rounded-lg">
                    {activePayload.previewSummary.map((row) => (
                      <div
                        key={row.entryId}
                        className="flex items-center justify-between gap-4 px-3 py-2.5 text-xs"
                      >
                        <span className="truncate text-slate-600">
                          {row.label}
                        </span>
                        <span className="shrink-0 font-medium text-slate-900 tabular-nums">
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Contextual Feedback Messages */}
              {activeItem.errorMessage && (
                <div
                  className={`rounded-xl border px-3.5 py-3 text-xs leading-relaxed sm:rounded-lg ${
                    activeItem.status === 'needs_login'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  {activeItem.errorMessage}
                </div>
              )}

              {config.hasFileUpload && hasMappedFields && (
                <p className="text-xs text-slate-500">
                  Form ini memiliki kolom unggah foto — ketuk{' '}
                  <span className="font-semibold text-slate-800">
                    Buka Form Terisi
                  </span>{' '}
                  agar tanggal, jam, dan waktu sholat otomatis terisi lalu lampirkan foto ini.
                </p>
              )}
            </div>

            {/* Primary Touch-Friendly Actions Footer */}
            <div className="mt-5 flex flex-col gap-2.5 border-t border-slate-200 pt-4 sm:mt-6 sm:flex-row sm:flex-wrap sm:items-center">
              {hasMappedFields ? (
                <>
                  {config.requiresLogin || config.hasFileUpload ? (
                    <>
                      <a
                        href={activePayload.prefillUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          onRecordPrefillOpen(activeItem, activePayload.prefillUrl)
                        }
                        className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 active:scale-[0.98] sm:min-h-[42px] sm:w-auto sm:rounded-lg sm:text-xs"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Buka Form Terisi
                      </a>

                      <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                        <button
                          type="button"
                          disabled={
                            activeItem.status === 'analyzing' ||
                            activeItem.status === 'submitting' ||
                            !activeItem.date ||
                            !activeItem.time
                          }
                          onClick={() => onSubmitItem(activeItem.id)}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 sm:min-h-[42px] sm:rounded-lg"
                        >
                          {activeItem.status === 'submitting' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          Kirim Langsung
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(activeItem.id, activePayload.prefillUrl)
                          }
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 sm:min-h-[42px] sm:rounded-lg"
                        >
                          {copiedKey === activeItem.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                              Tersalin
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Salin Link
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={
                          activeItem.status === 'analyzing' ||
                          activeItem.status === 'submitting' ||
                          !activeItem.date ||
                          !activeItem.time
                        }
                        onClick={() => onSubmitItem(activeItem.id)}
                        className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[42px] sm:w-auto sm:rounded-lg sm:text-xs"
                      >
                        {activeItem.status === 'submitting' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="h-4 w-4" />
                        )}
                        {activeItem.status === 'submitted'
                          ? 'Kirim Ulang ke Form'
                          : 'Kirim Otomatis ke Form'}
                      </button>

                      <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                        <a
                          href={activePayload.prefillUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() =>
                            onRecordPrefillOpen(
                              activeItem,
                              activePayload.prefillUrl,
                            )
                          }
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-[42px] sm:rounded-lg"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Buka Form
                        </a>

                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(activeItem.id, activePayload.prefillUrl)
                          }
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 sm:min-h-[42px] sm:rounded-lg"
                        >
                          {copiedKey === activeItem.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                              Tersalin
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Salin Link
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={
                      activeItem.status === 'analyzing' ||
                      !activeItem.date ||
                      !activeItem.time
                    }
                    onClick={() => onSaveLocalItem(activeItem.id)}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50 sm:min-h-[42px] sm:w-auto sm:rounded-lg sm:text-xs"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {activeItem.status === 'submitted'
                      ? 'Simpan Ulang ke Riwayat'
                      : 'Simpan ke Riwayat'}
                  </button>

                  <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyText(
                          'summary',
                          `${formatDateForOutput(activeItem.date, 'DD/MM/YYYY')} ${activeItem.time} - ${activeItem.prayer}`,
                        )
                      }
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-[42px] sm:rounded-lg"
                    >
                      {copiedKey === 'summary' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-700" />
                          Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Salin Hasil
                        </>
                      )}
                    </button>

                    {directFormUrl ? (
                      <a
                        href={directFormUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-[42px] sm:rounded-lg"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Buka Form
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={onGoToConfig}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-[42px] sm:rounded-lg"
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                        Atur Form
                      </button>
                    )}
                  </div>
                </>
              )}

              {activeItem.status === 'submitted' && (
                <button
                  type="button"
                  onClick={() => onRemoveItem(activeItem.id)}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 sm:ml-auto sm:min-h-[42px] sm:w-auto sm:rounded-lg"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Bersihkan dari Antrean
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Batch Queue Section: Mobile Cards + Desktop Table */}
      {queue.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white sm:rounded-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Antrean Foto ({queue.length})
              </h2>
              <p className="text-xs text-slate-500">
                Ketuk foto untuk meninjau atau mengubah datanya.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasMappedFields && readyCount > 0 && (
                <button
                  type="button"
                  disabled={isBatchSubmitting}
                  onClick={handleBatchSubmit}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                >
                  {isBatchSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Kirim Semua ({readyCount})
                </button>
              )}
              {submittedCount > 0 && (
                <button
                  type="button"
                  onClick={onClearSubmitted}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Bersihkan Terkirim ({submittedCount})
                </button>
              )}
              <button
                type="button"
                onClick={onClearQueue}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus Semua
              </button>
            </div>
          </div>

          {/* Mobile Stacked Tap List */}
          <div className="divide-y divide-slate-100 md:hidden">
            {queue.map((item) => {
              const isCurrent = activeItem?.id === item.id;
              const payload = buildSubmissionPayload(config, item);
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectId(item.id)}
                  className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                    isCurrent ? 'bg-emerald-50/60' : 'active:bg-slate-50'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <img
                      src={item.previewUrl}
                      alt={item.fileName}
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900">
                        {item.prayer}
                        <span className="ml-2 font-mono text-xs font-medium text-slate-600 tabular-nums">
                          {item.time || '—'}
                        </span>
                      </p>
                      <p className="truncate font-mono text-xs text-slate-500 tabular-nums">
                        {item.date || '—'} · {item.fileName}
                      </p>
                      <div className="mt-0.5">
                        <StatusCell item={item} />
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {hasMappedFields && (
                      <a
                        href={payload.prefillUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          onRecordPrefillOpen(item, payload.prefillUrl)
                        }
                        className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-emerald-700"
                      >
                        Buka
                      </a>
                    )}
                    <button
                      type="button"
                      aria-label={`Hapus ${item.fileName}`}
                      onClick={() => onRemoveItem(item.id)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 active:bg-red-50 active:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop High-Density Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-2.5">Foto</th>
                  <th className="px-4 py-2.5">Tanggal</th>
                  <th className="px-4 py-2.5">Jam</th>
                  <th className="px-4 py-2.5">Waktu Sholat</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queue.map((item) => {
                  const isCurrent = activeItem?.id === item.id;
                  const payload = buildSubmissionPayload(config, item);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelectId(item.id)}
                      className={`cursor-pointer transition-colors ${
                        isCurrent ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <img
                            src={item.previewUrl}
                            alt={item.fileName}
                            referrerPolicy="no-referrer"
                            className="h-9 w-9 shrink-0 rounded-md border border-slate-200 object-cover"
                          />
                          <div className="min-w-0">
                            <p className="max-w-[180px] truncate text-xs font-semibold text-slate-900">
                              {item.fileName}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {getSourceLabel(item.source)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                        {item.date || '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                        {item.time || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {item.prayer}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <StatusCell item={item} />
                      </td>
                      <td
                        className="px-4 py-2.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {hasMappedFields && (
                            <a
                              href={payload.prefillUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() =>
                                onRecordPrefillOpen(item, payload.prefillUrl)
                              }
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-emerald-700 hover:text-emerald-700"
                            >
                              Buka
                            </a>
                          )}
                          <button
                            type="button"
                            aria-label={`Hapus ${item.fileName}`}
                            onClick={() => onRemoveItem(item.id)}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
