import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Code2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  DateOutputFormat,
  FieldRole,
  FormConfig,
  FormFieldMapping,
  GoogleFormFieldType,
  TimeOutputFormat,
} from '../types/app.ts';
import {
  normalizeGoogleFormUrl,
  parseGoogleFormHtml,
  parsePrefilledGoogleFormUrl,
} from '../lib/googleForm.ts';
import { DEFAULT_PRAYER_WINDOWS } from '../lib/prayerTime.ts';
import { encodeConfigToShareUrl } from '../lib/storage.ts';

interface FormConfigViewProps {
  config: FormConfig;
  onChangeConfig: (next: FormConfig) => void;
  onPersistFixedConfig?: (next: FormConfig) => Promise<boolean>;
  onGoToUpload: () => void;
}

type ImportMode = 'prefill' | 'html' | 'manual';
type ConfigSection = 'form' | 'fields' | 'schedule';

const ROLE_LABELS: Record<FieldRole, string> = {
  date: 'Tanggal dari foto',
  time: 'Jam dari foto',
  datetime: 'Tanggal & Jam gabungan',
  prayer: 'Waktu Sholat (otomatis)',
  photo_url: 'Link Foto Google Drive (otomatis)',
  static: 'Nilai tetap (mis. Nama)',
  ignore: 'Abaikan kolom ini',
};

const FIELD_TYPE_LABELS: Record<GoogleFormFieldType, string> = {
  date: 'Tanggal (Google Date)',
  time: 'Waktu (Google Time)',
  radio: 'Pilihan Ganda',
  dropdown: 'Dropdown',
  checkbox: 'Kotak Centang',
  short_text: 'Teks Singkat',
  paragraph: 'Paragraf',
  file_upload: 'Unggah File',
  unknown: 'Lainnya',
};

