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
  onClearHistory: () => void;
  onGoToUpload: () => void;
}

export function HistoryView({
  records,
  onClearHistory,
  onGoToUpload,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [prayerFilter, setPrayerFilter] = useState<'ALL' | PrayerName>('ALL');
  const [confirmClear, setConfirmClear] = useState(false);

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
        r.method === 'auto_submit' ? 'Kirim Otomatis' : 'Form Pre-Fill',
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
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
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
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh CSV
            </button>

            {confirmClear ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="whitespace-nowrap rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white hover:bg-red-800"
                >
                  Ya, Hapus Semua
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Batal
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus Riwayat
              </button>
            )}
          </div>
        )}
      </div>

      {records.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500">
            <ImagePlus className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-bold text-slate-900">
            Belum ada riwayat input
          </h2>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            Setiap foto yang Anda kirim otomatis atau buka melalui tautan form terisi akan tercatat rapi di sini.
          </p>
          <button
            type="button"
            onClick={onGoToUpload}
            className="mt-5 inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
          >
            Unggah Foto Pertama
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          {/* Search & Prayer Filter Toolbar */}
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari tanggal, jam, atau nama foto..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setPrayerFilter('ALL')}
                className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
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
                  className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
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

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-2.5">Tanggal</th>
                  <th className="px-4 py-2.5">Jam</th>
                  <th className="px-4 py-2.5">Waktu Sholat</th>
                  <th className="px-4 py-2.5">Nama Foto</th>
                  <th className="px-4 py-2.5">Metode</th>
                  <th className="px-4 py-2.5 text-right">Form</th>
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
                        <td className="px-4 py-2.5 text-xs text-slate-600 max-w-[200px] truncate">
                          {rec.fileName}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {rec.method === 'auto_submit' ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Kirim otomatis
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                              <ExternalLink className="h-3.5 w-3.5" />
                              Form terisi
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {safeHref !== '#' && (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                            >
                              Buka
                            </a>
                          )}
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
