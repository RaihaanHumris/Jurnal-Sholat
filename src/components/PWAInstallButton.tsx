import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Automatically suppress once running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuideModal(true);
  };

  const buttonClasses =
    variant === 'sidebar'
      ? 'flex w-full min-h-[42px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100'
      : 'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 active:scale-[0.98] lg:min-h-[40px] lg:px-3.5';

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={buttonClasses}
      >
        {isInstallable ? (
          <Download className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
        ) : (
          <Smartphone className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
        )}
        <span>{variant === 'sidebar' ? 'Pasang ke Layar Utama' : 'Pasang App'}</span>
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-4 sm:items-center"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-base font-bold text-slate-900">
                  Tambahkan ke Layar Utama HP
                </h3>
                <p className="text-xs text-slate-500">
                  Link Tetap & Kolom Tetap Anda otomatis tetap sama saat dibuka dari aplikasi.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup panduan"
                onClick={() => setShowGuideModal(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 list-decimal space-y-2.5 pl-4 text-xs leading-relaxed text-slate-700">
                <li>
                  Pastikan halaman ini dibuka langsung di browser{' '}
                  <span className="font-semibold text-slate-900">Safari</span>.
                </li>
                <li>
                  Ketuk tombol{' '}
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                    <Share className="h-3.5 w-3.5 text-emerald-700" />
                    Bagikan (Share)
                  </span>{' '}
                  di bagian bawah layar.
                </li>
                <li>
                  Gulir ke bawah lalu pilih{' '}
                  <span className="font-semibold text-slate-900">
                    Tambahkan ke Layar Utama (Add to Home Screen)
                  </span>
                  , lalu ketuk <span className="font-semibold text-slate-900">Tambah</span>.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 list-decimal space-y-2.5 pl-4 text-xs leading-relaxed text-slate-700">
                <li>
                  Buka aplikasi ini langsung di tab{' '}
                  <span className="font-semibold text-slate-900">Google Chrome</span>{' '}
                  (bukan di dalam jendela pratinjau/iframe).
                </li>
                <li>
                  Ketuk ikon menu titik tiga (<span className="font-semibold text-slate-900">⋮</span>) di pojok kanan atas browser.
                </li>
                <li>
                  Pilih{' '}
                  <span className="font-semibold text-slate-900">
                    Tambahkan ke layar utama
                  </span>{' '}
                  atau <span className="font-semibold text-slate-900">Instal aplikasi</span>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};
