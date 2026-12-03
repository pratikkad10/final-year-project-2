import { Fragment, type ReactNode } from 'react';
import type { CitationItem } from '@/types/api';

interface Props {
  content: string;
  citations: CitationItem[];
  onCitationClick?: (citation: CitationItem, rank: number) => void;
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
            className="mx-0.5 inline-flex h-[17px] min-w-[17px] items-center justify-center rounded bg-accent px-1 align-super text-[10px] font-semibold text-accent-foreground hover:bg-primary hover:text-primary-foreground"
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
        <code key={`c-${key++}`} className="rounded bg-muted px-1 py-0.5 text-[12px]">
          {match[6]}
        </code>,
      );
    } else if (match[8] && match[9]) {
      parts.push(
        <a key={`a-${key++}`} href={match[9]} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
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
  const lines = content.replace(/\r\n/g, '\n').split('\n');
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

  return <div className="answer-content text-foreground">{blocks.map((block, index) => <Fragment key={index}>{block}</Fragment>)}</div>;
}
