export type PrayerName = 'Subuh' | 'Dzuhur' | 'Ashar' | 'Maghrib' | 'Isya';

export interface PrayerWindow {
  name: PrayerName;
  start: string; // HH:MM (24-hour)
  end: string; // HH:MM (24-hour)
  formOptionLabel: string; // Exact choice label expected by Google Form
}

export type FieldRole =
  | 'date'
  | 'time'
  | 'datetime'
  | 'prayer'
  | 'photo_url'
  | 'static'
  | 'ignore';

export type GoogleFormFieldType =
  | 'short_text'
  | 'paragraph'
  | 'radio'
  | 'dropdown'
  | 'checkbox'
  | 'date'
  | 'time'
  | 'file_upload'
  | 'unknown';

export type DateOutputFormat =
  | 'google_date'
  | 'YYYY-MM-DD'
  | 'DD/MM/YYYY'
  | 'DD-MM-YYYY'
  | 'DD MMMM YYYY';

export type TimeOutputFormat = 'google_time' | 'HH:MM' | 'HH.MM' | 'HH:MM WIB';

export interface FormFieldMapping {
  id: string;
  entryId: string; // e.g. "entry.123456789"
  label: string;
  fieldType: GoogleFormFieldType;
  role: FieldRole;
  required: boolean;
  options: string[];
  dateFormat?: DateOutputFormat;
  timeFormat?: TimeOutputFormat;
  staticValue?: string;
}

export interface FormConfig {
  formUrl: string;
  formTitle: string;
  requiresLogin: boolean;
  hasFileUpload: boolean;
  autoSubmitOnUpload: boolean;
  fields: FormFieldMapping[];
  prayerWindows: PrayerWindow[];
  lastInspectedAt?: string;
  prefillSourceUrl?: string;
  fieldsLocked?: boolean;
}

export type QueueItemStatus =
  | 'analyzing'
  | 'ready'
  | 'submitting'
  | 'submitted'
  | 'needs_login'
  | 'error';

export type TimestampSource = 'photo_watermark' | 'exif' | 'manual' | 'none';

export interface PhotoQueueItem {
  id: string;
  fileName: string;
  previewUrl: string;
  mimeType: string;
  fileSize: number;
  status: QueueItemStatus;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  prayer: PrayerName;
  rawTimestampText: string;
  source: TimestampSource;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
  customValues: Record<string, string>;
  driveStatus?: 'idle' | 'uploading' | 'uploaded' | 'error';
  driveFileId?: string;
  driveFileUrl?: string;
  driveError?: string;
  prefillUrl?: string;
  errorMessage?: string;
  submittedAt?: string;
}

export interface HistoryRecord {
  id: string;
  fileName: string;
  date: string;
  time: string;
  prayer: PrayerName;
  method: 'auto_submit' | 'prefill_link' | 'local_log';
  status: 'submitted' | 'opened_prefill' | 'saved_local';
  prefillUrl: string;
  driveFileUrl?: string;
  formTitle: string;
  createdAt: string;
}
