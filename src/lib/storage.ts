import type { FormConfig, HistoryRecord } from '../types/app.ts';
import { createDefaultFormConfig } from './googleForm.ts';

const CONFIG_STORAGE_KEY = 'catatsholat_form_config_v1';
const HISTORY_STORAGE_KEY = 'catatsholat_history_v1';
const AUTO_SUBMIT_MIGRATION_KEY = 'catatsholat_autosubmit_default_v2';
const CONFIG_CACHE_NAME = 'catatsholat-config-v1';
const CONFIG_CACHE_KEY = '/__catatsholat_fixed_config__.json';

export function normalizeLoadedFormConfig(
  parsed: Partial<FormConfig> | null | undefined,
): FormConfig {
  const defaults = createDefaultFormConfig();
  if (!parsed || typeof parsed !== 'object') {
    return defaults;
  }
  const hasAutoSubmitMigration = Boolean(
    localStorage.getItem(AUTO_SUBMIT_MIGRATION_KEY),
  );
  let autoSubmitOnUpload =
    typeof parsed.autoSubmitOnUpload === 'boolean'
      ? parsed.autoSubmitOnUpload
      : true;
  if (!hasAutoSubmitMigration) {
    autoSubmitOnUpload = true;
    try {
      localStorage.setItem(AUTO_SUBMIT_MIGRATION_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }

  return {
    ...defaults,
    ...parsed,
    autoSubmitOnUpload,
    formUrl: typeof parsed.formUrl === 'string' ? parsed.formUrl : defaults.formUrl,
    formTitle:
      typeof parsed.formTitle === 'string' && parsed.formTitle.trim()
        ? parsed.formTitle
        : defaults.formTitle,
    requiresLogin: Boolean(parsed.requiresLogin),
    hasFileUpload: Boolean(parsed.hasFileUpload),
    fields: Array.isArray(parsed.fields) ? parsed.fields : defaults.fields,
    prayerWindows:
      Array.isArray(parsed.prayerWindows) && parsed.prayerWindows.length === 5
        ? parsed.prayerWindows
        : defaults.prayerWindows,
    prefillSourceUrl:
      typeof parsed.prefillSourceUrl === 'string'
        ? parsed.prefillSourceUrl
        : undefined,
    fieldsLocked: Boolean(parsed.fieldsLocked),
  };
}

export function loadFormConfig(): FormConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(AUTO_SUBMIT_MIGRATION_KEY, '1');
      return createDefaultFormConfig();
    }
    const parsed = JSON.parse(raw) as Partial<FormConfig>;
    return normalizeLoadedFormConfig(parsed);
  } catch {
    return createDefaultFormConfig();
  }
}

export function saveFormConfig(config: FormConfig): void {
  try {
    const serialized = JSON.stringify(config);
    localStorage.setItem(CONFIG_STORAGE_KEY, serialized);
    if (typeof caches !== 'undefined') {
      void caches
        .open(CONFIG_CACHE_NAME)
        .then((cache) =>
          cache.put(
            CONFIG_CACHE_KEY,
            new Response(serialized, {
              headers: { 'Content-Type': 'application/json' },
            }),
          ),
        )
        .catch(() => {
          // Ignore cache storage errors
        });
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadCachedFormConfig(): Promise<FormConfig | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CONFIG_CACHE_NAME);
    const match = await cache.match(CONFIG_CACHE_KEY);
    if (!match) return null;
    const parsed = (await match.json()) as Partial<FormConfig>;
    if (!parsed || (!parsed.formUrl && !(parsed.fields && parsed.fields.length > 0))) {
      return null;
    }
    return normalizeLoadedFormConfig(parsed);
  } catch {
    return null;
  }
}

export function encodeConfigToShareUrl(config: FormConfig): string {
  const payload = {
    formUrl: config.formUrl,
    formTitle: config.formTitle,
    requiresLogin: config.requiresLogin,
    hasFileUpload: config.hasFileUpload,
    autoSubmitOnUpload: config.autoSubmitOnUpload,
    fields: config.fields,
    prayerWindows: config.prayerWindows,
    prefillSourceUrl: config.prefillSourceUrl,
    fieldsLocked: config.fieldsLocked,
  };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const b64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/#cfg=${b64url}`;
}

export function readConfigFromUrlHash(): FormConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const hash = window.location.hash || '';
    const match = /(?:^#|&)cfg=([A-Za-z0-9_-]+)/.exec(hash);
    if (!match) return null;
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Partial<FormConfig>;
    // Clean hash after importing so reload stays tidy
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return normalizeLoadedFormConfig(parsed);
  } catch {
    return null;
  }
}

export async function fetchServerFormConfig(): Promise<FormConfig | null> {
  try {
    const res = await fetch('/api/form/config', { cache: 'no-store' });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      config?: Partial<FormConfig> | null;
    };
    if (!data.ok || !data.config) return null;
    return normalizeLoadedFormConfig(data.config);
  } catch {
    return null;
  }
}

export async function saveServerFormConfig(config: FormConfig): Promise<boolean> {
  try {
    const res = await fetch('/api/form/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function loadHistory(): HistoryRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveHistory(records: HistoryRecord[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(records.slice(0, 300)));
  } catch {
    // Ignore storage quota errors
  }
}
