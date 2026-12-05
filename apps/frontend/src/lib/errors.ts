/**
 * Turns anything the app can throw into copy we are willing to show a person.
 *
 * Raw backend responses and runtime messages are never rendered: they leak SQL,
 * stack frames, hostnames, provider names and internal error codes. Everything
 * that reaches the UI goes through `describeError`, `errorText` or `safeDetail`.
 */

export interface FriendlyError {
  /** Short headline, safe to use as a toast title. */
  title: string;
  /** One calm sentence explaining what the person can do next. */
  description: string;
  /** A safe, human-readable detail returned by the API, when one survived. */
  detail?: string;
}

const OFFLINE: FriendlyError = {
  title: "You're offline",
  description: 'Reconnect to the internet and try again.',
};

const TIMEOUT: FriendlyError = {
  title: 'That took too long',
  description: 'The request timed out. Please try again.',
};

const SESSION: FriendlyError = {
  title: 'Your session has ended',
  description: 'Sign in again to continue where you left off.',
};

const FORBIDDEN: FriendlyError = {
  title: "That isn't available for your account",
  description: "Your account doesn't have permission to do that.",
};

const NOT_FOUND: FriendlyError = {
  title: "We couldn't find that",
  description: 'It may have been moved, deleted or you may not have access to it.',
};

const CONFLICT: FriendlyError = {
  title: 'That already exists',
  description: 'Refresh the page to see what is already there.',
};

const VALIDATION: FriendlyError = {
  title: 'Please check the details',
  description: "Some of the information isn't valid. Review it and try again.",
};

const TOO_LARGE: FriendlyError = {
  title: 'That file is too large',
  description: 'Upload a smaller file and try again.',
};

const UNSUPPORTED: FriendlyError = {
  title: "That file can't be used",
  description: 'Check the file type and try again.',
};

const RATE_LIMIT: FriendlyError = {
  title: 'Just a moment',
  description: 'Too many attempts. Wait a minute, then try again.',
};

const UNAVAILABLE: FriendlyError = {
  title: 'Temporarily unavailable',
  description: 'This service is catching up. Try again in a moment.',
};

const SERVER: FriendlyError = {
  title: 'Something went wrong on our side',
  description: 'This is not your fault. Please try again in a moment.',
};

const UNKNOWN: FriendlyError = {
  title: 'Something went wrong',
  description: 'Please try again. If it keeps happening, contact support.',
};

/**
 * Markers of implementation detail. A message containing any of these is never
 * shown, even if the API marked it as a client error.
 */
const TECHNICAL: RegExp[] = [
  /prisma/i,
  /\bSQL\b/i,
  /select\s.+\sfrom\s/i,
  /ECONN|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|EPIPE/i,
  /node_modules/i,
  /\.(tsx?|jsx?):\d+/,
  /\bat\s[\w$.<>]+\s?\(/,
  /\bstack\b/i,
  /\bundefined\b/i,
  /\bnull\b/i,
  /\bNaN\b/i,
  /\b(?:Type|Reference|Syntax|Range|Eval)Error\b/,
  /\bError:/,
  /failed to fetch/i,
  /networkerror/i,
  /\bHTTP\b/i,
  /\bstatus\s?\d{3}\b/i,
  /\b[a-z]+_[a-z_]+\b/,
  /\b[A-Z]{2,}_[A-Z_]+\b/,
  /\broute\b/i,
  /\brequest body\b/i,
  /validation failed/i,
  /\bdatabase\b/i,
  /\bquery\b/i,
  /\brecord\b/i,
  /\binternal\b/i,
  /unexpected/i,
  /\bredis\b|\bbullmq\b|\bminio\b|\bpostgres\b|\bworkerd?\b/i,
  /<[a-z!/]/i,
  /[{}]|\[object/i,
  /localhost|127\.0\.0\.1|:\d{4}\b/,
];

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function codeOf(input: unknown): string {
  if (!isRecord(input)) return '';
  const code = input.code;
  return typeof code === 'string' ? code : '';
}

function statusOf(input: unknown): number | undefined {
  if (typeof Response !== 'undefined' && input instanceof Response) return input.status;
  if (!isRecord(input)) return undefined;
  for (const key of ['status', 'statusCode']) {
    const value = input[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

function rawMessage(input: unknown): string {
  if (typeof input === 'string') return input;
  if (isRecord(input)) {
    const message = input.message;
    if (typeof message === 'string') return message;
  }
  return '';
}

export function isAbort(input: unknown): boolean {
  return input instanceof Error && (input.name === 'AbortError' || input.name === 'CanceledError');
}

/**
 * Returns the server's message only when it reads like human copy aimed at the
 * person using the app. Anything technical, overlong or oddly shaped is dropped.
 */
export function safeDetail(input: unknown): string | null {
  const message = rawMessage(input);
  if (!message) return null;
  const text = normalize(message);
  if (text.length < 4 || text.length > 160) return null;
  if (!/[a-z]/i.test(text)) return null;
  if (!/^["'A-Z0-9]/.test(text)) return null;
  if (TECHNICAL.some((pattern) => pattern.test(text))) return null;
  return text;
}

/** Maps a thrown value to a headline plus an actionable sentence. */
export function describeError(input: unknown): FriendlyError | null {
  if (isAbort(input)) return null;

  const status = statusOf(input);
  const code = codeOf(input).toUpperCase();
  const message = rawMessage(input);
  const offline = /failed to fetch|networkerror|load failed|network request failed|err_internet|offline/i.test(message);
  const timeout = /timeout|timed out|taking too long/i.test(message);

  if (status === undefined) {
    if (offline) return OFFLINE;
    if (timeout) return TIMEOUT;
    return UNKNOWN;
  }

  if (status === 0) return offline ? OFFLINE : TIMEOUT;
  if (code === 'INTERNAL_ERROR' || code.startsWith('DB_')) return SERVER;

  if (status === 401) return SESSION;
  if (status === 403) {
    if (code === 'EMAIL_NOT_VERIFIED') {
      return {
        title: 'Email verification required',
        description: 'Verify your email address before accessing your workspace.',
      };
    }
    return FORBIDDEN;
  }
  if (status === 404) return { ...NOT_FOUND, detail: safeDetail(input) ?? undefined };
  if (status === 409) return { ...CONFLICT, detail: safeDetail(input) ?? undefined };
  if (status === 413) return TOO_LARGE;
  if (status === 415) return UNSUPPORTED;
  if (status === 429) return RATE_LIMIT;
  if (status >= 500) return status === 503 ? UNAVAILABLE : SERVER;
  if (status === 400 || status === 422) return { ...VALIDATION, detail: safeDetail(input) ?? undefined };

  return { ...UNKNOWN, detail: safeDetail(input) ?? undefined };
}

/**
 * A single sentence for inline alerts and error panels. Prefers a verified
 * business message, then the friendly explanation, then the caller's fallback.
 */
export function errorText(input: unknown, fallback: string = UNKNOWN.description): string {
  if (isAbort(input)) return fallback;
  const detail = safeDetail(input);
  if (detail) return detail;
  return describeError(input)?.description ?? fallback;
}
