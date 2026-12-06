import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BookOpen,
  CalendarClock,
  ChevronLeft,
  Download,
  FileText,
  Gavel,
  Layers,
  Pencil,
  Play,
  RotateCcw,
  Save,
  Square,
  Tags,
  Users,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, apiBlob } from '@/lib/api';
import { errorText, safeDetail } from '@/lib/errors';
import { downloadBlob, formatBytes, formatDate, formatDateTime, friendlyProcessingStage, titleCase, truncate } from '@/lib/utils';
import type { CitationItem, DocumentDetail, SummaryResponse, Tag } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, LoadingBlock, PageHeader, Progress, Skeleton, StatusBadge } from '@/components/ui/card';
import { PaginationBar } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger, Dialog, DialogContent, DialogHeader, DialogFooter, ConfirmDialog, Checkbox } from '@/components/ui/overlays';
import { Field, Input, Label } from '@/components/ui/input';
import { PdfViewer } from '@/components/PdfViewer';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';

const TAB_VALUES = ['overview', 'document', 'text', 'passages', 'processing'] as const;
type TabValue = (typeof TAB_VALUES)[number];

export function JudgmentDetailPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tabParam = params.get('tab');
  const tab: TabValue = TAB_VALUES.includes(tabParam as TabValue) ? (tabParam as TabValue) : 'overview';
  const page = Math.max(1, Number(params.get('page') ?? '1'));
  const highlight = params.get('highlight') ?? undefined;
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [textPage, setTextPage] = useState(1);
  const [chunkPage, setChunkPage] = useState(1);

  const { data: doc, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['document', id],
    queryFn: () => api<DocumentDetail>(`/documents/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const data = query.state.data as DocumentDetail | undefined;
      return data && ['QUEUED', 'PROCESSING'].includes(data.status) ? 4000 : false;
    },
  });

  const {
    data: fileBlob,
    isError: fileError,
    refetch: refetchFile,
  } = useQuery({
    queryKey: ['document', id, 'file'],
    queryFn: () => apiBlob(`/documents/${id}/download?inline=true`),
    enabled: Boolean(id) && tab === 'document',
    staleTime: 5 * 60 * 1000,
  });

  const { data: pages, isLoading: pagesLoading } = useQuery({
    queryKey: ['document', id, 'pages', textPage],
    queryFn: () => api<{ items: Array<{ pageNumber: number; text: string; charCount: number; needsOcr: boolean }> }>(`/documents/${id}/pages?pageNumber=${textPage}`),
    enabled: Boolean(id) && tab === 'text' && (doc?.status === 'PROCESSED' || (doc?.status === 'ARCHIVED' && Boolean(doc?.processedAt))),
  });

  const { data: chunks } = useQuery({
    queryKey: ['document', id, 'chunks', chunkPage],
    queryFn: () =>
      api<{ items: Array<{ id: string; pageNumber: number; paragraphIndex: number | null; chunkIndex: number; text: string }>; pagination: unknown }>(
        `/documents/${id}/chunks?page=${chunkPage}&limit=25`,
      ),
    enabled: Boolean(id) && tab === 'passages' && (doc?.status === 'PROCESSED' || (doc?.status === 'ARCHIVED' && Boolean(doc?.processedAt))),
  });

  const setTab = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', value);
    if (value === 'document' && !next.get('page')) next.set('page', '1');
    setParams(next, { replace: true });
  };

  const setPage = (value: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(value));
    setParams(next, { replace: true });
  };

  const retry = useMutation({
    mutationFn: () => api(`/documents/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      notify.success('Processing queued');
      void queryClient.invalidateQueries({ queryKey: ['document', id] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const cancel = useMutation({
    mutationFn: () => api(`/documents/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      notify.success('Processing cancelled');
      void queryClient.invalidateQueries({ queryKey: ['document', id] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const archive = useMutation({
    mutationFn: async () => {
      const action = doc?.status === 'ARCHIVED' ? 'unarchive' : 'archive';
      await api(`/documents/${id}/${action}`, { method: 'POST' });
      return action;
    },
    onSuccess: (action) => {
      notify.success(action === 'unarchive' ? 'Restored from archive' : 'Judgment archived', {
        description: action === 'unarchive' ? 'It is back in your library.' : 'You can restore it at any time.',
      });
      void queryClient.invalidateQueries({ queryKey: ['document', id] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: () => api(`/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      const isComparison = doc?.scope === 'COMPARISON';
      notify.success(isComparison ? 'Comparison judgment removed' : 'Judgment moved to trash', {
        description: isComparison
          ? 'It has been removed from your comparison uploads.'
          : 'It is hidden from your library and can be restored later.',
      });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      navigate(isComparison ? '/analysis/compare' : '/judgments');
    },
    onError: (err: Error) => notify.error(err),
  });

  const download = async () => {
    try {
      const blob = fileBlob ?? (await apiBlob(`/documents/${id}/download`));
      downloadBlob(blob, doc?.originalFileName ?? 'judgment.pdf');
    } catch (err) {
      notify.error(err, 'Could not download judgment');
    }
  };

  if (isLoading) {
    return (
      <div>
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="mt-3 h-4 w-1/2" />
        <Skeleton className="mt-6 h-64 w-full" />
      </div>
    );
  }

  if (isError || !doc) {
    return (
      <div>
        <PageHeader title="Judgment" breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Detail' }]} />
        <Alert variant="danger" title="Judgment unavailable">
          {errorText(error, 'This judgment could not be loaded or does not belong to you.')}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Retry
          </button>
        </Alert>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => navigate('/judgments')}>
          <ChevronLeft /> Back to library
        </Button>
      </div>
    );
  }

  const isComparisonDoc = doc.scope === 'COMPARISON';

  return (
    <div>
      <PageHeader
        title={doc.title}
        breadcrumbs={[
          isComparisonDoc
            ? { label: 'Judgment Comparison', href: '/analysis/compare' }
            : { label: 'Judgment Library', href: '/judgments' },
          { label: truncate(doc.title, 60) },
        ]}
        description={
          [doc.metadata?.court, doc.metadata?.caseNumber, doc.metadata?.decisionDate ? `Decided ${formatDate(doc.metadata.decisionDate)}` : null]
            .filter(Boolean)
            .join(', ') || 'Case details are detected after preparation and can be updated anytime.'
        }
        actions={
          <>
            <StatusBadge status={doc.status} />
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil /> Edit metadata
            </Button>
            <Button variant="outline" size="sm" onClick={() => void download()}>
              <Download /> PDF
            </Button>
            {doc.status === 'FAILED' || doc.status === 'OCR_REQUIRED' ? (
              <Button size="sm" onClick={() => retry.mutate()} loading={retry.isPending}>
                <RotateCcw /> Retry processing
              </Button>
            ) : null}
            {['QUEUED', 'PROCESSING'].includes(doc.status) ? (
              <Button variant="outline" size="sm" onClick={() => cancel.mutate()} loading={cancel.isPending}>
                <Square /> Cancel
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => archive.mutate()} loading={archive.isPending}>
              <Archive /> {doc.status === 'ARCHIVED' ? 'Unarchive' : 'Archive'}
            </Button>
          </>
        }
      />

      {doc.status === 'FAILED' && doc.processingError ? (
        <div className="mb-4">
          <Alert variant="danger" title="Processing failed">
            {doc.processingError}
          </Alert>
        </div>
      ) : null}
      {doc.status === 'OCR_REQUIRED' ? (
        <div className="mb-4">
          <Alert variant="warning" title="Scanned PDF detected">
            {doc.processingError ?? 'This PDF appears to consist of scanned page images rather than selectable text.'} Upload a text-based PDF or ask an administrator to enable scanned-document text recognition.
          </Alert>
        </div>
      ) : null}
      {doc.status === 'PROCESSING' || doc.status === 'QUEUED' ? (
        <div className="mb-4">
          <Alert variant="info" title="Processing in progress">
            {doc.latestJob ? `${doc.latestJob.stage.replace(/_/g, ' ').toLowerCase()}, ${doc.latestJob.progress}% complete` : 'Queued'}
            . This page refreshes automatically.
          </Alert>
        </div>
      ) : null}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4 flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="document">Judgment PDF</TabsTrigger>
          <TabsTrigger value="text">Extracted text</TabsTrigger>
          <TabsTrigger value="passages">Passages</TabsTrigger>
          <TabsTrigger value="processing">Processing</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <OverviewTab doc={doc} onOpenCitation={(citation) => openCitation(navigate, citation)} />
        </TabsContent>

        <TabsContent value="document">
          <div className="space-y-3">
            {highlight ? (
              <Alert variant="info" title="Evidence excerpt">
                <p className="line-clamp-4">{highlight}</p>
              </Alert>
            ) : null}
            {fileBlob ? (
              <PdfViewer
                blob={fileBlob}
                page={page}
                onPageChange={setPage}
                highlight={highlight}
                fileName={doc.originalFileName}
                onDownload={() => void download()}
              />
            ) : fileError ? (
              <Alert variant="danger" title="PDF unavailable">
                This document could not be loaded.{' '}
                <button type="button" className="underline" onClick={() => void refetchFile()}>
                  Retry
                </button>
              </Alert>
            ) : (
              <LoadingBlock label="Preparing secure document access" />
            )}
          </div>
        </TabsContent>

        <TabsContent value="text">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Page-accurate extracted text</CardTitle>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="icon-sm" onClick={() => setTextPage((value) => Math.max(1, value - 1))} disabled={textPage <= 1} aria-label="Previous text page">
                  <ChevronLeft />
                </Button>
                <span className="text-[12px] text-muted-foreground">Page {textPage}</span>
                <Button variant="outline" size="icon-sm" onClick={() => setTextPage((value) => value + 1)} disabled={textPage >= doc.pageCount} aria-label="Next text page">
                  <ChevronLeft className="rotate-180" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {pagesLoading ? (
                <Skeleton className="h-48 w-full" />
              ) : pages?.items.length ? (
                pages.items.map((item) => (
                  <div key={item.pageNumber}>
                    {item.needsOcr ? (
                      <Alert variant="warning" title="This page contains a scanned image">
                        Selectable text could not be read automatically from this page.
                      </Alert>
                    ) : null}
                    <pre className="mt-2 max-h-[60vh] overflow-auto whitespace-pre-wrap font-sans text-[13px] leading-relaxed text-foreground">
                      {item.text || 'No text extracted from this page.'}
                    </pre>
                  </div>
                ))
              ) : doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt)) ? (
                <EmptyState title="No stored text for this page" description="Try another page number." />
              ) : (
                <EmptyState title="Text is available after processing" description="This judgment has not finished processing yet." />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="passages">
          <Card>
            <CardHeader>
              <CardTitle>Searchable passages ({doc.chunkCount})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {chunks?.items.length ? (
                chunks.items.map((chunk) => (
                  <div key={chunk.id} className="rounded-md border border-border p-3">
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <Badge variant="outline">Page {chunk.pageNumber}</Badge>
                      {chunk.paragraphIndex ? <Badge variant="outline">Paragraph {chunk.paragraphIndex}</Badge> : null}
                      <span>Passage #{chunk.chunkIndex + 1}</span>
                    </div>
                    <p className="text-[12.5px] leading-relaxed">{truncate(chunk.text, 500)}</p>
                  </div>
                ))
              ) : (
                <EmptyState title="No passages yet" description="Passages are created during processing." />
              )}
              {chunks ? (
                <PaginationBar
                  pagination={{ total: doc.chunkCount, page: chunkPage, limit: 25, totalPages: Math.ceil(doc.chunkCount / 25), hasNext: chunkPage * 25 < doc.chunkCount, hasPrev: chunkPage > 1 }}
                  onPageChange={setChunkPage}
                />
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="processing">
          <Card>
            <CardHeader>
              <CardTitle>Processing history</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {doc.jobs.length === 0 ? (
                <EmptyState title="No processing jobs" description="Upload the judgment again or retry processing." />
              ) : (
                doc.jobs.map((job) => (
                  <div key={job.id} className="rounded-md border border-border">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={job.status === 'COMPLETED' ? 'success' : job.status === 'FAILED' ? 'danger' : 'warning'} dot>
                          {titleCase(job.status)}
                        </Badge>
                        <span className="text-[12px] text-muted-foreground">{friendlyProcessingStage(job.stage)}</span>
                        {job.attempts > 1 ? <span className="text-[11px] text-muted-foreground">retry {job.attempts}</span> : null}
                      </div>
                      <span className="text-[11px] text-muted-foreground">{formatDateTime(job.createdAt)}</span>
                    </div>
                    <div className="px-3 py-2">
                      <Progress value={job.progress} />
                      {job.error ? (
                        <p className="mt-2 text-[11.5px] text-destructive">
                          {safeDetail(job.error) ?? 'Processing stopped before it finished. Retry to continue.'}
                        </p>
                      ) : null}
                      <ul className="mt-2 max-h-44 space-y-1 overflow-auto text-[11px] text-muted-foreground">
                        {job.logs.map((log) => (
                          <li key={log.id} className="flex gap-2">
                            <span className="w-16 shrink-0 tabular-nums">{new Date(log.createdAt).toLocaleTimeString('en-IN')}</span>
                            <span className={log.level === 'error' ? 'text-destructive' : ''}>
                              {log.level === 'error'
                                ? (safeDetail(log.message) ?? 'This step stopped unexpectedly. Retry processing to continue.')
                                : log.message}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to={`/assistant/new?documentId=${doc.id}`}>
            <BookOpen /> Ask about this judgment
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to={`/analysis/summary?documentId=${doc.id}`}>
            <FileText /> Generate summary
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to={`/analysis/entities?documentId=${doc.id}`}>
            <Users /> Legal entities
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to={`/analysis/timeline?documentId=${doc.id}`}>
            <CalendarClock /> Timeline
          </Link>
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto text-destructive" onClick={() => setDeleteOpen(true)}>
          Delete judgment
        </Button>
      </div>

      <EditMetadataDialog open={editOpen} onOpenChange={setEditOpen} doc={doc} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this judgment?"
        description={`"${doc.title}" will be removed from your library. Saved citations pointing to it may no longer resolve.`}
        confirmLabel="Delete"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

function OverviewTab({ doc, onOpenCitation }: { doc: DocumentDetail; onOpenCitation: (citation: CitationItem) => void }) {
  const queryClient = useQueryClient();
  const summary = doc.summary as SummaryResponse | null;

  const generate = useMutation({
    mutationFn: () => api<SummaryResponse>('/analysis/summary', { method: 'POST', json: { documentId: doc.id, refresh: Boolean(summary) } }),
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
    <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
      <div className="space-y-4">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Case summary</CardTitle>
            <div className="flex items-center gap-2">
              {summary ? (
                <Button size="sm" variant="ghost" asChild>
                  <Link to={`/analysis/summary?documentId=${doc.id}`}>Version history</Link>
                </Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={() => generate.mutate()} loading={generate.isPending} disabled={!processed}>
                {summary ? <RotateCcw /> : <Play />} {summary ? 'Refresh summary' : 'Prepare summary'}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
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
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge variant="success" dot>
                    {citations.length} verified citations
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">Generated {formatDateTime(summary.generatedAt)}</span>
                </div>
                {[
                  ['Case overview', summary.caseOverview],
                  ['Parties', summary.parties],
                  ['Facts', summary.facts],
                  ['Arguments', summary.arguments],
                  ['Judicial reasoning', summary.reasoning],
                  ['Decision', summary.decision],
                ].map(([label, value]) => (
                  <section key={label}>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</h3>
                    <AnswerMarkdown content={value as string} citations={citations} onCitationClick={(citation) => onOpenCitation(citation)} />
                  </section>
                ))}
                {summary.legalIssues.length ? (
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Legal issues</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-[13px]">
                      {summary.legalIssues.map((issue, index) => (
                        <li key={index}>
                          <AnswerMarkdown content={issue} citations={citations} onCitationClick={(citation) => onOpenCitation(citation)} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {summary.observations.length ? (
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Important observations</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-[13px]">
                      {summary.observations.map((item, index) => (
                        <li key={index}>
                          <AnswerMarkdown content={item} citations={citations} onCitationClick={(citation) => onOpenCitation(citation)} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {summary.provisions.length ? (
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Provisions</h3>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {summary.provisions.map((provision) => (
                        <Badge key={provision} variant="outline">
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
            <ul className="divide-y divide-border">
              {doc.related.map((related) => (
                <li key={related.id}>
                  <Link to={`/judgments/${related.id}`} className="block px-5 py-2.5 hover:bg-muted/40">
                    <p className="truncate text-[12.5px] font-medium">{related.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {related.metadata?.court ?? 'Court not recorded'}, {formatDate(related.metadata?.decisionDate)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Extracted metadata</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-[12px]">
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
              <div key={label as string} className="grid grid-cols-[104px_1fr] gap-2">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={value ? 'text-foreground' : 'text-muted-foreground'}>{value || 'Not recorded'}</dd>
              </div>
            ))}
            {doc.metadata?.keywords?.length ? (
              <div>
                <p className="text-muted-foreground">Keywords</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {doc.metadata.keywords.map((keyword) => (
                    <Badge key={keyword} variant="default">
                      {keyword}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
            {doc.tags.length ? (
              <div>
                <p className="text-muted-foreground">Tags</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {doc.tags.map((tag) => (
                    <Badge key={tag.id} variant="default">
                      {tag.name}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
            <p className="pt-1 text-[10.5px] leading-relaxed text-muted-foreground">
              Automatically detected from the judgment text. Use “Edit metadata” to make corrections.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Document</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-[12px]">
            <div className="flex justify-between">
              <span className="text-muted-foreground">File</span>
              <span className="max-w-[180px] truncate">{doc.originalFileName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Size</span>
              <span>{formatBytes(doc.fileSize)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Pages</span>
              <span>{doc.pageCount || '-'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Passages</span>
              <span>{doc.chunkCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Uploaded</span>
              <span>{formatDateTime(doc.uploadedAt)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Processed</span>
              <span>{doc.processedAt ? formatDateTime(doc.processedAt) : '-'}</span>
            </div>
            {doc.metadata?.decisionDate ? (
              <div className="flex justify-between">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Gavel className="size-3" /> Decision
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
            <Button variant="outline" size="sm" asChild>
              <Link to={`/judgments/${doc.id}?tab=document&page=1`}>
                <FileText /> Open PDF viewer
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/judgments/${doc.id}?tab=passages`}>
                <Layers /> Inspect passages
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/assistant/new?documentId=${doc.id}`}>
                <BookOpen /> Ask a question
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/analysis/compare?documentId=${doc.id}`}>
                <Tags /> Compare with another judgment
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function EditMetadataDialog({ open, onOpenChange, doc }: { open: boolean; onOpenChange: (open: boolean) => void; doc: DocumentDetail }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(doc.title);
  const [court, setCourt] = useState(doc.metadata?.court ?? '');
  const [caseNumber, setCaseNumber] = useState(doc.metadata?.caseNumber ?? '');
  const [decisionDate, setDecisionDate] = useState(doc.metadata?.decisionDate ? doc.metadata.decisionDate.slice(0, 10) : '');
  const [judges, setJudges] = useState((doc.metadata?.judges ?? []).join(', '));
  const [sections, setSections] = useState((doc.metadata?.sections ?? []).join(', '));
  const [acts, setActs] = useState((doc.metadata?.acts ?? []).join(', '));
  const [keywords, setKeywords] = useState((doc.metadata?.keywords ?? []).join(', '));
  const [tagIds, setTagIds] = useState<string[]>(doc.tags.map((tag) => tag.id));
  const [newTag, setNewTag] = useState('');

  const { data: tags } = useQuery({
    queryKey: ['tags'],
    queryFn: () => api<{ items: Tag[] }>('/tags'),
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    setTitle(doc.title);
    setCourt(doc.metadata?.court ?? '');
    setCaseNumber(doc.metadata?.caseNumber ?? '');
    setDecisionDate(doc.metadata?.decisionDate ? doc.metadata.decisionDate.slice(0, 10) : '');
    setJudges((doc.metadata?.judges ?? []).join(', '));
    setSections((doc.metadata?.sections ?? []).join(', '));
    setActs((doc.metadata?.acts ?? []).join(', '));
    setKeywords((doc.metadata?.keywords ?? []).join(', '));
    setTagIds(doc.tags.map((tag) => tag.id));
  }, [open, doc]);

  const split = (value: string) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

  const save = useMutation({
    mutationFn: async () => {
      let finalTagIds = [...tagIds];
      if (newTag.trim()) {
        const created = await api<{ id: string }>('/tags', { method: 'POST', json: { name: newTag.trim() } });
        finalTagIds = [...new Set([...finalTagIds, created.id])];
      }
      return api(`/documents/${doc.id}`, {
        method: 'PATCH',
        json: {
          title: title.trim(),
          court: court.trim() || null,
          caseNumber: caseNumber.trim() || null,
          decisionDate: decisionDate ? new Date(`${decisionDate}T00:00:00.000Z`).toISOString() : null,
          judges: split(judges),
          sections: split(sections),
          acts: split(acts),
          keywords: split(keywords),
          tagIds: finalTagIds,
        },
      });
    },
    onSuccess: () => {
      notify.success('Metadata updated');
      void queryClient.invalidateQueries({ queryKey: ['document', doc.id] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['tags'] });
      onOpenChange(false);
    },
    onError: (err: Error) => notify.error(err),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader title="Edit judgment metadata" description="Correct extracted values. These fields drive filtering and citations." />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          <Field label="Court">
            <Input value={court} onChange={(event) => setCourt(event.target.value)} placeholder="Supreme Court of India" />
          </Field>
          <Field label="Case number">
            <Input value={caseNumber} onChange={(event) => setCaseNumber(event.target.value)} />
          </Field>
          <Field label="Decision date">
            <Input type="date" value={decisionDate} onChange={(event) => setDecisionDate(event.target.value)} />
          </Field>
          <Field label="Judges (comma separated)">
            <Input value={judges} onChange={(event) => setJudges(event.target.value)} />
          </Field>
          <Field label="Acts (comma separated)" className="sm:col-span-2">
            <Input value={acts} onChange={(event) => setActs(event.target.value)} />
          </Field>
          <Field label="Sections / provisions (comma separated)" className="sm:col-span-2">
            <Input value={sections} onChange={(event) => setSections(event.target.value)} />
          </Field>
          <Field label="Keywords (comma separated)" className="sm:col-span-2">
            <Input value={keywords} onChange={(event) => setKeywords(event.target.value)} />
          </Field>
        </div>

        <div className="mt-4">
          <Label>Tags</Label>
          <div className="mt-2 flex flex-wrap gap-3">
            {(tags?.items ?? []).map((tag) => (
              <Checkbox
                key={tag.id}
                label={`${tag.name} (${tag.documentCount})`}
                checked={tagIds.includes(tag.id)}
                onCheckedChange={(checked) =>
                  setTagIds((current) => (checked ? [...current, tag.id] : current.filter((id) => id !== tag.id)))
                }
              />
            ))}
            {!tags?.items.length ? <p className="text-[11px] text-muted-foreground">No tags yet. Create one below.</p> : null}
          </div>
          <div className="mt-2 flex gap-2">
            <Input value={newTag} onChange={(event) => setNewTag(event.target.value)} placeholder="Create a new tag" className="max-w-xs" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            <Save /> Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