export function FormConfigView({
  config,
  onChangeConfig,
  onPersistFixedConfig,
  onGoToUpload,
}: FormConfigViewProps) {
  const [urlInput, setUrlInput] = useState(config.formUrl || '');
  const [isEditingFixedUrl, setIsEditingFixedUrl] = useState(
    () => !config.formUrl.trim(),
  );
  const [isInspecting, setIsInspecting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Mobile-friendly segmented sub-section switcher so HP users aren't overwhelmed by one giant page
  const [activeSection, setActiveSection] = useState<ConfigSection>('form');
  const [importMode, setImportMode] = useState<ImportMode>('prefill');
  const [htmlInput, setHtmlInput] = useState('');
  const [prefillInput, setPrefillInput] = useState('');
  const [isEditingPrefill, setIsEditingPrefill] = useState(
    () => !config.prefillSourceUrl?.trim(),
  );
  const [copiedViewSource, setCopiedViewSource] = useState(false);
  const [copiedSyncLink, setCopiedSyncLink] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const savedTimerRef = useRef<number | null>(null);
  const lastPropUrlRef = useRef(config.formUrl);
  const lastPropPrefillRef = useRef(config.prefillSourceUrl ?? '');

  useEffect(() => {
    if (config.formUrl !== lastPropUrlRef.current) {
      lastPropUrlRef.current = config.formUrl;
      setUrlInput(config.formUrl || '');
      if (config.formUrl.trim()) {
        setIsEditingFixedUrl(false);
      }
    }
  }, [config.formUrl]);

  useEffect(() => {
    const nextPrefill = config.prefillSourceUrl ?? '';
    if (nextPrefill !== lastPropPrefillRef.current) {
      lastPropPrefillRef.current = nextPrefill;
      if (nextPrefill.trim()) {
        setIsEditingPrefill(false);
      }
    }
  }, [config.prefillSourceUrl]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    };
  }, []);

  const showSavedFlash = () => {
    setSavedNotice(true);
    if (savedTimerRef.current) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedNotice(false), 2000);
  };

  const commitConfig = (next: FormConfig) => {
    lastPropUrlRef.current = next.formUrl;
    onChangeConfig(next);
    showSavedFlash();
  };

  const persistFixedConfigNow = async (next: FormConfig) => {
    lastPropUrlRef.current = next.formUrl;
    if (onPersistFixedConfig) {
      await onPersistFixedConfig(next);
    } else {
      onChangeConfig(next);
    }
    showSavedFlash();
  };

  const normalizedUrlResult = normalizeGoogleFormUrl(urlInput);
  const normalizedViewUrl = normalizedUrlResult.valid
    ? (normalizedUrlResult.viewformUrl ?? '')
    : '';
  const pinnedFormResult = normalizeGoogleFormUrl(config.formUrl);
  const pinnedFormUrl = pinnedFormResult.valid
    ? (pinnedFormResult.viewformUrl ?? '')
    : config.formUrl.trim();
  const viewSourceCommand = (normalizedViewUrl || pinnedFormUrl)
    ? `view-source:${normalizedViewUrl || pinnedFormUrl}`
    : '';
  const activeFieldCount = config.fields.filter(
    (f) => f.role !== 'ignore',
  ).length;
  const isReadyForAutoSubmit =
    Boolean(pinnedFormUrl) &&
    activeFieldCount > 0 &&
    !config.requiresLogin &&
    !config.hasFileUpload;

  const handleInspectUrl = async (overrideUrl?: string) => {
    const targetUrl = (overrideUrl ?? urlInput).trim();
    if (!targetUrl) return;
    setIsInspecting(true);
    setStatusBanner(null);

    try {
      const response = await fetch('/api/form/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formUrl: targetUrl }),
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        const localNorm = normalizeGoogleFormUrl(targetUrl);
        if (localNorm.valid && localNorm.viewformUrl) {
          setUrlInput(localNorm.viewformUrl);
          await persistFixedConfigNow({
            ...config,
            formUrl: localNorm.viewformUrl,
            lastInspectedAt: new Date().toISOString(),
          });
          setIsEditingFixedUrl(false);
          setStatusBanner({
            tone: 'success',
            text: 'Link Tetap berhasil disimpan! Gunakan tab Link Pre-Fill di bawah untuk mengimpor dan mengunci Kolom Tetap langsung dari perangkat ini.',
          });
          return;
        }
        setStatusBanner({
          tone: 'error',
          text: localNorm.error || 'Format URL Google Form tidak valid. Gunakan link lengkap docs.google.com/forms/...',
        });
        return;
      }

      const data = (await response.json()) as {
        ok?: boolean;
        requiresLogin?: boolean;
        viewformUrl?: string;
        formTitle?: string;
        hasFileUpload?: boolean;
        fields?: FormFieldMapping[];
        syncedPrayerWindows?: FormConfig['prayerWindows'];
        message?: string;
        error?: string;
      };

      if (!response.ok) {
        setStatusBanner({
          tone: 'error',
          text: data.error || 'Gagal memeriksa URL Google Form.',
        });
        return;
      }

      const resolvedUrl =
        data.viewformUrl ||
        normalizeGoogleFormUrl(targetUrl).viewformUrl ||
        targetUrl;
      setUrlInput(resolvedUrl);

      if (data.requiresLogin) {
        await persistFixedConfigNow({
          ...config,
          formUrl: resolvedUrl,
          requiresLogin: true,
          lastInspectedAt: new Date().toISOString(),
        });
        setIsEditingFixedUrl(false);
        setStatusBanner({
          tone: 'warning',
          text:
            data.message ||
            'Link sudah disimpan sebagai Link Tetap, tetapi Google Form ini mewajibkan login Google. Matikan "Batasi ke 1 tanggapan / Wajib login" di setelan Google Form agar bisa kirim otomatis langsung dari web, atau impor kolom via Link Pre-Fill di bawah.',
        });
        return;
      }

      const isSameForm = resolvedUrl === config.formUrl;
      const keepLockedFields =
        isSameForm && Boolean(config.fieldsLocked) && config.fields.length > 0;
      const inspectedFields = data.fields ?? [];
      const mergedFields = keepLockedFields
        ? config.fields.map((existing) => {
            const matched = inspectedFields.find(
              (f) => f.entryId === existing.entryId,
            );
            if (!matched) return existing;
            return {
              ...existing,
              options:
                existing.options.length > 0 ? existing.options : matched.options,
              fieldType:
                existing.fieldType === 'unknown'
                  ? matched.fieldType
                  : existing.fieldType,
            };
          })
        : inspectedFields;

      await persistFixedConfigNow({
        ...config,
        formUrl: resolvedUrl,
        formTitle: data.formTitle || config.formTitle,
        requiresLogin: false,
        hasFileUpload: Boolean(data.hasFileUpload),
        autoSubmitOnUpload: true,
        fields: mergedFields,
        fieldsLocked: keepLockedFields ? true : mergedFields.length > 0,
        prayerWindows: data.syncedPrayerWindows ?? config.prayerWindows,
        lastInspectedAt: new Date().toISOString(),
      });
      setIsEditingFixedUrl(false);
      setStatusBanner({
        tone: 'success',
        text: keepLockedFields
          ? `Link Tetap aktif & ${mergedFields.length} Kolom Tetap Anda tetap dipertahankan.`
          : data.hasFileUpload
            ? `Link Tetap tersimpan (${mergedFields.length} kolom). Karena form memakai unggah file Google, kirim langsung memakai "Buka Form Terisi" atau ganti ke kolom Jawaban Singkat "Link Foto" untuk kirim 100% otomatis dari web.`
            : `Link Tetap tersimpan & ${mergedFields.length} kolom terdeteksi sebagai Kolom Tetap! Setiap foto yang diunggah sekarang bisa langsung dikirim otomatis dari web ini.`,
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat menghubungi server.',
      });
    } finally {
      setIsInspecting(false);
    }
  };

  const handleExtractFromHtml = (sourceText?: string) => {
    setStatusBanner(null);
    const raw = (sourceText ?? htmlInput).trim();
    const parsed = parseGoogleFormHtml(raw, config.prayerWindows);
    if (!parsed.ok) {
      setStatusBanner({
        tone: 'error',
        text: parsed.error || 'Gagal mengekstrak kolom dari kode sumber.',
      });
      return;
    }

    const nextUrl = normalizedViewUrl || pinnedFormUrl;
    void persistFixedConfigNow({
      ...config,
      formUrl: nextUrl,
      formTitle: parsed.formTitle,
      hasFileUpload: parsed.hasFileUpload,
      fields: parsed.fields,
      fieldsLocked: true,
      prayerWindows: parsed.syncedPrayerWindows,
      lastInspectedAt: new Date().toISOString(),
    });
    if (nextUrl) setIsEditingFixedUrl(false);
    setHtmlInput('');
    setStatusBanner({
      tone: 'success',
      text: `Link Tetap & ${parsed.fields.length} Kolom Tetap tersimpan dari "${parsed.formTitle}".`,
    });
    setActiveSection('fields');
  };

  const handleExtractFromPrefill = (sourceUrl?: string) => {
    setStatusBanner(null);
    const raw = (sourceUrl ?? prefillInput).trim();
    const parsed = parsePrefilledGoogleFormUrl(raw, config.prayerWindows);
    if (!parsed.ok) {
      setStatusBanner({
        tone: 'error',
        text: parsed.error || 'Link pre-fill tidak valid.',
      });
      return;
    }

    const nextUrl = parsed.viewformUrl || normalizedViewUrl || pinnedFormUrl;
    setUrlInput(nextUrl);
    setIsEditingFixedUrl(false);
    setIsEditingPrefill(false);
    lastPropPrefillRef.current = raw;
    void persistFixedConfigNow({
      ...config,
      formUrl: nextUrl,
      prefillSourceUrl: raw,
      fields: parsed.fields,
      fieldsLocked: true,
      autoSubmitOnUpload: true,
      prayerWindows: parsed.syncedPrayerWindows,
      lastInspectedAt: new Date().toISOString(),
    });
    setPrefillInput('');
    setStatusBanner({
      tone: 'success',
      text: `Link Tetap & ${parsed.fields.length} kolom dari Link Pre-Fill berhasil disimpan sebagai Kolom Tetap permanen.`,
    });
    setActiveSection('fields');
  };

  const handleLockFieldsPermanent = async () => {
    await persistFixedConfigNow({
      ...config,
      fieldsLocked: true,
    });
    setStatusBanner({
      tone: 'success',
      text: `${config.fields.length} kolom berhasil dikunci & disimpan permanen sebagai Kolom Tetap.`,
    });
  };

  const handlePasteClipboardToPrefill = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      setPrefillInput(text.trim());
      if (text.includes('entry.')) {
        handleExtractFromPrefill(text.trim());
      }
    } catch {
      setStatusBanner({
        tone: 'warning',
        text: 'Izin tempel otomatis ditolak browser. Tekan lama kotak di bawah lalu pilih Tempel.',
      });
    }
  };

  const handlePasteClipboardToHtml = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      setHtmlInput(text);
      if (text.includes('FB_PUBLIC_LOAD_DATA_')) {
        handleExtractFromHtml(text);
      }
    } catch {
      setStatusBanner({
        tone: 'warning',
        text: 'Izin tempel otomatis ditolak browser. Tekan lama kotak di bawah lalu pilih Tempel.',
      });
    }
  };

  const handlePasteFormUrl = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return;
      setUrlInput(text);
      if (
        text.startsWith('https://docs.google.com/forms/') ||
        text.startsWith('https://forms.gle/')
      ) {
        void handleInspectUrl(text);
      }
    } catch {
      setStatusBanner({
        tone: 'warning',
        text: 'Izin tempel otomatis ditolak browser. Tekan lama kotak URL lalu pilih Tempel.',
      });
    }
  };

  const handleCopyViewSourceUrl = async () => {
    if (!viewSourceCommand) return;
    try {
      await navigator.clipboard.writeText(viewSourceCommand);
      setCopiedViewSource(true);
      window.setTimeout(() => setCopiedViewSource(false), 2000);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  const handleCopySyncLink = async () => {
    try {
      const shareUrl = encodeConfigToShareUrl(config);
      await navigator.clipboard.writeText(shareUrl);
      setCopiedSyncLink(true);
      window.setTimeout(() => setCopiedSyncLink(false), 2400);
    } catch {
      setStatusBanner({
        tone: 'warning',
        text: 'Gagal menyalin link sinkronisasi dari browser.',
      });
    }
  };

  const handleAddManualField = () => {
    const nextField: FormFieldMapping = {
      id: `manual_${Date.now()}`,
      entryId: 'entry.',
      label: 'Kolom Baru',
      fieldType: 'short_text',
      role: 'date',
      required: true,
      options: [],
      dateFormat: 'YYYY-MM-DD',
      timeFormat: 'HH:MM',
      staticValue: '',
    };
    commitConfig({
      ...config,
      formUrl: normalizedViewUrl || pinnedFormUrl,
      fields: [...config.fields, nextField],
    });
    setActiveSection('fields');
  };

  const handleCreateStandardPreset = () => {
    const base = Date.now();
    const preset: FormFieldMapping[] = [
      {
        id: `preset_date_${base}`,
        entryId: 'entry.',
        label: 'Tanggal Sholat',
        fieldType: 'date',
        role: 'date',
        required: true,
        options: [],
        dateFormat: 'google_date',
      },
      {
        id: `preset_time_${base + 1}`,
        entryId: 'entry.',
        label: 'Jam Sholat',
        fieldType: 'time',
        role: 'time',
        required: true,
        options: [],
        timeFormat: 'google_time',
      },
      {
        id: `preset_prayer_${base + 2}`,
        entryId: 'entry.',
        label: 'Waktu Sholat',
        fieldType: 'radio',
        role: 'prayer',
        required: true,
        options: ['Subuh', 'Dzuhur', 'Ashar', 'Maghrib', 'Isya'],
      },
      {
        id: `preset_photo_${base + 3}`,
        entryId: 'entry.',
        label: 'Link Foto (Google Drive)',
        fieldType: 'short_text',
        role: 'photo_url',
        required: false,
        options: [],
      },
    ];
    commitConfig({
      ...config,
      formUrl: normalizedViewUrl || pinnedFormUrl,
      fields: preset,
    });
    setStatusBanner({
      tone: 'success',
      text: '4 kolom standar (Tanggal, Jam, Waktu Sholat, Link Foto Drive) berhasil dibuat. Tinggal lengkapi angka entry.ID masing-masing.',
    });
    setActiveSection('fields');
  };

  const handleUpdateField = (
    fieldId: string,
    patch: Partial<FormFieldMapping>,
  ) => {
    commitConfig({
      ...config,
      fields: config.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)),
    });
  };

  const handleRemoveField = (fieldId: string) => {
    commitConfig({
      ...config,
      fields: config.fields.filter((f) => f.id !== fieldId),
    });
  };

  const handleUpdatePrayerWindow = (
    index: number,
    patch: Partial<FormConfig['prayerWindows'][number]>,
  ) => {
    const next = config.prayerWindows.map((w, idx) =>
      idx === index ? { ...w, ...patch } : w,
    );
    commitConfig({ ...config, prayerWindows: next });
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Summary */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:rounded-xl sm:p-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
              Atur Google Form & Jadwal
            </h1>
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                Tersimpan
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Link Google Form & pemetaan kolom tersimpan permanen di server dan HP ini.
          </p>
        </div>

        {config.fields.length > 0 && (
          <button
            type="button"
            onClick={onGoToUpload}
            className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:scale-[0.98] sm:min-h-[40px] sm:w-auto sm:rounded-lg"
          >
            Lanjut ke Input Foto
          </button>
        )}
      </div>

      {/* Quick 3-Section Switcher (Keeps HP screen focused & super easy to navigate) */}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1">
        <button
          type="button"
          onClick={() => setActiveSection('form')}
          className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap sm:min-h-[40px] ${
            activeSection === 'form'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          1. Link Form
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('fields')}
          className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap sm:min-h-[40px] ${
            activeSection === 'fields'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          2. Kolom ({activeFieldCount})
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('schedule')}
          className={`min-h-[44px] rounded-lg px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap sm:min-h-[40px] ${
            activeSection === 'schedule'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          3. Jadwal Sholat
        </button>
      </div>

      {statusBanner && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs leading-relaxed ${
            statusBanner.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : statusBanner.tone === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {statusBanner.tone === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          ) : (
            <AlertCircle
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                statusBanner.tone === 'warning'
                  ? 'text-amber-700'
                  : 'text-red-700'
              }`}
            />
          )}
          <p>{statusBanner.text}</p>
        </div>
      )}

      {/* SECTION 1: Fixed Google Form Link & Importer */}
      {activeSection === 'form' && (
        <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:rounded-xl sm:p-5">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">
              Link Tetap Google Form Tujuan
            </h2>
            <p className="text-xs text-slate-500">
              Simpan sekali sebagai link tetap (mendukung link <span className="font-mono">docs.google.com/forms</span> maupun <span className="font-mono">forms.gle</span>). Link tidak akan hilang saat halaman dimuat ulang.
            </p>
          </div>

          {pinnedFormUrl && !isEditingFixedUrl ? (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>Link Tetap Aktif</span>
                    {config.formTitle && (
                      <span className="font-medium text-emerald-700">
                        · {config.formTitle}
                      </span>
                    )}
                  </div>
                  <p className="break-all font-mono text-xs text-slate-700">
                    {pinnedFormUrl}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput(pinnedFormUrl);
                    setIsEditingFixedUrl(true);
                  }}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Ganti Link
                </button>
              </div>

              <p className="text-xs leading-relaxed text-slate-700">
                {isReadyForAutoSubmit ? (
                  <>
                    <span className="font-semibold text-emerald-800">
                      Siap kirim otomatis dari web:
                    </span>{' '}
                    {activeFieldCount} kolom terhubung. Setiap foto yang diunggah langsung dikirim ke Google Form ini tanpa perlu buka tab baru.
                  </>
                ) : config.requiresLogin || config.hasFileUpload ? (
                  <>
                    <span className="font-semibold text-amber-800">
                      Mode form wajib login / unggah file:
                    </span>{' '}
                    untuk kirim 100% otomatis langsung dari web, matikan opsi{' '}
                    <span className="font-semibold">Batasi ke 1 tanggapan / Wajib login</span>{' '}
                    di setelan Google Form dan pakai kolom{' '}
                    <span className="font-semibold">Jawaban Singkat</span> untuk Link Foto Drive.
                  </>
                ) : (
                  <>
                    Link tetap sudah tersimpan. Ketuk{' '}
                    <span className="font-semibold text-slate-900">
                      Periksa Ulang Kolom
                    </span>{' '}
                    untuk membaca kolom Google Form secara otomatis.
                  </>
                )}
              </p>

              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <button
                  type="button"
                  disabled={isInspecting}
                  onClick={() => void handleInspectUrl(pinnedFormUrl)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 sm:min-h-[38px] sm:rounded-lg"
                >
                  {isInspecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  Periksa Ulang Kolom
                </button>
                <a
                  href={pinnedFormUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-[38px] sm:rounded-lg"
                >
                  <ExternalLink className="h-4 w-4" />
                  Buka Form
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopySyncLink()}
                  className="col-span-2 inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-50 sm:col-span-1 sm:min-h-[38px] sm:rounded-lg"
                >
                  {copiedSyncLink ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Link Sinkron Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Salin Link Sinkron Web ↔ App
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="space-y-2.5 sm:flex sm:gap-2.5 sm:space-y-0">
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Tempel link Google Form (docs.google.com/forms/... atau forms.gle/...)"
                  className="min-h-[44px] w-full flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15 sm:rounded-lg sm:text-xs"
                />
                <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
                  <button
                    type="button"
                    disabled={isInspecting || !urlInput.trim()}
                    onClick={() => void handleInspectUrl()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 sm:rounded-lg"
                  >
                    {isInspecting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Lock className="h-4 w-4" />
                    )}
                    Simpan Link Tetap
                  </button>
                  <button
                    type="button"
                    onClick={handlePasteFormUrl}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:rounded-lg"
                  >
                    <ClipboardPaste className="h-4 w-4" />
                    Tempel Link
                  </button>
                </div>
              </div>
              {pinnedFormUrl && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput(pinnedFormUrl);
                      setIsEditingFixedUrl(false);
                    }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    Batal ubah link
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Auto-submit directly from Web toggle */}
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 select-none">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Send className="h-3.5 w-3.5 text-emerald-700" />
                <span>Kirim Otomatis Langsung dari Web</span>
              </div>
              <p className="text-xs text-slate-500">
                Saat foto diunggah dan tanggal + jam berhasil terbaca, data langsung dikirim ke Google Form tetap di atas.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.autoSubmitOnUpload}
              onClick={() =>
                void persistFixedConfigNow({
                  ...config,
                  autoSubmitOnUpload: !config.autoSubmitOnUpload,
                })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 sm:h-6 sm:w-11 ${
                config.autoSubmitOnUpload ? 'bg-emerald-700' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform sm:h-4 sm:w-4 ${
                  config.autoSubmitOnUpload ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </label>

          {/* Mobile-Friendly Importer for Login-Protected Forms */}
          <div className="space-y-4 border-t border-slate-200 pt-5">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900">
                Hubungkan Kolom Form (Jika Form Wajib Login Google)
              </h3>
              <p className="text-xs text-slate-500">
                Pilih cara paling praktis di HP Anda untuk mengambil ID kolom Google Form.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setImportMode('prefill')}
                className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
                  importMode === 'prefill'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Link2 className="h-3.5 w-3.5 shrink-0" />
                Link Pre-Fill
              </button>
              <button
                type="button"
                onClick={() => setImportMode('html')}
                className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
                  importMode === 'html'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="h-3.5 w-3.5 shrink-0" />
                Kode HP/PC
              </button>
              <button
                type="button"
                onClick={() => setImportMode('manual')}
                className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
                  importMode === 'manual'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                Manual
              </button>
            </div>

            {importMode === 'prefill' && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                {config.prefillSourceUrl && !isEditingPrefill ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                          <Lock className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            Kolom Tetap dari Link Pre-Fill ({config.fields.length} kolom)
                          </span>
                        </div>
                        <p className="break-all font-mono text-[11px] text-slate-600">
                          {config.prefillSourceUrl}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPrefillInput(config.prefillSourceUrl ?? '');
                          setIsEditingPrefill(true);
                        }}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Ganti Link Pre-Fill
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveSection('fields')}
                        className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
                      >
                        Lihat & Atur Kolom Tetap ({config.fields.length})
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-xs leading-relaxed text-slate-700">
                      Paling mudah di HP: buka editor Google Form → ketuk titik tiga (⋮) →{' '}
                      <span className="font-semibold text-slate-900">
                        Dapatkan link yang sudah diisi sebelumnya
                      </span>
                      , isi contoh tanggal, jam, dan waktu sholat, lalu salin link-nya dan tempel di sini. Semua kolom otomatis disimpan sebagai{' '}
                      <span className="font-semibold text-emerald-800">Kolom Tetap</span>.
                    </p>

                    <input
                      type="url"
                      value={prefillInput}
                      onChange={(e) => setPrefillInput(e.target.value)}
                      placeholder="Tempel link Pre-Fill (...viewform?usp=pp_url&entry...)"
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-800 focus:border-emerald-700 focus:outline-none sm:rounded-lg sm:text-xs"
                    />

                    <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center sm:justify-end">
                      {config.prefillSourceUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setPrefillInput('');
                            setIsEditingPrefill(false);
                          }}
                          className="inline-flex min-h-[40px] items-center justify-center px-3 text-xs font-medium text-slate-500 hover:text-slate-800 sm:mr-auto"
                        >
                          Batal
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handlePasteClipboardToPrefill}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:rounded-lg"
                      >
                        <ClipboardPaste className="h-4 w-4" />
                        Tempel dari Clipboard
                      </button>
                      <button
                        type="button"
                        disabled={!prefillInput.trim()}
                        onClick={() => handleExtractFromPrefill()}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 sm:rounded-lg"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        Simpan Jadi Kolom Tetap
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {importMode === 'html' && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-slate-700">
                  <li>
                    Bisa lewat Chrome HP maupun laptop: ketuk tombol{' '}
                    <span className="font-semibold text-slate-900">
                      Salin Alamat view-source
                    </span>{' '}
                    di bawah.
                  </li>
                  <li>
                    Buka tab baru di Chrome HP (pastikan sudah login Google), tempel di kolom alamat atas lalu buka (atau tekan{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      Ctrl+U
                    </span>{' '}
                    di laptop).
                  </li>
                  <li>
                    Pilih semua teks lalu Salin, kemudian kembali ke sini dan ketuk{' '}
                    <span className="font-semibold text-slate-900">
                      Tempel & Ekstrak
                    </span>
                    .
                  </li>
                </ol>

                <button
                  type="button"
                  disabled={!viewSourceCommand}
                  onClick={handleCopyViewSourceUrl}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-emerald-700/30 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50 sm:w-auto sm:rounded-lg"
                >
                  {copiedViewSource ? (
                    <>
                      <Check className="h-4 w-4" />
                      Alamat view-source tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      {viewSourceCommand
                        ? 'Salin Alamat view-source untuk Chrome HP'
                        : 'Isi link Google Form dulu di atas'}
                    </>
                  )}
                </button>

                <textarea
                  rows={3}
                  value={htmlInput}
                  onChange={(e) => setHtmlInput(e.target.value)}
                  placeholder="Tempel kode sumber halaman Google Form di sini..."
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 font-mono text-sm text-slate-800 focus:border-emerald-700 focus:outline-none sm:rounded-lg sm:text-xs"
                />

                <div className="grid grid-cols-1 gap-2 sm:flex sm:justify-end">
                  <button
                    type="button"
                    onClick={handlePasteClipboardToHtml}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:rounded-lg"
                  >
                    <ClipboardPaste className="h-4 w-4" />
                    Tempel & Ekstrak
                  </button>
                  <button
                    type="button"
                    disabled={!htmlInput.trim()}
                    onClick={() => handleExtractFromHtml()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 sm:rounded-lg"
                  >
                    Ekstrak Kolom
                  </button>
                </div>
              </div>
            )}

            {importMode === 'manual' && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <p className="text-xs leading-relaxed text-slate-700">
                  Buat langsung 4 kolom standar (Tanggal, Jam, Waktu Sholat, Link Foto Drive) atau tambah kolom satu per satu di tab{' '}
                  <span className="font-semibold text-slate-900">2. Kolom</span>.
                </p>
                <div className="grid grid-cols-1 gap-2 sm:flex">
                  <button
                    type="button"
                    onClick={handleCreateStandardPreset}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 sm:rounded-lg"
                  >
                    <Plus className="h-4 w-4" />
                    Buat 4 Kolom Standar
                  </button>
                  <button
                    type="button"
                    onClick={handleAddManualField}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:rounded-lg"
                  >
                    Tambah 1 Kolom
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* SECTION 2: Field Mapping (Mobile Cards + Desktop Table) */}
      {activeSection === 'fields' && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white sm:rounded-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  Pemetaan Kolom Google Form ({config.fields.length})
                </h2>
                {config.fieldsLocked && config.fields.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    <Lock className="h-3 w-3" />
                    Kolom Tetap
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Cocokkan setiap <span className="font-mono">entry.ID</span> dengan data hasil foto. Semua perubahan tersimpan permanen.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {config.fields.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleLockFieldsPermanent()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Simpan Kolom Tetap
                </button>
              )}
              {config.fields.length === 0 && (
                <button
                  type="button"
                  onClick={handleCreateStandardPreset}
                  className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  4 Kolom Standar
                </button>
              )}
              <button
                type="button"
                onClick={handleAddManualField}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Kolom
              </button>
            </div>
          </div>

          <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600 sm:px-5">
            Untuk input foto otomatis lewat Google Drive, gunakan pertanyaan bertipe <span className="font-semibold text-slate-800">Jawaban Singkat</span> (mis. "Link Foto") di Google Form lalu pilih peran <span className="font-semibold text-emerald-700">Link Foto Google Drive (otomatis)</span>.
          </div>

          {config.fields.length === 0 ? (
            <div className="space-y-3 px-5 py-10 text-center">
              <p className="text-sm font-semibold text-slate-900">
                Belum ada kolom yang dipetakan
              </p>
              <p className="mx-auto max-w-sm text-xs text-slate-500">
                Impor kolom lewat tab <span className="font-semibold">1. Link Form</span> atau ketuk tombol <span className="font-semibold">4 Kolom Standar</span> di atas.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Stacked Field Editors */}
              <div className="divide-y divide-slate-200 md:hidden">
                {config.fields.map((field, index) => (
                  <div key={field.id} className="space-y-3 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">
                        Kolom {index + 1} · {FIELD_TYPE_LABELS[field.fieldType]}
                      </span>
                      <button
                        type="button"
                        aria-label={`Hapus kolom ${field.label}`}
                        onClick={() => handleRemoveField(field.id)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-red-700 active:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Hapus
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-600">
                          Entry ID
                        </label>
                        <input
                          type="text"
                          value={field.entryId}
                          onChange={(e) =>
                            handleUpdateField(field.id, {
                              entryId: e.target.value.trim(),
                            })
                          }
                          placeholder="entry.123456789"
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-600">
                          Nama Pertanyaan
                        </label>
                        <input
                          type="text"
                          value={field.label}
                          onChange={(e) =>
                            handleUpdateField(field.id, { label: e.target.value })
                          }
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                        />
                        {field.options.length > 0 && (
                          <p className="text-xs text-slate-500">
                            Opsi: {field.options.join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-600">
                          Isi Otomatis Dari
                        </label>
                        <select
                          value={field.role}
                          onChange={(e) =>
                            handleUpdateField(field.id, {
                              role: e.target.value as FieldRole,
                            })
                          }
                          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                        >
                          {(Object.keys(ROLE_LABELS) as FieldRole[]).map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                      </div>

                      {field.role === 'date' && (
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600">
                            Format Tanggal
                          </label>
                          <select
                            value={field.dateFormat ?? 'google_date'}
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                dateFormat: e.target.value as DateOutputFormat,
                              })
                            }
                            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                          >
                            <option value="google_date">Kolom Tanggal Google</option>
                            <option value="YYYY-MM-DD">Teks: 2026-12-03</option>
                            <option value="DD/MM/YYYY">Teks: 03/12/2026</option>
                            <option value="DD-MM-YYYY">Teks: 03-12-2026</option>
                            <option value="DD MMMM YYYY">Teks: 3 Desember 2026</option>
                          </select>
                        </div>
                      )}

                      {field.role === 'time' && (
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600">
                            Format Jam
                          </label>
                          <select
                            value={field.timeFormat ?? 'google_time'}
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                timeFormat: e.target.value as TimeOutputFormat,
                              })
                            }
                            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                          >
                            <option value="google_time">Kolom Waktu Google</option>
                            <option value="HH:MM">Teks: 12:15</option>
                            <option value="HH.MM">Teks: 12.15</option>
                            <option value="HH:MM WIB">Teks: 12:15 WIB</option>
                          </select>
                        </div>
                      )}

                      {field.role === 'static' && (
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-600">
                            Nilai Tetap (Otomatis Diisi Tiap Kirim)
                          </label>
                          <input
                            type="text"
                            value={field.staticValue ?? ''}
                            placeholder="Contoh: Nama Lengkap Anda"
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                staticValue: e.target.value,
                              })
                            }
                            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="px-4 py-2.5">Entry ID</th>
                      <th className="px-4 py-2.5">Nama Pertanyaan</th>
                      <th className="px-4 py-2.5">Peran Data</th>
                      <th className="px-4 py-2.5">Format / Nilai Tetap</th>
                      <th className="px-4 py-2.5 text-right">Hapus</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {config.fields.map((field) => (
                      <tr key={field.id} className="align-top">
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            value={field.entryId}
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                entryId: e.target.value.trim(),
                              })
                            }
                            placeholder="entry.123456789"
                            className="w-36 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                          />
                          <p className="mt-1 text-[11px] text-slate-400">
                            {FIELD_TYPE_LABELS[field.fieldType]}
                          </p>
                        </td>

                        <td className="px-4 py-3">
                          <input
                            type="text"
                            value={field.label}
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                label: e.target.value,
                              })
                            }
                            className="w-full min-w-[160px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                          />
                          {field.options.length > 0 && (
                            <p className="mt-1 text-[11px] text-slate-500">
                              Opsi: {field.options.join(' · ')}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <select
                            value={field.role}
                            onChange={(e) =>
                              handleUpdateField(field.id, {
                                role: e.target.value as FieldRole,
                              })
                            }
                            className="w-48 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                          >
                            {(Object.keys(ROLE_LABELS) as FieldRole[]).map(
                              (role) => (
                                <option key={role} value={role}>
                                  {ROLE_LABELS[role]}
                                </option>
                              ),
                            )}
                          </select>
                        </td>

                        <td className="px-4 py-3">
                          {field.role === 'date' && (
                            <select
                              value={field.dateFormat ?? 'google_date'}
                              onChange={(e) =>
                                handleUpdateField(field.id, {
                                  dateFormat: e.target.value as DateOutputFormat,
                                })
                              }
                              className="w-44 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                            >
                              <option value="google_date">
                                Kolom Tanggal Google
                              </option>
                              <option value="YYYY-MM-DD">Teks: 2026-12-03</option>
                              <option value="DD/MM/YYYY">Teks: 03/12/2026</option>
                              <option value="DD-MM-YYYY">Teks: 03-12-2026</option>
                              <option value="DD MMMM YYYY">
                                Teks: 3 Desember 2026
                              </option>
                            </select>
                          )}

                          {field.role === 'time' && (
                            <select
                              value={field.timeFormat ?? 'google_time'}
                              onChange={(e) =>
                                handleUpdateField(field.id, {
                                  timeFormat: e.target.value as TimeOutputFormat,
                                })
                              }
                              className="w-44 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                            >
                              <option value="google_time">
                                Kolom Waktu Google
                              </option>
                              <option value="HH:MM">Teks: 12:15</option>
                              <option value="HH.MM">Teks: 12.15</option>
                              <option value="HH:MM WIB">Teks: 12:15 WIB</option>
                            </select>
                          )}

                          {field.role === 'datetime' && (
                            <span className="text-xs text-slate-500">
                              Format: DD/MM/YYYY HH:MM
                            </span>
                          )}

                          {field.role === 'prayer' && (
                            <span className="text-xs text-slate-500">
                              Mengikuti ejaan di Jadwal Sholat
                            </span>
                          )}

                          {field.role === 'static' && (
                            <input
                              type="text"
                              value={field.staticValue ?? ''}
                              placeholder="Nilai tetap (mis. Nama Anda)"
                              onChange={(e) =>
                                handleUpdateField(field.id, {
                                  staticValue: e.target.value,
                                })
                              }
                              className="w-48 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                            />
                          )}

                          {field.role === 'ignore' && (
                            <span className="text-xs text-slate-400">
                              Tidak dikirim
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            aria-label={`Hapus kolom ${field.label}`}
                            onClick={() => handleRemoveField(field.id)}
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {/* SECTION 3: Prayer Time Windows (Mobile Cards + Desktop Table) */}
      {activeSection === 'schedule' && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white sm:rounded-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Rentang Jam Waktu Sholat & Ejaan Opsi
              </h2>
              <p className="text-xs text-slate-500">
                Sesuaikan jam daerah Anda dan samakan ejaan opsi dengan pilihan di Google Form (mis. Dzuhur vs Zuhur).
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                commitConfig({
                  ...config,
                  prayerWindows: DEFAULT_PRAYER_WINDOWS,
                })
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Default
            </button>
          </div>

          {/* Mobile Stacked Prayer Editor Cards */}
          <div className="divide-y divide-slate-200 md:hidden">
            {config.prayerWindows.map((win, idx) => (
              <div key={win.name} className="space-y-3 p-4">
                <p className="text-sm font-bold text-slate-900">{win.name}</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600">
                      Jam Mulai
                    </label>
                    <input
                      type="time"
                      value={win.start}
                      onChange={(e) =>
                        handleUpdatePrayerWindow(idx, { start: e.target.value })
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-600">
                      Jam Selesai
                    </label>
                    <input
                      type="time"
                      value={win.end}
                      onChange={(e) =>
                        handleUpdatePrayerWindow(idx, { end: e.target.value })
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">
                    Label Opsi di Google Form
                  </label>
                  <input
                    type="text"
                    value={win.formOptionLabel}
                    onChange={(e) =>
                      handleUpdatePrayerWindow(idx, {
                        formOptionLabel: e.target.value,
                      })
                    }
                    placeholder={win.name}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-700 focus:outline-none"
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-2.5">Waktu Sholat</th>
                  <th className="px-5 py-2.5">Jam Mulai</th>
                  <th className="px-5 py-2.5">Jam Selesai</th>
                  <th className="px-5 py-2.5">Label Opsi di Google Form</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {config.prayerWindows.map((win, idx) => (
                  <tr key={win.name}>
                    <td className="px-5 py-2.5 text-xs font-semibold text-slate-900">
                      {win.name}
                    </td>
                    <td className="px-5 py-2.5">
                      <input
                        type="time"
                        value={win.start}
                        onChange={(e) =>
                          handleUpdatePrayerWindow(idx, {
                            start: e.target.value,
                          })
                        }
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-5 py-2.5">
                      <input
                        type="time"
                        value={win.end}
                        onChange={(e) =>
                          handleUpdatePrayerWindow(idx, { end: e.target.value })
                        }
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-700 focus:outline-none"
                      />
                    </td>
                    <td className="px-5 py-2.5">
                      <input
                        type="text"
                        value={win.formOptionLabel}
                        onChange={(e) =>
                          handleUpdatePrayerWindow(idx, {
                            formOptionLabel: e.target.value,
                          })
                        }
                        placeholder={win.name}
                        className="w-full max-w-[220px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
