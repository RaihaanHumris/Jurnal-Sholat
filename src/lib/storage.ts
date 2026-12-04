import type { FormConfig, HistoryRecord } from '../types/app.ts';
import { createDefaultFormConfig } from './googleForm.ts';

const CONFIG_STORAGE_KEY = 'catatsholat_form_config_v1';
const HISTORY_STORAGE_KEY = 'catatsholat_history_v1';
const AUTO_SUBMIT_MIGRATION_KEY = 'catatsholat_autosubmit_default_v2';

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
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchServerFormConfig(): Promise<FormConfig | null> {
  try {
    const res = await fetch('/api/form/config', { cache: 'no-store' });
    if (!res.ok) return null;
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
