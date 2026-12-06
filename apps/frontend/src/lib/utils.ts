import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '-';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

const MONTH_YEAR_ONLY_RE =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?,?\s+(?:of\s+)?(?:19|20)\d{2}$/i;

export function formatTimelineDate(
  eventDate: string | Date | null | undefined,
  dateText?: string | null,
): string {
  const rawText = dateText?.trim();
  if (eventDate) {
    const date = typeof eventDate === 'string' ? new Date(eventDate) : eventDate;
    if (!Number.isNaN(date.getTime())) {
      if (rawText && MONTH_YEAR_ONLY_RE.test(rawText)) {
        return date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      }
      return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    }
  }
  return rawText || 'Date unclear';
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '-';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function relativeTime(value: string | Date | null | undefined): string {
  if (!value) return '-';
  const date = typeof value === 'string' ? new Date(value) : value;
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(date);
}

export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const PROCESSING_STAGE_LABELS: Record<string, string> = {
  QUEUED: 'Waiting to start',
  VALIDATE_FILE: 'Checking PDF',
  EXTRACT_TEXT: 'Reading pages',
  OCR: 'Scanning pages',
  CLEAN_TEXT: 'Organising text',
  MAP_REFERENCES: 'Mapping page numbers',
  EXTRACT_METADATA: 'Extracting case details',
  CHUNK_TEXT: 'Organising sections',
  GENERATE_EMBEDDINGS: 'Preparing search',
  INDEX_CHUNKS: 'Finalising',
  COMPLETE: 'Completed',
};

const ACTIVITY_LABELS: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.register': 'Account created',
  'auth.logout': 'Signed out',
  'auth.password_changed': 'Password updated',
  'documents.uploaded': 'Judgment uploaded',
  'documents.upload': 'Judgment uploaded',
  'documents.deleted': 'Judgment removed',
  'analysis.summary_generated': 'Case summary prepared',
  'analysis.summary_version_activated': 'Previous summary restored',
  'analysis.summary_version_deleted': 'Summary version removed',
  'analysis.comparison_generated': 'Judgment comparison saved',
  'analysis.manual_comparison_saved': 'Side-by-side comparison saved',
  'analysis.comparison_deleted': 'Comparison removed',
  'analysis.comparisons_cleared': 'Comparison history cleared',
};

export function friendlyActivityLabel(action: string): string {
  const direct = ACTIVITY_LABELS[action.toLowerCase()];
  if (direct) return direct;
  return titleCase(action.replace(/\./g, ' ').replace(/_/g, ' '));
}

export function friendlyDeviceName(userAgent: string | null | undefined): string {
  if (!userAgent) return 'Web browser';
  const ua = userAgent.toLowerCase();
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('opr/') || ua.includes('opera')
      ? 'Opera'
      : ua.includes('chrome/') || ua.includes('crios/')
        ? 'Chrome'
        : ua.includes('firefox/') || ua.includes('fxios/')
          ? 'Firefox'
          : ua.includes('safari/')
            ? 'Safari'
            : 'Web browser';
  const os = ua.includes('windows')
    ? 'Windows'
    : ua.includes('iphone') || ua.includes('ipad')
      ? 'iOS'
      : ua.includes('android')
        ? 'Android'
        : ua.includes('mac os') || ua.includes('macintosh')
          ? 'macOS'
          : ua.includes('linux')
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

export function friendlyProcessingStage(stage: string | null | undefined): string {
  if (!stage) return '-';
  return PROCESSING_STAGE_LABELS[stage.toUpperCase()] ?? titleCase(stage);
}

export function truncate(value: string, length = 160): string {
  if (value.length <= length) return value;
  return `${value.slice(0, length).trimEnd()}...`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
