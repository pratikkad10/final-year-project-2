import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookmarkPlus, ExternalLink, GitCompareArrows, Sparkles } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import type { ManualComparisonCase, ManualComparisonResponse } from '@/types/api';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { openCitation } from '@/components/CitationList';

type AspectGroup = 'ALL' | 'META' | 'SUBSTANCE' | 'HOLDING';
type RowKey = 'court' | 'judges' | 'parties' | 'overview' | 'facts' | 'issues' | 'arguments' | 'provisions' | 'reasoning' | 'decision';

const MATRIX_ROWS: Array<{ key: RowKey; label: string; group: Exclude<AspectGroup, 'ALL'> }> = [
  { key: 'court', label: 'Court & Case No.', group: 'META' },
  { key: 'judges', label: 'Judges & Decision Date', group: 'META' },
  { key: 'parties', label: 'Parties', group: 'META' },
  { key: 'overview', label: 'Case Overview', group: 'SUBSTANCE' },
  { key: 'facts', label: 'Facts', group: 'SUBSTANCE' },
  { key: 'issues', label: 'Legal Issues', group: 'SUBSTANCE' },
  { key: 'arguments', label: 'Arguments', group: 'HOLDING' },
  { key: 'provisions', label: 'Acts & Provisions', group: 'HOLDING' },
  { key: 'reasoning', label: 'Judicial Reasoning', group: 'HOLDING' },
  { key: 'decision', label: 'Decision / Holding', group: 'HOLDING' },
];

interface ManualComparisonMatrixProps {
  data: ManualComparisonResponse;
  generatingDocIds: string[];
  savingSnapshot: boolean;
  aiBusy: boolean;
  onGenerateMissing: (docIds: string[]) => void;
  onSaveSnapshot: () => void;
  onRunAi: () => void;
  onOpenSavedAi: (comparisonId: string) => void;
}

