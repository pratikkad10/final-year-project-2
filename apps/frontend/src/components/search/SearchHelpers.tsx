import { truncate } from '@/lib/utils';

const HIGHLIGHT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'about', 'from', 'that', 'this', 'these', 'those',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how', 'did',
  'does', 'was', 'were', 'are', 'have', 'has', 'had', 'can', 'could', 'would',
  'should', 'will', 'shall', 'may', 'might', 'into', 'onto', 'upon', 'under',
  'over', 'between', 'against', 'through', 'during', 'before', 'after', 'not',
  'but', 'find', 'show', 'tell', 'give', 'list', 'explain', 'hold', 'held',
  'court', 'courts', 'case', 'cases', 'judgment', 'judgments', 'order', 'law',
  'issue', 'issues', 'matter', 'whether', 'regarding', 'respect', 'discuss',
  'discussing',
]);

export function extractHighlightTerms(query: string): string[] {
  const tokens = query.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  const filtered = tokens.filter(
    (token) => !HIGHLIGHT_STOPWORDS.has(token) && (token.length >= 3 || /^\d{2,}$/.test(token)),
  );
  if (filtered.length > 0) return Array.from(new Set(filtered)).slice(0, 12);
  return Array.from(new Set(tokens.filter((token) => token.length >= 3 || /^\d{2,}$/.test(token)))).slice(0, 12);
}

/** Detects natural-language legal questions that benefit from an automatic RAG answer. */
export function isNaturalLanguageQuestion(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length < 3) return false;
  if (trimmed.endsWith('?')) return true;
  if (
    /^(what|why|how|when|where|who|which|explain|summar(?:ise|ize)|compare|tell|did|does|is|are|can|could|would|should|whether|find)\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return trimmed.split(/\s+/).length >= 5;
}

export function focusedExcerpt(text: string, terms: string[], maxLen = 400): string {
  if (text.length <= maxLen || terms.length === 0) return truncate(text, maxLen);
  const lowered = text.toLowerCase();
  let earliest = -1;
  for (const term of terms) {
    const idx = lowered.indexOf(term.toLowerCase());
    if (idx !== -1 && (earliest === -1 || idx < earliest)) earliest = idx;
  }
  if (earliest === -1 || earliest < maxLen - 80) return truncate(text, maxLen);
  const start = Math.max(0, earliest - Math.floor(maxLen / 3));
  const alignedStart = start > 0 ? Math.max(start, text.indexOf(' ', start) + 1 || start) : 0;
  const slice = text.slice(alignedStart, alignedStart + maxLen);
  const prefix = alignedStart > 0 ? '...' : '';
  const suffix = alignedStart + maxLen < text.length ? '...' : '';
  return `${prefix}${slice.trim()}${suffix}`;
}

export function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const branches = terms.map((term) => {
    const stemmed = term.length >= 6 && /[bcdfghjklmnpqrtvwxz]s$/i.test(term) ? term.slice(0, -1) : term;
    const escaped = stemmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return stemmed.length >= 4 ? `${escaped}[a-z0-9]*` : escaped;
  });
  const pattern = new RegExp(`(\\b(?:${branches.join('|')})\\b)`, 'gi');
  const matcher = new RegExp(`^\\b(?:${branches.join('|')})\\b$`, 'i');
  const parts = text.split(pattern);

  let offset = 0;
  return (
    <>
      {parts.map((part) => {
        const startOffset = offset;
        offset += part.length;
        return matcher.test(part) ? (
          <mark
            key={`m-${startOffset}`}
            className="rounded-sm bg-amber-200/75 px-0.5 text-inherit dark:bg-amber-500/30"
          >
            {part}
          </mark>
        ) : (
          <span key={`t-${startOffset}`}>{part}</span>
        );
      })}
    </>
  );
}
