import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  ImagePlus,
  Search,
  Trash2,
} from 'lucide-react';
import type { HistoryRecord, PrayerName } from '../types/app.ts';
import { PRAYER_ORDER, formatDateForOutput } from '../lib/prayerTime.ts';

interface HistoryViewProps {
  records: HistoryRecord[];
  onDeleteRecord: (id: string) => void;
  onClearFormSubmitted: () => void;
  onClearHistory: () => void;
  onGoToUpload: () => void;
}

export function HistoryView({
  records,
  onDeleteRecord,
  onClearFormSubmitted,
  onClearHistory,
  onGoToUpload,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [prayerFilter, setPrayerFilter] = useState<'ALL' | PrayerName>('ALL');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmClearForm, setConfirmClearForm] = useState(false);

  const formSubmittedCount = useMemo(
    () =>
      records.filter(
        (r) => r.method === 'auto_submit' || r.method === 'prefill_link',
      ).length,
    [records],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((rec) => {
      if (prayerFilter !== 'ALL' && rec.prayer !== prayerFilter) return false;
      if (!q) return true;
      return (
        rec.fileName.toLowerCase().includes(q) ||
        rec.date.includes(q) ||
        rec.time.includes(q) ||
        rec.prayer.toLowerCase().includes(q) ||
        rec.formTitle.toLowerCase().includes(q)
      );
    });
  }, [records, search, prayerFilter]);

  const handleExportCsv = () => {
    const headers = [
      'Tanggal',
      'Jam',
      'Waktu Sholat',
      'Nama Foto',
      'Link Foto Drive',
      'Metode',
      'Form',
      'Waktu Dicatat',
    ];
    const escapeCsv = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = filtered.map((r) =>
      [
        r.date,
        r.time,
        r.prayer,
        r.fileName,
        r.driveFileUrl ?? '',
        r.method === 'auto_submit'
          ? 'Kirim Otomatis'
          : r.method === 'prefill_link'
            ? 'Form Pre-Fill'
            : 'Catat Lokal',
        r.formTitle,
        r.createdAt,
      ]
        .map(escapeCsv)
        .join(','),
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `riwayat-sholat-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:rounded-xl sm:p-5">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
            Riwayat Input Sholat
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            Total {records.length} catatan tersimpan di perangkat ini
          </p>
        </div>

        {records.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 sm:min-h-[38px] sm:rounded-lg"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>

            {formSubmittedCount > 0 &&
              (confirmClearForm ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearFormSubmitted();
                      setConfirmClearForm(false);
                    }}
                    className="min-h-[42px] whitespace-nowrap rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 sm:min-h-[38px] sm:rounded-lg"
                  >
                    Ya, Bersihkan Form ({formSubmittedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearForm(false)}
                    className="min-h-[42px] whitespace-nowrap rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 sm:min-h-[38px] sm:rounded-lg"
                  >
                    Batal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    setConfirmClearForm(true);
                  }}
                  className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 sm:min-h-[38px] sm:rounded-lg"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Bersihkan Terkirim Form ({formSubmittedCount})
                </button>
              ))}

            {confirmClear ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="min-h-[42px] whitespace-nowrap rounded-xl bg-red-700 px-3 py-2 text-xs font-semibold text-white hover:bg-red-800 sm:min-h-[38px] sm:rounded-lg"
                >
                  Ya, Hapus Semua
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[42px] whitespace-nowrap rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 sm:min-h-[38px] sm:rounded-lg"
                >
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmClearForm(false);
                  setConfirmClear(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-red-700 sm:min-h-[38px] sm:rounded-lg"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus Semua
              </button>
            )}
          </div>
        )}
      </div>

      {records.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center sm:rounded-xl sm:py-16">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500">
            <ImagePlus className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-bold text-slate-900">
            Belum ada riwayat input
          </h2>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
            Setiap foto yang Anda kirim otomatis atau buka lewat tautan form terisi akan tercatat rapi di sini.
          </p>
          <button
            type="button"
            onClick={onGoToUpload}
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl bg-emerald-700 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 sm:rounded-lg"
          >
            Unggah Foto Pertama
          </button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white sm:rounded-xl">
          {/* Search & Prayer Filter Toolbar */}
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:justify-between">
            <div className="relative flex-1 md:max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari tanggal, jam, atau foto..."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-base text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15 sm:min-h-[38px] sm:rounded-lg sm:text-xs"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 sm:rounded-lg">
              <button
                type="button"
                onClick={() => setPrayerFilter('ALL')}
                className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors sm:min-h-[32px] sm:rounded-md ${
                  prayerFilter === 'ALL'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Semua
              </button>
              {PRAYER_ORDER.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPrayerFilter(p)}
                  className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors sm:min-h-[32px] sm:rounded-md ${
                    prayerFilter === p
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Mobile Stacked History List */}
          <div className="divide-y divide-slate-100 md:hidden">
            {filtered.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                Tidak ada catatan yang cocok dengan filter pencarian.
              </p>
            ) : (
              filtered.map((rec) => {
                const safeHref = rec.prefillUrl.startsWith(
                  'https://docs.google.com/forms/',
                )
                  ? rec.prefillUrl
                  : '#';
                const safeDriveHref =
                  rec.driveFileUrl &&
                  rec.driveFileUrl.startsWith('https://drive.google.com/')
                    ? rec.driveFileUrl
                    : '';
                return (
                  <div
                    key={rec.id}
                    className="flex items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-bold text-slate-900">
                        {rec.prayer}
                        <span className="ml-2 font-mono text-xs font-medium text-slate-600 tabular-nums">
                          {rec.time}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {formatDateForOutput(rec.date, 'DD MMMM YYYY')} ·{' '}
                        <span className="truncate">{rec.fileName}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                        {rec.method === 'auto_submit' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Kirim otomatis
                          </span>
                        ) : rec.method === 'local_log' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Tersimpan
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                            <ExternalLink className="h-3.5 w-3.5" />
                            Form terisi
                          </span>
                        )}
                        {safeDriveHref && (
                          <a
                            href={safeDriveHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 underline-offset-2 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Foto Drive
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {safeHref !== '#' && (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[40px] shrink-0 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-emerald-700"
                        >
                          Buka
                        </a>
                      )}
                      <button
                        type="button"
                        aria-label={`Hapus riwayat ${rec.prayer} ${rec.date}`}
                        onClick={() => onDeleteRecord(rec.id)}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 active:bg-red-50 active:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-2.5">Tanggal</th>
                  <th className="px-4 py-2.5">Jam</th>
                  <th className="px-4 py-2.5">Waktu Sholat</th>
                  <th className="px-4 py-2.5">Nama Foto</th>
                  <th className="px-4 py-2.5">Metode</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-xs text-slate-500"
                    >
                      Tidak ada catatan yang cocok dengan filter pencarian.
                    </td>
                  </tr>
                ) : (
                  filtered.map((rec) => {
                    const safeHref = rec.prefillUrl.startsWith(
                      'https://docs.google.com/forms/',
                    )
                      ? rec.prefillUrl
                      : '#';
                    const safeDriveHref =
                      rec.driveFileUrl &&
                      rec.driveFileUrl.startsWith('https://drive.google.com/')
                        ? rec.driveFileUrl
                        : '';
                    return (
                      <tr key={rec.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="font-mono text-xs text-slate-900 tabular-nums">
                            {rec.date}
                          </span>
                          <span className="ml-2 text-xs text-slate-400">
                            {formatDateForOutput(rec.date, 'DD MMMM YYYY')}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                          {rec.time}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {rec.prayer}
                        </td>
                        <td className="max-w-[200px] truncate px-4 py-2.5 text-xs text-slate-600">
                          {rec.fileName}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {rec.method === 'auto_submit' ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Kirim otomatis
                            </span>
                          ) : rec.method === 'local_log' ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Tersimpan
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                              <ExternalLink className="h-3.5 w-3.5" />
                              Form terisi
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {safeDriveHref && (
                              <a
                                href={safeDriveHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                Foto Drive
                              </a>
                            )}
                            {safeHref !== '#' && (
                              <a
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:border-emerald-700 hover:text-emerald-800"
                              >
                                Buka
                              </a>
                            )}
                            <button
                              type="button"
                              aria-label={`Hapus riwayat ${rec.prayer} ${rec.date}`}
                              onClick={() => onDeleteRecord(rec.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
