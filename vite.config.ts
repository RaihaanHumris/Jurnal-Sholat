import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  // Load public Firebase Web Auth config from env vars or local gitignored firebase-applet-config.json
  // so Firebase Auth initializes synchronously inside click gestures (preventing popup blocking)
  // while keeping firebase-applet-config.json excluded from GitHub.
  let fileFirebaseCfg: Record<string, string> = {};
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as Record<
        string,
        unknown
      >;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') fileFirebaseCfg[k] = v;
      }
    }
  } catch {
    fileFirebaseCfg = {};
  }

  const fbApiKey =
    process.env.VITE_FIREBASE_API_KEY ||
    process.env.FIREBASE_API_KEY ||
    fileFirebaseCfg.apiKey ||
    '';
  const fbAuthDomain =
    process.env.VITE_FIREBASE_AUTH_DOMAIN ||
    process.env.FIREBASE_AUTH_DOMAIN ||
    fileFirebaseCfg.authDomain ||
    '';
  const fbProjectId =
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.FIREBASE_PROJECT_ID ||
    fileFirebaseCfg.projectId ||
    '';
  const firebaseWebConfig =
    fbApiKey && fbAuthDomain && fbProjectId
      ? {
          apiKey: fbApiKey,
          authDomain: fbAuthDomain,
          projectId: fbProjectId,
          appId:
            process.env.VITE_FIREBASE_APP_ID ||
            process.env.FIREBASE_APP_ID ||
            fileFirebaseCfg.appId ||
            '',
          storageBucket:
            process.env.VITE_FIREBASE_STORAGE_BUCKET ||
            process.env.FIREBASE_STORAGE_BUCKET ||
            fileFirebaseCfg.storageBucket ||
            '',
          messagingSenderId:
            process.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
            process.env.FIREBASE_MESSAGING_SENDER_ID ||
            fileFirebaseCfg.messagingSenderId ||
            '',
          firestoreDatabaseId:
            process.env.VITE_FIREBASE_DATABASE_ID ||
            process.env.FIREBASE_DATABASE_ID ||
            fileFirebaseCfg.firestoreDatabaseId ||
            '',
        }
      : null;

  return {
    define: {
      __FIREBASE_WEB_CONFIG__: JSON.stringify(firebaseWebConfig),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'CatatSholat — Otomatisasi Catatan Sholat',
          short_name: 'CatatSholat',
          description:
            'Aplikasi web untuk membaca tanggal, jam, dan waktu sholat otomatis dari foto lalu mengirimkannya ke Google Form.',
          theme_color: '#047857',
          background_color: '#F8FAFC',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          lang: 'id',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallbackDenylist: [/^\/api\//, /^\/__\//],
          runtimeCaching: [
            {
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
