/**
 * The app's single notification entry point.
 *
 * Screens describe what happened ("Judgment updated") and hand failures here
 * untouched. This module never renders a raw server or runtime message: failures
 * are translated into calm, actionable copy by `describeError`.
 */
import { toast } from 'sonner';
import { describeError } from '@/lib/errors';

export interface NotifyAction {
  label: string;
  onClick: () => void;
}

export interface NotifyOptions {
  description?: string;
  duration?: number;
  id?: string;
  action?: NotifyAction;
}

const DURATION = { success: 3200, info: 4200, warning: 5200, error: 6500 } as const;

/** Formats a count with the right noun: 1 judgment, 3 judgments. */
export function quantity(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Guards against bursts (a flaky network can reject many requests at once). */
const recent = new Map<string, number>();

function shouldSkip(key: string, windowMs = 3000): boolean {
  const now = Date.now();
  const last = recent.get(key);
  if (recent.size > 40) {
    for (const [entry, at] of recent) if (now - at > 30_000) recent.delete(entry);
  }
  recent.set(key, now);
  return last !== undefined && now - last < windowMs;
}

function extras(options: NotifyOptions) {
  return {
    ...(options.description ? { description: options.description } : {}),
    ...(options.id ? { id: options.id } : {}),
    ...(options.action ? { action: { label: options.action.label, onClick: options.action.onClick } } : {}),
  };
}

function success(message: string, options: NotifyOptions = {}) {
  toast.success(message, { ...extras(options), duration: options.duration ?? DURATION.success });
}

function info(message: string, options: NotifyOptions = {}) {
  toast.info(message, { ...extras(options), duration: options.duration ?? DURATION.info });
}

function warning(message: string, options: NotifyOptions = {}) {
  toast.warning(message, { ...extras(options), duration: options.duration ?? DURATION.warning });
}

function loading(message: string, options: NotifyOptions = {}) {
  return toast.loading(message, extras(options));
}

function dismiss(id?: string | number) {
  toast.dismiss(id);
}

/**
 * Reports a failure without exposing the underlying error.
 *
 * - Pass the caught value unchanged: `notify.error(err)`.
 * - Add context to name the action that failed: `notify.error(err, 'Could not archive the judgment')`.
 * - Aborted requests and unusable errors are silently ignored.
 */
function error(input: unknown, contextOrOptions?: string | NotifyOptions, moreOptions?: NotifyOptions) {
  let context: string | undefined;
  let options: NotifyOptions = {};
  if (typeof contextOrOptions === 'string') context = contextOrOptions;
  else if (contextOrOptions) options = contextOrOptions;
  if (moreOptions) options = { ...options, ...moreOptions };

  // Already human copy written by this app (validation hints, streamed statuses).
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) return;
    if (shouldSkip(`copy:${text}`)) return;
    toast.error(context ?? text, {
      ...extras({ ...options, description: context ? (options.description ?? text) : options.description }),
      duration: options.duration ?? DURATION.error,
    });
    return;
  }

  const friendly = describeError(input);
  if (!friendly) return;

  const description = friendly.detail ?? options.description ?? friendly.description;
  if (shouldSkip(`${friendly.title}:${description}`)) return;

  toast.error(context ?? friendly.title, {
    ...extras({ ...options, description }),
    duration: options.duration ?? DURATION.error,
  });
}

export const notify = { success, info, warning, error, loading, dismiss };
