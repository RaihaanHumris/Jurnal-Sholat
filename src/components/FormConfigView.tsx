import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Search,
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
  DEFAULT_FORM_URL,
  normalizeGoogleFormUrl,
  parseGoogleFormHtml,
  parsePrefilledGoogleFormUrl,
} from '../lib/googleForm.ts';
import { DEFAULT_PRAYER_WINDOWS } from '../lib/prayerTime.ts';

interface FormConfigViewProps {
  config: FormConfig;
  onChangeConfig: (next: FormConfig) => void;
  onGoToUpload: () => void;
}

type ImportMode = 'html' | 'prefill' | 'manual';

const ROLE_LABELS: Record<FieldRole, string> = {
  date: 'Tanggal dari foto',
  time: 'Jam dari foto',
  datetime: 'Tanggal & Jam gabungan',
  prayer: 'Waktu Sholat (otomatis)',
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
  onGoToUpload,
}: FormConfigViewProps) {
  const [urlInput, setUrlInput] = useState(config.formUrl || DEFAULT_FORM_URL);
  const [isInspecting, setIsInspecting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const [importMode, setImportMode] = useState<ImportMode>('html');
  const [htmlInput, setHtmlInput] = useState('');
  const [prefillInput, setPrefillInput] = useState('');

  const normalizedViewUrl =
    normalizeGoogleFormUrl(urlInput).viewformUrl ?? DEFAULT_FORM_URL;

  const handleInspectUrl = async () => {
    setIsInspecting(true);
    setStatusBanner(null);

    try {
      const response = await fetch('/api/form/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formUrl: urlInput }),
      });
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

      if (data.requiresLogin) {
        onChangeConfig({
          ...config,
          formUrl: data.viewformUrl || normalizedViewUrl,
          requiresLogin: true,
          lastInspectedAt: new Date().toISOString(),
        });
        setStatusBanner({
          tone: 'warning',
          text:
            data.message ||
            'Form ini mewajibkan login Google. Gunakan tab "Kode Sumber (Ctrl+U)" atau "Link Pre-Fill" di bawah untuk mendeteksi semua kolomnya.',
        });
        return;
      }

      onChangeConfig({
        ...config,
        formUrl: data.viewformUrl || normalizedViewUrl,
        formTitle: data.formTitle || config.formTitle,
        requiresLogin: false,
        hasFileUpload: Boolean(data.hasFileUpload),
        fields: data.fields ?? [],
        prayerWindows: data.syncedPrayerWindows ?? config.prayerWindows,
        lastInspectedAt: new Date().toISOString(),
      });
      setStatusBanner({
        tone: 'success',
        text:
          data.message ||
          `Berhasil mendeteksi ${(data.fields ?? []).length} kolom Google Form.`,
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

  const handleExtractFromHtml = () => {
    setStatusBanner(null);
    const parsed = parseGoogleFormHtml(htmlInput, config.prayerWindows);
    if (!parsed.ok) {
      setStatusBanner({
        tone: 'error',
        text: parsed.error || 'Gagal mengekstrak kolom dari kode sumber.',
      });
      return;
    }

    onChangeConfig({
      ...config,
      formUrl: normalizedViewUrl,
      formTitle: parsed.formTitle,
      hasFileUpload: parsed.hasFileUpload,
      fields: parsed.fields,
      prayerWindows: parsed.syncedPrayerWindows,
      lastInspectedAt: new Date().toISOString(),
    });
    setHtmlInput('');
    setStatusBanner({
      tone: 'success',
      text: `Berhasil membaca ${parsed.fields.length} kolom dari "${parsed.formTitle}". Periksa hasil pemetaan di tabel bawah.`,
    });
  };

  const handleExtractFromPrefill = () => {
    setStatusBanner(null);
    const parsed = parsePrefilledGoogleFormUrl(prefillInput, config.prayerWindows);
    if (!parsed.ok) {
      setStatusBanner({
        tone: 'error',
        text: parsed.error || 'Link pre-fill tidak valid.',
      });
      return;
    }

    const nextUrl = parsed.viewformUrl || normalizedViewUrl;
    setUrlInput(nextUrl);
    onChangeConfig({
      ...config,
      formUrl: nextUrl,
      fields: parsed.fields,
      prayerWindows: parsed.syncedPrayerWindows,
      lastInspectedAt: new Date().toISOString(),
    });
    setPrefillInput('');
    setStatusBanner({
      tone: 'success',
      text: `Berhasil mengekstrak ${parsed.fields.length} kolom entry dari link Pre-Fill.`,
    });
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
    onChangeConfig({
      ...config,
      formUrl: normalizedViewUrl,
      fields: [...config.fields, nextField],
    });
  };

  const handleUpdateField = (
    fieldId: string,
    patch: Partial<FormFieldMapping>,
  ) => {
    onChangeConfig({
      ...config,
      fields: config.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)),
    });
  };

  const handleRemoveField = (fieldId: string) => {
    onChangeConfig({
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
    onChangeConfig({ ...config, prayerWindows: next });
  };

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Konfigurasi Google Form & Jadwal Sholat
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Hubungkan kolom Google Form tujuan dan sesuaikan rentang jam waktu sholat.
          </p>
        </div>
        {config.fields.length > 0 && (
          <button
            type="button"
            onClick={onGoToUpload}
            className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
          >
            Lanjut ke Input Foto
          </button>
        )}
      </div>

      {/* Section 1: Form URL & Detection */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900">
            01. Tautan Google Form Tujuan
          </h2>
          <p className="text-xs text-slate-500">
            Masukkan tautan Google Form Anda lalu klik Periksa Form untuk mendeteksi apakah form bersifat publik atau memerlukan login Google.
          </p>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              const norm = normalizeGoogleFormUrl(e.target.value);
              if (norm.valid && norm.viewformUrl) {
                onChangeConfig({ ...config, formUrl: norm.viewformUrl });
              }
            }}
            placeholder="https://docs.google.com/forms/d/e/.../viewform"
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isInspecting}
              onClick={handleInspectUrl}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              {isInspecting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              Periksa Form
            </button>
            <a
              href={normalizedViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Buka Form
            </a>
          </div>
        </div>

        {statusBanner && (
          <div
            className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs ${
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
            <p className="leading-relaxed">{statusBanner.text}</p>
          </div>
        )}

        {/* Importer Tabs for Login-Protected Forms */}
        <div className="border-t border-slate-200 pt-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Hubungkan Kolom Form (Untuk Form yang Mewajibkan Login Google)
              </h3>
              <p className="text-xs text-slate-500">
                Pilih salah satu metode tercepat di bawah agar aplikasi tahu ID setiap kolom di Google Form Anda.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 self-start rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setImportMode('html')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  importMode === 'html'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                Kode Sumber (Ctrl+U)
              </button>
              <button
                type="button"
                onClick={() => setImportMode('prefill')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  importMode === 'prefill'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                Link Pre-Fill
              </button>
              <button
                type="button"
                onClick={() => setImportMode('manual')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  importMode === 'manual'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                Manual
              </button>
            </div>
          </div>

          {importMode === 'html' && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <ol className="list-decimal space-y-1 pl-4 text-xs text-slate-700">
                <li>
                  Klik{' '}
                  <a
                    href={normalizedViewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-emerald-700 underline underline-offset-2"
                  >
                    Buka Form di tab baru
                  </a>{' '}
                  dan pastikan Anda sudah login akun Google sehingga semua pertanyaan muncul.
                </li>
                <li>
                  Di halaman Google Form tersebut, tekan{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    Ctrl + U
                  </span>{' '}
                  (atau klik kanan → <em>View Page Source</em>), lalu tekan{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    Ctrl + A
                  </span>{' '}
                  dan{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    Ctrl + C
                  </span>
                  .
                </li>
                <li>
                  Tempel hasilnya ke kotak di bawah lalu klik{' '}
                  <span className="font-semibold text-slate-900">
                    Ekstrak Kolom Otomatis
                  </span>
                  . Pemrosesan berjalan 100% di browser Anda.
                </li>
              </ol>

              <textarea
                rows={4}
                value={htmlInput}
                onChange={(e) => setHtmlInput(e.target.value)}
                placeholder="Tempel kode sumber HTML halaman Google Form di sini (Ctrl+V)..."
                className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-800 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!htmlInput.trim()}
                  onClick={handleExtractFromHtml}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Ekstrak Kolom Otomatis
                </button>
              </div>
            </div>
          )}

          {importMode === 'prefill' && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <p className="text-xs text-slate-700">
                Jika Anda pemilik form, buka editor Google Form → menu titik tiga (⋮) →{' '}
                <span className="font-semibold text-slate-900">
                  Dapatkan link yang sudah diisi sebelumnya
                </span>
                , isi contoh tanggal, jam, dan waktu sholat, lalu tempel link hasilnya di bawah.
              </p>

              <input
                type="url"
                value={prefillInput}
                onChange={(e) => setPrefillInput(e.target.value)}
                placeholder="https://docs.google.com/forms/d/e/.../viewform?usp=pp_url&entry.123456=2026-12-03&entry.789012=Dzuhur"
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-800 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!prefillInput.trim()}
                  onClick={handleExtractFromPrefill}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Impor dari Link Pre-Fill
                </button>
              </div>
            </div>
          )}

          {importMode === 'manual' && (
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-700">
                Tambahkan kolom <span className="font-mono">entry.XXXX</span> satu per satu di tabel pemetaan di bawah ini.
              </p>
              <button
                type="button"
                onClick={handleAddManualField}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Kolom Manual
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Field Mapping Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              02. Pemetaan Kolom Google Form ({config.fields.length})
            </h2>
            <p className="text-xs text-slate-500">
              Tentukan data mana dari foto yang masuk ke masing-masing{' '}
              <span className="font-mono">entry.ID</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddManualField}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah Kolom
          </button>
        </div>

        {config.fields.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-900">
              Belum ada kolom Google Form yang dipetakan
            </p>
            <p className="mx-auto max-w-md text-xs text-slate-500">
              Klik <span className="font-medium text-slate-700">Periksa Form</span>, tempel Kode Sumber (Ctrl+U), atau masukkan Link Pre-Fill di atas agar semua{' '}
              <span className="font-mono">entry.ID</span> terisi otomatis.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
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
                          handleUpdateField(field.id, { label: e.target.value })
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
                        {(Object.keys(ROLE_LABELS) as FieldRole[]).map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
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
                          <option value="google_date">Kolom Tanggal Google</option>
                          <option value="YYYY-MM-DD">Teks: 2026-12-03</option>
                          <option value="DD/MM/YYYY">Teks: 03/12/2026</option>
                          <option value="DD-MM-YYYY">Teks: 03-12-2026</option>
                          <option value="DD MMMM YYYY">Teks: 3 Desember 2026</option>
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
                          <option value="google_time">Kolom Waktu Google</option>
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
                          Mengikuti ejaan di Bagian 03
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
                        <span className="text-xs text-slate-400">Tidak dikirim</span>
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
        )}
      </section>

      {/* Section 3: Prayer Time Windows & Exact Google Form Labels */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              03. Rentang Jam Waktu Sholat & Ejaan Opsi Form
            </h2>
            <p className="text-xs text-slate-500">
              Aplikasi menentukan waktu sholat dari jam di foto menggunakan rentang di bawah. Pastikan kolom{' '}
              <span className="font-medium text-slate-700">Label Opsi di Google Form</span>{' '}
              sama persis dengan teks pilihan ganda pada form Anda (mis. Dzuhur vs Zuhur).
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onChangeConfig({
                ...config,
                prayerWindows: DEFAULT_PRAYER_WINDOWS,
              })
            }
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Default
          </button>
        </div>

        <div className="overflow-x-auto">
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
                        handleUpdatePrayerWindow(idx, { start: e.target.value })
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
    </div>
  );
}
