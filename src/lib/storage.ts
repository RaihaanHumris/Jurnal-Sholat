import type { FormConfig, HistoryRecord } from '../types/app.ts';
import { createDefaultFormConfig } from './googleForm.ts';

const CONFIG_STORAGE_KEY = 'catatsholat_form_config_v1';
const HISTORY_STORAGE_KEY = 'catatsholat_history_v1';

export function loadFormConfig(): FormConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return createDefaultFormConfig();
    const parsed = JSON.parse(raw) as Partial<FormConfig>;
    const defaults = createDefaultFormConfig();
    return {
      ...defaults,
      ...parsed,
      fields: Array.isArray(parsed.fields) ? parsed.fields : defaults.fields,
      prayerWindows:
        Array.isArray(parsed.prayerWindows) && parsed.prayerWindows.length === 5
          ? parsed.prayerWindows
          : defaults.prayerWindows,
    };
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
