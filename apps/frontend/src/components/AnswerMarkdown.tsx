import { Fragment, type ReactNode } from 'react';
import type { CitationItem } from '@/types/api';

interface Props {
  content: string;
  citations: CitationItem[];
  onCitationClick?: (citation: CitationItem, rank: number) => void;
}

const UUID_RE = /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;

/**
 * Removes any residual chunk/citation identifiers, UUIDs, or empty punctuation
 * artifacts so answers and summaries always read cleanly.
 */
export function cleanAnswerText(content: string): string {
  return content
    .replace(/\r\n/g, '\n')
    .replace(/\[\[(?:(?:chunk|cite)\s*:)?[^\]]*\]\]/gi, '')
    .replace(/\[\[[^\]]*$/g, '')
    .replace(/\[(?:chunk|cite)\s*:[^\]]*\]/gi, '')
    .replace(/\b(?:chunk|passage|source|document)\s*id\s*[:=-]?\s*/gi, '')
    .replace(UUID_RE, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/(\d)[ \t]*[\u2013\u2014][ \t]*(\d)/g, '$1-$2')
    .replace(/^([ \t]*[-*\u2022\u00b7])[ \t]*[\u2013\u2014-][ \t]+/gm, '$1 ')
    .replace(/^[ \t]*[-*\u2022\u00b7][ \t]*[\u2013\u2014-]?[ \t]*$/gm, '')
    .replace(/^[ \t]*[\u2022\u00b7\u25e6\u25aa\u2023\u2014\u2013][ \t]+/gm, '- ')
    .replace(/[ \t]*[\u2022\u00b7\u25e6\u25aa\u2023][ \t]*/g, ', ')
    .replace(/([,;:.!?])[ \t]*(?:\u2014|\u2013|--)[ \t]*/g, '$1 ')
    .replace(/(?:[ \t]*\u2014[ \t]*|[ \t]+(?:\u2013|--)[ \t]+)/g, ', ')
    .replace(/\u2013/g, '-')
    .replace(/[ \t]*\u2026[ \t]*(?=$|\n)/g, '.')
    .replace(/\u2026/g, '...')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/,{2,}/g, ',')
    .replace(/([.;:!?]),/g, '$1')
    .replace(/^[ \t]*[,;][ \t]+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n+##\s*Sources\s*$/i, '')
    .trim();
}

function renderInline(text: string, citations: CitationItem[], onCitationClick?: Props['onCitationClick']): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\[(\d{1,2})\])|(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[([^\]]+)\]\((https?:\/\/[^)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    if (match[2]) {
      const rank = Number(match[2]);
      const citation = citations[rank - 1] ?? citations.find((item) => item.rank === rank);
      if (citation) {
        parts.push(
          <button
            key={`cite-${key++}`}
            type="button"
            onClick={() => onCitationClick?.(citation, rank)}
            className="mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-border bg-muted px-1.5 align-super text-[10px] font-semibold text-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground"
            title={`Source ${rank}: ${citation.documentTitle ?? 'Judgment'}${citation.pageNumber ? `, page ${citation.pageNumber}` : ''}`}
            aria-label={`Open citation ${rank}`}
          >
            {rank}
          </button>,
        );
      } else {
        parts.push(match[0]);
      }
    } else if (match[4]) {
      parts.push(<strong key={`b-${key++}`}>{match[4]}</strong>);
    } else if (match[6]) {
      parts.push(
        <code key={`c-${key++}`} className="break-words rounded bg-muted px-1 py-0.5 text-[12px]">
          {match[6]}
        </code>,
      );
    } else if (match[8] && match[9]) {
      parts.push(
        <a
          key={`a-${key++}`}
          href={match[9]}
          target="_blank"
          rel="noreferrer"
          className="break-all text-[var(--color-link)] underline underline-offset-2"
        >
          {match[8]}
        </a>,
      );
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

/**
 * Small, dependency-free Markdown renderer for AI answers. It supports the
 * subset the assistant is instructed to produce and makes numeric citation
 * references interactive.
 */
export function AnswerMarkdown({ content, citations, onCitationClick }: Props) {
  const lines = cleanAnswerText(content).split('\n');
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(
      <p key={`p-${blocks.length}`}>{renderInline(paragraph.join(' '), citations, onCitationClick)}</p>,
    );
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((item, index) => (
      <li key={`li-${blocks.length}-${index}`}>{renderInline(item, citations, onCitationClick)}</li>
    ));
    blocks.push(list.ordered ? <ol key={`ol-${blocks.length}`}>{items}</ol> : <ul key={`ul-${blocks.length}`}>{items}</ul>);
    list = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push(
        <h2 key={`h-${blocks.length}`}>{renderInline(heading[2] ?? '', citations, onCitationClick)}</h2>,
      );
      continue;
    }
    if (/^[-*_]{3,}$/.test(line.trim())) {
      flushParagraph();
      flushList();
      blocks.push(<hr key={`hr-${blocks.length}`} />);
      continue;
    }
    if (line.startsWith('>')) {
      flushParagraph();
      flushList();
      blocks.push(
        <blockquote key={`q-${blocks.length}`}>{renderInline(line.replace(/^>\s?/, ''), citations, onCitationClick)}</blockquote>,
      );
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!list || list.ordered) {
        flushList();
        list = { ordered: false, items: [] };
      }
      list.items.push(bullet[1] ?? '');
      continue;
    }
    const ordered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      flushParagraph();
      if (!list || !list.ordered) {
        flushList();
        list = { ordered: true, items: [] };
      }
      list.items.push(ordered[1] ?? '');
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();

  return (
    <div className="answer-content min-w-0 text-foreground">
      {blocks.map((block, index) => (
        <Fragment key={index}>{block}</Fragment>
      ))}
    </div>
  );
}