export function ManualComparisonMatrix({
  data,
  generatingDocIds,
  savingSnapshot,
  aiBusy,
  onGenerateMissing,
  onSaveSnapshot,
  onRunAi,
  onOpenSavedAi,
}: ManualComparisonMatrixProps) {
  const navigate = useNavigate();
  const [groupFilter, setGroupFilter] = useState<AspectGroup>('ALL');
  const visibleRows = useMemo(
    () => (groupFilter === 'ALL' ? MATRIX_ROWS : MATRIX_ROWS.filter((row) => row.group === groupFilter)),
    [groupFilter],
  );
  const generatingSet = useMemo(() => new Set(generatingDocIds), [generatingDocIds]);
  const hasOverlaps =
    data.overlaps.sharedProvisions.length > 0 ||
    data.overlaps.sharedJudges.length > 0 ||
    data.overlaps.sharedKeywords.length > 0;

  const renderMarkdownOrFallback = (item: ManualComparisonCase, text: string, fallback: string) =>
    text ? (
      <AnswerMarkdown content={text} citations={item.citations} onCitationClick={(c) => openCitation(navigate, c)} />
    ) : (
      <span className="italic text-muted-foreground">{fallback}</span>
    );

  const renderCell = (item: ManualComparisonCase, key: RowKey): ReactNode => {
    const missingText = item.hasSummary ? 'Not recorded' : 'No stored summary yet';
    switch (key) {
      case 'court':
        return (
          <div className="space-y-0.5 text-[12px]">
            <p className="font-medium text-foreground">{item.court ?? 'Court not recorded'}</p>
            <p className="text-[11px] text-muted-foreground">{item.caseNumber ? `${item.caseNumber} • ` : ''}{item.pageCount} pages</p>
          </div>
        );
      case 'judges':
        return (
          <div className="space-y-0.5 text-[12px]">
            <p>{item.judges.length ? item.judges.join(', ') : 'Judges not recorded'}</p>
            <p className="text-[11px] text-muted-foreground">{item.decisionDate ? `Decided ${formatDate(item.decisionDate)}` : 'Date not recorded'}</p>
          </div>
        );
      case 'parties':
        return renderMarkdownOrFallback(item, item.parties, 'Not recorded');
      case 'overview':
        return renderMarkdownOrFallback(item, item.caseOverview, missingText);
      case 'facts':
        return renderMarkdownOrFallback(item, item.facts, missingText);
      case 'issues':
        return item.legalIssues.length ? (
          <ul className="list-disc space-y-1 pl-4">
            {item.legalIssues.map((issue, idx) => (
              <li key={`${item.documentId}-issue-${idx}`}>
                <AnswerMarkdown content={issue} citations={item.citations} onCitationClick={(c) => openCitation(navigate, c)} />
              </li>
            ))}
          </ul>
        ) : <span className="italic text-muted-foreground">{missingText}</span>;
      case 'arguments':
        return renderMarkdownOrFallback(item, item.arguments, missingText);
      case 'provisions':
        return item.provisions.length ? (
          <div className="flex flex-wrap gap-1">
            {item.provisions.map((prov) => <Badge key={`${item.documentId}-${prov}`} variant="outline">{prov}</Badge>)}
          </div>
        ) : <span className="italic text-muted-foreground">None identified</span>;
      case 'reasoning':
        return renderMarkdownOrFallback(item, item.reasoning, missingText);
      case 'decision':
        return renderMarkdownOrFallback(item, item.decision, missingText);
    }
  };

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13.5px] font-semibold">Manual side-by-side comparison</span>
              <Badge variant="success" dot>0 AI tokens</Badge>
              <Badge variant="outline">{data.cases.length} judgments</Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Built directly from per-judgment database records so you can compare combinations without N×N AI calls.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data.missingSummaryDocumentIds.length > 0 ? (
              <Button size="sm" variant="outline" loading={generatingDocIds.length > 0} onClick={() => onGenerateMissing(data.missingSummaryDocumentIds)}>
                <Sparkles /> Generate {data.missingSummaryDocumentIds.length} missing summar{data.missingSummaryDocumentIds.length === 1 ? 'y' : 'ies'}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" loading={savingSnapshot} onClick={onSaveSnapshot}>
              <BookmarkPlus /> Save to history
            </Button>
            {data.savedAiComparisonId ? (
              <Button size="sm" onClick={() => onOpenSavedAi(data.savedAiComparisonId!)}>
                <GitCompareArrows /> View saved AI comparison
              </Button>
            ) : data.cases.length <= 4 ? (
              <Button size="sm" loading={aiBusy} onClick={onRunAi}>
                <GitCompareArrows /> Compare with AI
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {hasOverlaps ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Deterministic cross-judgment overlaps (from database)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 pt-1 text-[11.5px]">
            {data.overlaps.sharedProvisions.slice(0, 8).map((item) => (
              <Badge key={`prov-${item.label}`} variant="primary">{item.label} ({item.documentIds.length}/{data.cases.length})</Badge>
            ))}
            {data.overlaps.sharedJudges.slice(0, 4).map((item) => (
              <Badge key={`judge-${item.label}`} variant="outline">Judge: {item.label} ({item.documentIds.length})</Badge>
            ))}
            {data.overlaps.sharedKeywords.slice(0, 6).map((item) => (
              <Badge key={`kw-${item.label}`} variant="default">{item.label} ({item.documentIds.length})</Badge>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle>Side-by-side matrix</CardTitle>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Comparison aspect filter">
            {([['ALL', 'All'], ['META', 'Metadata'], ['SUBSTANCE', 'Facts & Issues'], ['HOLDING', 'Reasoning & Holding']] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setGroupFilter(key)}
                className={`rounded border px-2 py-0.5 text-[11px] font-medium ${groupFilter === key ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="p-0 sm:p-5 sm:pt-3">
          <div className="divide-y divide-border md:hidden">
            {visibleRows.map((row) => (
              <div key={`m-${row.key}`} className="space-y-2 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{row.label}</p>
                {data.cases.map((item) => (
                  <div key={`m-${item.documentId}-${row.key}`} className="rounded-md border border-border bg-muted/25 p-2.5 text-[12px]">
                    <p className="mb-1 text-[11px] font-semibold">{item.title}</p>
                    {renderCell(item, row.key)}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[140px]">Aspect</TableHead>
                  {data.cases.map((item) => (
                    <TableHead key={`h-${item.documentId}`} className="min-w-[220px] max-w-[320px] whitespace-normal align-top">
                      <div className="space-y-1">
                        <Link to={`/judgments/${item.documentId}?tab=document`} className="inline-flex items-center gap-1 font-semibold text-foreground hover:text-primary hover:underline">
                          <span>{item.title}</span><ExternalLink className="size-3 shrink-0" />
                        </Link>
                        <div className="flex flex-wrap items-center gap-1">
                          {item.hasSummary ? (
                            <Badge variant="outline">Summary v{item.summaryVersion ?? 1}</Badge>
                          ) : (
                            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10.5px]" loading={generatingSet.has(item.documentId)} onClick={() => onGenerateMissing([item.documentId])}>
                              <Sparkles className="size-3" /> Generate summary
                            </Button>
                          )}
                        </div>
                      </div>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((row) => (
                  <TableRow key={`d-${row.key}`}>
                    <TableCell className="align-top text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{row.label}</TableCell>
                    {data.cases.map((item) => (
                      <TableCell key={`d-${item.documentId}-${row.key}`} className="min-w-[220px] max-w-[320px] break-words align-top text-[12px] leading-relaxed">
                        {renderCell(item, row.key)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
