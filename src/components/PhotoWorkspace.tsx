import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  RefreshCw,
  Send,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { FormConfig, PhotoQueueItem, PrayerName } from '../types/app.ts';
import { buildSubmissionPayload } from '../lib/googleForm.ts';
import {
  PRAYER_ORDER,
  detectPrayerFromTime,
  formatDateForOutput,
} from '../lib/prayerTime.ts';

interface PhotoWorkspaceProps {
  config: FormConfig;
  queue: PhotoQueueItem[];
  selectedId: string | null;
  onSelectId: (id: string) => void;
  onFilesAdded: (files: FileList | File[]) => void;
  onUpdateItem: (id: string, patch: Partial<PhotoQueueItem>) => void;
  onReanalyzeItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onClearQueue: () => void;
  onSubmitItem: (id: string) => Promise<void>;
  onSubmitAllReady: () => Promise<void>;
  onRecordPrefillOpen: (item: PhotoQueueItem, prefillUrl: string) => void;
  onToggleAutoSubmit: (enabled: boolean) => void;
  onGoToConfig: () => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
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
  onSelectId,
  onFilesAdded,
  onUpdateItem,
  onReanalyzeItem,
  onRemoveItem,
  onClearQueue,
  onSubmitItem,
  onSubmitAllReady,
  onRecordPrefillOpen,
  onToggleAutoSubmit,
  onGoToConfig,
  fileInputRef,
}: PhotoWorkspaceProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isBatchSubmitting, setIsBatchSubmitting] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  // Support Ctrl+V image paste anywhere in the workspace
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

  const mappedActiveFields = config.fields.filter((f) => f.role !== 'ignore');
  const hasMappedFields = mappedActiveFields.length > 0;
  const staticFields = config.fields.filter((f) => f.role === 'static');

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

  const handleCopyPrefill = async (itemId: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(itemId);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard blocked in iframe fallback ignored silently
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
    <div className="space-y-6">
      {/* Compact Form Mapping Prompt if user has not imported Entry IDs yet */}
      {!hasMappedFields && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-amber-950">
              Kolom Google Form belum dihubungkan
            </p>
            <p className="text-sm text-amber-900/80">
              Foto sudah bisa dibaca tanggal, jam, dan waktu sholatnya sekarang. Hubungkan{' '}
              <span className="font-mono text-xs">entry.ID</span> Google Form Anda sekali agar data langsung terisi otomatis.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToConfig}
            className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-amber-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-800"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Hubungkan Form
          </button>
        </div>
      )}

      {/* Workspace Summary & Auto-Submit Control Strip */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Input Otomatis dari Foto
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="truncate max-w-[260px] font-medium text-slate-700">
              {config.formTitle}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {mappedActiveFields.length} kolom aktif
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {config.requiresLogin
                ? 'Mode Pre-Fill (Form Login Google)'
                : 'Mode Kirim Langsung (Publik)'}
            </span>
            {queue.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-emerald-700 font-medium">
                  {submittedCount}/{queue.length} terkirim
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <label className="flex cursor-pointer items-center gap-2.5 select-none">
            <span className="text-xs font-medium text-slate-700 whitespace-nowrap">
              Kirim otomatis setelah foto dibaca
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={config.autoSubmitOnUpload}
              disabled={!hasMappedFields}
              onClick={() => onToggleAutoSubmit(!config.autoSubmitOnUpload)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-40 ${
                config.autoSubmitOnUpload ? 'bg-emerald-700' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  config.autoSubmitOnUpload ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </label>
        </div>
      </div>

      {/* Dropzone Area */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={`group cursor-pointer rounded-xl border border-dashed transition-colors ${
          queue.length === 0 ? 'px-6 py-12' : 'px-5 py-5'
        } ${
          isDragging
            ? 'border-emerald-600 bg-emerald-50/70'
            : 'border-slate-300 bg-white hover:border-emerald-600/60 hover:bg-slate-50/60'
        }`}
      >
        <div
          className={`flex ${
            queue.length === 0
              ? 'flex-col items-center text-center gap-3'
              : 'flex-col sm:flex-row sm:items-center sm:justify-between gap-3'
          }`}
        >
          <div
            className={`flex items-center gap-3.5 ${
              queue.length === 0 ? 'flex-col text-center' : 'flex-row'
            }`}
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-emerald-700 transition-colors group-hover:border-emerald-200 group-hover:bg-emerald-50">
              <ImagePlus className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {queue.length === 0
                  ? 'Tarik foto ke sini, pilih dari perangkat, atau tempel (Ctrl+V)'
                  : 'Tambah foto lainnya ke antrean (tarik, klik, atau Ctrl+V)'}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Mendukung JPG, PNG, WebP, HEIC · Tanggal, jam, dan waktu sholat dibaca otomatis dari stempel foto atau EXIF
              </p>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors group-hover:border-emerald-700 group-hover:text-emerald-700">
            <Upload className="h-3.5 w-3.5" />
            Pilih Foto
          </span>
        </div>
      </div>

      {/* Active Photo Inspection & Submission Panel */}
      {activeItem && activePayload && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
          {/* Left: Photo Preview */}
          <div className="flex flex-col rounded-xl border border-slate-200 bg-white lg:col-span-5 overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {activeItem.fileName}
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {formatBytes(activeItem.fileSize)} · {getSourceLabel(activeItem.source)}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {queue.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="Foto sebelumnya"
                      disabled={selectedIndex <= 0}
                      onClick={() => onSelectId(queue[selectedIndex - 1].id)}
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="px-1.5 font-mono text-xs text-slate-500 tabular-nums">
                      {selectedIndex + 1}/{queue.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Foto berikutnya"
                      disabled={selectedIndex >= queue.length - 1}
                      onClick={() => onSelectId(queue[selectedIndex + 1].id)}
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="relative flex flex-1 items-center justify-center bg-slate-950/95 min-h-[280px] max-h-[440px] overflow-hidden">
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

            <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  Hasil pembacaan stempel
                </span>
                <button
                  type="button"
                  disabled={activeItem.status === 'analyzing'}
                  onClick={() => onReanalyzeItem(activeItem.id)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-emerald-700 hover:text-emerald-800 disabled:opacity-40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Pindai Ulang
                </button>
              </div>
              <p className="font-mono text-xs text-slate-800 break-words">
                {activeItem.rawTimestampText || 'Tidak ada teks stempel waktu terdeteksi'}
              </p>
              {activeItem.notes && (
                <p className="text-xs text-slate-500">{activeItem.notes}</p>
              )}
            </div>
          </div>

          {/* Right: Structured Form Extraction & Submission */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Data Terdeteksi untuk Google Form
                  </h2>
                  <p className="text-xs text-slate-500">
                    Periksa atau sesuaikan bila perlu sebelum dikirim.
                  </p>
                </div>
                <StatusCell item={activeItem} />
              </div>

              {/* Date & Time Inputs */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="extracted-date"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Tanggal
                  </label>
                  <input
                    id="extracted-date"
                    type="date"
                    value={activeItem.date}
                    onChange={(e) => handleDateChange(activeItem, e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                  />
                  {activeItem.date && (
                    <p className="text-xs text-slate-500">
                      {formatDateForOutput(activeItem.date, 'DD MMMM YYYY')}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="extracted-time"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Jam (Format 24 Jam)
                  </label>
                  <input
                    id="extracted-time"
                    type="time"
                    value={activeItem.time}
                    onChange={(e) => handleTimeChange(activeItem, e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                  />
                  <p className="text-xs text-slate-500">
                    Mengubah jam otomatis memperbarui waktu sholat
                  </p>
                </div>
              </div>

              {/* Prayer Time Segmented Selector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Waktu Sholat (Otomatis dari Jam Foto)
                  </span>
                  <span className="text-xs text-slate-500">
                    Opsi form:{' '}
                    <span className="font-medium text-slate-800">
                      {config.prayerWindows.find((w) => w.name === activeItem.prayer)
                        ?.formOptionLabel ?? activeItem.prayer}
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5 rounded-lg bg-slate-100 p-1">
                  {PRAYER_ORDER.map((prayerName) => {
                    const isSelected = activeItem.prayer === prayerName;
                    return (
                      <button
                        key={prayerName}
                        type="button"
                        onClick={() => handlePrayerSelect(activeItem, prayerName)}
                        className={`rounded-md px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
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
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Mapped Payload Summary */}
              {activePayload.previewSummary.length > 0 && (
                <div className="border-t border-slate-200 pt-4">
                  <p className="mb-2 text-xs font-semibold text-slate-700">
                    Ringkasan Isian ke Google Form
                  </p>
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/60">
                    {activePayload.previewSummary.map((row) => (
                      <div
                        key={row.entryId}
                        className="flex items-center justify-between gap-4 px-3 py-2 text-xs"
                      >
                        <span className="text-slate-600 truncate">
                          {row.label}{' '}
                          <span className="font-mono text-slate-400">
                            ({row.entryId})
                          </span>
                        </span>
                        <span className="font-medium text-slate-900 tabular-nums shrink-0">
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
                  className={`rounded-lg border px-3.5 py-2.5 text-xs ${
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
                  Catatan: Google Form ini memiliki kolom unggah file. Gunakan{' '}
                  <span className="font-medium text-slate-800">Buka Form Terisi</span>{' '}
                  agar tanggal, jam, dan waktu sholat langsung terisi lalu lampirkan foto ini.
                </p>
              )}
            </div>

            {/* Primary Actions Footer */}
            <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-200 pt-4">
              {hasMappedFields ? (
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
                    className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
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

                  <a
                    href={activePayload.prefillUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() =>
                      onRecordPrefillOpen(activeItem, activePayload.prefillUrl)
                    }
                    className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors ${
                      activeItem.status === 'needs_login' ||
                      config.requiresLogin ||
                      config.hasFileUpload
                        ? 'border border-emerald-700 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <ExternalLink className="h-4 w-4" />
                    Buka Form Terisi
                  </a>

                  <button
                    type="button"
                    onClick={() =>
                      handleCopyPrefill(activeItem.id, activePayload.prefillUrl)
                    }
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                  >
                    {copiedId === activeItem.id ? (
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
                </>
              ) : (
                <button
                  type="button"
                  onClick={onGoToConfig}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                >
                  <Settings2 className="h-4 w-4" />
                  Atur Kolom Google Form Dulu
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Batch Queue Table */}
      {queue.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Antrean Foto ({queue.length})
              </h2>
              <p className="text-xs text-slate-500">
                Klik baris mana saja untuk meninjau atau ubah data sebelum dikirim.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {hasMappedFields && readyCount > 0 && (
                <button
                  type="button"
                  disabled={isBatchSubmitting}
                  onClick={handleBatchSubmit}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                >
                  {isBatchSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Kirim Semua Siap ({readyCount})
                </button>
              )}
              <button
                type="button"
                onClick={onClearQueue}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Bersihkan
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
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
