import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookmarkPlus, ChevronDown, ExternalLink, FileText } from 'lucide-react';
import { cn, formatDate } from '@/lib/utils';
import type { SearchResult } from '@/types/api';
import { Badge, Button, Card } from '@/components/ui/card';
import { openCitation } from '@/components/CitationList';
import { focusedExcerpt, Highlighted } from './SearchHelpers';

export function SearchResultCard({
  result,
  terms,
  onSave,
}: {
  result: SearchResult;
  terms: string[];
  onSave: (result: SearchResult) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();

  const isTopMatch = result.denseRank === 1 || result.keywordRank === 1 || result.phraseRank === 1;
  const matchLabel =
    result.phraseRank != null
      ? 'Exact phrase'
      : result.denseRank !== null
        ? 'Related meaning'
        : result.keywordRank !== null
          ? 'Word match'
          : null;

  const canExpand = result.excerpt.length > 400;

  return (
    <Card className="p-5 transition-all hover:border-border hover:shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 hidden size-8 shrink-0 items-center justify-center rounded-xl bg-muted/75 text-muted-foreground sm:flex">
              <FileText className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <Link
                to={`/judgments/${result.documentId}`}
                className="text-[14.5px] font-semibold tracking-tight text-foreground transition-colors hover:text-[var(--color-link)] hover:underline"
              >
                {result.documentTitle}
              </Link>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
                <span>{result.court ?? 'Court not recorded'}</span>
                {result.caseNumber ? <span>· {result.caseNumber}</span> : null}
                {result.decisionDate ? <span>· Decided {formatDate(result.decisionDate)}</span> : null}
              </p>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="tabular-nums">
            Page {result.pageNumber}
            {result.paragraphNumber ? ` · ¶ ${result.paragraphNumber}` : ''}
          </Badge>
          {isTopMatch ? (
            <Badge variant="primary" dot>
              Top match
            </Badge>
          ) : null}
          {matchLabel ? <Badge variant="default">{matchLabel}</Badge> : null}
        </div>
      </div>

      <div className="mt-3.5 rounded-2xl border border-border/70 bg-muted/40 px-4 py-3">
        <p className="text-[13px] leading-relaxed text-foreground/90">
          <Highlighted text={expanded ? result.excerpt : focusedExcerpt(result.excerpt, terms, 400)} terms={terms} />
        </p>
        {canExpand ? (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--color-link)] hover:underline"
          >
            <span>{expanded ? 'Show shorter excerpt' : 'Show full passage'}</span>
            <ChevronDown className={cn('size-3 transition-transform', expanded && 'rotate-180')} />
          </button>
        ) : null}
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="pill-sm"
          onClick={() =>
            openCitation(navigate, {
              chunkId: result.chunkId,
              documentId: result.documentId,
              documentTitle: result.documentTitle,
              court: result.court,
              caseNumber: result.caseNumber,
              decisionDate: result.decisionDate,
              pageNumber: result.pageNumber,
              paragraphNumber: result.paragraphNumber,
              excerpt: result.excerpt,
            })
          }
        >
          <ExternalLink /> Open page {result.pageNumber}
        </Button>
        <Button variant="outline" size="pill-sm" onClick={() => onSave(result)}>
          <BookmarkPlus /> Save citation
        </Button>
        <div className="ml-auto flex items-center gap-3 text-[11.5px] text-muted-foreground">
          {result.score > 0 ? (
            <span className="tabular-nums">Relevance {(Math.min(result.score, 1) * 100).toFixed(0)}%</span>
          ) : null}
          {result.pageCount ? <span className="tabular-nums">{result.pageCount} pages</span> : null}
        </div>
      </div>
    </Card>
  );
}
