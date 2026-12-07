import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BookOpen, FileText, Gavel, GitCompareArrows, Layers, Play, RotateCcw } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatBytes, formatDate, formatDateTime } from '@/lib/utils';
import type { CitationItem, DocumentDetail, SummaryResponse } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState } from '@/components/ui/card';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList } from '@/components/CitationList';

export function JudgmentOverviewTab({
  doc,
  onOpenCitation,
}: {
  doc: DocumentDetail;
  onOpenCitation: (citation: CitationItem) => void;
}) {
  const queryClient = useQueryClient();
  const summary = doc.summary as SummaryResponse | null;

  const generate = useMutation({
    mutationFn: () =>
      api<SummaryResponse>('/analysis/summary', {
        method: 'POST',
        json: { documentId: doc.id, refresh: Boolean(summary) },
      }),
    onSuccess: () => {
      notify.success('Summary generated from verified passages');
      void queryClient.invalidateQueries({ queryKey: ['document', doc.id] });
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-cache', doc.id] });
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-versions', doc.id] });
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'summaries'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const citations = useMemo(() => summary?.citations ?? [], [summary]);
  const processed = doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt));

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="min-w-0 space-y-4 lg:col-span-8">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Case summary</CardTitle>
              {summary ? (
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  Generated {formatDateTime(summary.generatedAt)} · {citations.length}{' '}
                  {citations.length === 1 ? 'citation' : 'citations'}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {summary ? (
                <Button size="pill-sm" variant="ghost" asChild>
                  <Link to={`/analysis/summary?documentId=${doc.id}`}>Version history</Link>
                </Button>
              ) : null}
              <Button
                size="pill-sm"
                variant="outline"
                onClick={() => generate.mutate()}
                loading={generate.isPending}
                disabled={!processed}
              >
                {summary ? <RotateCcw /> : <Play />} {summary ? 'Refresh summary' : 'Prepare summary'}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {generate.isError ? (
              <Alert variant="warning" title="Summary update failed">
                {errorText(generate.error, 'Could not refresh the summary.')}
              </Alert>
            ) : null}
            {!processed ? (
              <EmptyState title="Available once prepared" description="This judgment is still being prepared." />
            ) : !summary ? (
              <EmptyState
                title="No summary prepared yet"
                description="Prepare a structured summary covering facts, issues, arguments, reasoning, and the decision with verified citations."
                action={
                  <Button size="sm" onClick={() => generate.mutate()} loading={generate.isPending}>
                    Prepare summary
                  </Button>
                }
              />
            ) : (
              <div className="space-y-5">
                {[
                  ['Case overview', summary.caseOverview],
                  ['Parties', summary.parties],
                  ['Facts', summary.facts],
                  ['Arguments', summary.arguments],
                  ['Judicial reasoning', summary.reasoning],
                  ['Decision', summary.decision],
                ].map(([label, value]) => (
                  <section key={label} className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                      {label}
                    </h3>
                    <AnswerMarkdown
                      content={value as string}
                      citations={citations}
                      onCitationClick={(citation) => onOpenCitation(citation)}
                    />
                  </section>
                ))}
                {summary.legalIssues.length ? (
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                      Legal issues
                    </h3>
                    <ul className="list-disc space-y-1.5 pl-4 text-[13.5px]">
                      {summary.legalIssues.map((issue, index) => (
                        <li key={`${issue.slice(0, 24)}-${index}`}>
                          <AnswerMarkdown
                            content={issue}
                            citations={citations}
                            onCitationClick={(citation) => onOpenCitation(citation)}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {summary.observations.length ? (
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                      Important observations
                    </h3>
                    <ul className="list-disc space-y-1.5 pl-4 text-[13.5px]">
                      {summary.observations.map((item, index) => (
                        <li key={`${item.slice(0, 24)}-${index}`}>
                          <AnswerMarkdown
                            content={item}
                            citations={citations}
                            onCitationClick={(citation) => onOpenCitation(citation)}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {summary.provisions.length ? (
                  <section className="min-w-0 space-y-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                      Provisions
                    </h3>
                    <div className="flex min-w-0 flex-wrap gap-1.5">
                      {summary.provisions.map((provision) => (
                        <Badge
                          key={provision}
                          variant="outline"
                          className="max-w-full whitespace-normal break-words py-1 text-left leading-snug"
                        >
                          {provision}
                        </Badge>
                      ))}
                    </div>
                  </section>
                ) : null}
                <CitationList citations={citations} />
              </div>
            )}
          </CardContent>
        </Card>

        {doc.related.length ? (
          <Card>
            <CardHeader>
              <CardTitle>Related judgments in your library</CardTitle>
            </CardHeader>
            <ul className="divide-y divide-border/80">
              {doc.related.map((related) => (
                <li key={related.id}>
                  <Link to={`/judgments/${related.id}`} className="block px-5 py-3 transition-colors hover:bg-muted/40">
                    <p className="truncate text-[13px] font-medium text-foreground">{related.title}</p>
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {related.metadata?.court ?? 'Court not recorded'} · {formatDate(related.metadata?.decisionDate)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>

      <div className="min-w-0 space-y-4 lg:col-span-4">
        <Card>
          <CardHeader>
            <CardTitle>Extracted metadata</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-[12.5px]">
            {[
              ['Court', doc.metadata?.court],
              ['Case number', doc.metadata?.caseNumber],
              ['Decision date', doc.metadata?.decisionDate ? formatDate(doc.metadata.decisionDate) : null],
              ['Judges', doc.metadata?.judges?.join(', ')],
              ['Petitioners', doc.metadata?.petitioners?.join(', ')],
              ['Respondents', doc.metadata?.respondents?.join(', ')],
              ['Acts', doc.metadata?.acts?.join('; ')],
              ['Sections', doc.metadata?.sections?.join('; ')],
            ].map(([label, value]) => (
              <div key={label as string} className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={value ? 'min-w-0 break-words font-medium text-foreground' : 'min-w-0 text-muted-foreground'}>
                  {value || 'Not recorded'}
                </dd>
              </div>
            ))}
            {doc.metadata?.keywords?.length ? (
              <div className="pt-1">
                <p className="mb-1.5 text-muted-foreground">Keywords</p>
                <div className="flex min-w-0 flex-wrap gap-1.5">
                  {doc.metadata.keywords.map((keyword) => (
                    <Badge
                      key={keyword}
                      variant="default"
                      className="max-w-full whitespace-normal break-words py-1 text-left leading-snug"
                    >
                      {keyword}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
            {doc.tags.length ? (
              <div className="pt-1">
                <p className="mb-1.5 text-muted-foreground">Tags</p>
                <div className="flex min-w-0 flex-wrap gap-1.5">
                  {doc.tags.map((tag) => (
                    <Badge
                      key={tag.id}
                      variant="default"
                      className="max-w-full whitespace-normal break-words py-1 text-left leading-snug"
                    >
                      {tag.name}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
            <p className="border-t border-border/70 pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
              Automatically detected from judgment text. Use “Edit metadata” above to make corrections.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Document details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-[12.5px]">
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">File</span>
              <span className="max-w-[180px] truncate font-medium">{doc.originalFileName}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Size</span>
              <span className="tabular-nums">{formatBytes(doc.fileSize)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Pages</span>
              <span className="tabular-nums">{doc.pageCount || '—'}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Indexed passages</span>
              <span className="tabular-nums">{doc.chunkCount}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Uploaded</span>
              <span>{formatDateTime(doc.uploadedAt)}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Processed</span>
              <span>{doc.processedAt ? formatDateTime(doc.processedAt) : '—'}</span>
            </div>
            {doc.metadata?.decisionDate ? (
              <div className="flex justify-between gap-3">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Gavel className="size-3.5" /> Decision
                </span>
                <span>{formatDate(doc.metadata.decisionDate)}</span>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick actions</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            <Button variant="outline" size="pill-sm" className="justify-start" asChild>
              <Link to={`/judgments/${doc.id}?tab=document&page=1`}>
                <FileText /> Open PDF viewer
              </Link>
            </Button>
            <Button variant="outline" size="pill-sm" className="justify-start" asChild>
              <Link to={`/judgments/${doc.id}?tab=passages`}>
                <Layers /> Inspect passages
              </Link>
            </Button>
            <Button variant="outline" size="pill-sm" className="justify-start" asChild>
              <Link to={`/assistant/new?documentId=${doc.id}`}>
                <BookOpen /> Ask a question
              </Link>
            </Button>
            <Button variant="outline" size="pill-sm" className="justify-start" asChild>
              <Link to={`/analysis/compare?documentId=${doc.id}`}>
                <GitCompareArrows /> Compare with another judgment
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
