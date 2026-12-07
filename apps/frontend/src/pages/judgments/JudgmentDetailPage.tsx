import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BookOpen,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Pencil,
  RotateCcw,
  Square,
  Users,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, apiBlob } from '@/lib/api';
import { errorText, safeDetail } from '@/lib/errors';
import { downloadBlob, formatDate, formatDateTime, friendlyProcessingStage, titleCase, truncate } from '@/lib/utils';
import type { DocumentDetail } from '@/types/api';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  LoadingBlock,
  PageHeader,
  Progress,
  Skeleton,
  StatusBadge,
} from '@/components/ui/card';
import { PaginationBar } from '@/components/ui/table';
import { ConfirmDialog, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { PdfViewer } from '@/components/PdfViewer';
import { openCitation } from '@/components/CitationList';
import { EditMetadataDialog } from '@/components/judgments/EditMetadataDialog';
import { JudgmentOverviewTab } from '@/components/judgments/JudgmentOverviewTab';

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

  const isReadable = doc?.status === 'PROCESSED' || (doc?.status === 'ARCHIVED' && Boolean(doc?.processedAt));

  const { data: pages, isLoading: pagesLoading } = useQuery({
    queryKey: ['document', id, 'pages', textPage],
    queryFn: () =>
      api<{ items: Array<{ pageNumber: number; text: string; charCount: number; needsOcr: boolean }> }>(
        `/documents/${id}/pages?pageNumber=${textPage}`,
      ),
    enabled: Boolean(id) && tab === 'text' && Boolean(isReadable),
  });

  const { data: chunks } = useQuery({
    queryKey: ['document', id, 'chunks', chunkPage],
    queryFn: () =>
      api<{
        items: Array<{ id: string; pageNumber: number; paragraphIndex: number | null; chunkIndex: number; text: string }>;
        pagination: unknown;
      }>(`/documents/${id}/chunks?page=${chunkPage}&limit=25`),
    enabled: Boolean(id) && tab === 'passages' && Boolean(isReadable),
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
      <div className="space-y-4">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }

  if (isError || !doc) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Judgment"
          breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Detail' }]}
        />
        <Alert variant="danger" title="Judgment unavailable">
          {errorText(error, 'This judgment could not be loaded or does not belong to you.')}{' '}
          <button type="button" className="font-medium underline" onClick={() => void refetch()}>
            Retry
          </button>
        </Alert>
        <Button variant="outline" size="sm" onClick={() => navigate('/judgments')}>
          <ChevronLeft /> Back to library
        </Button>
      </div>
    );
  }

  const isComparisonDoc = doc.scope === 'COMPARISON';

  return (
    <div className="space-y-5">
      <PageHeader
        title={doc.title}
        breadcrumbs={[
          isComparisonDoc
            ? { label: 'Judgment Comparison', href: '/analysis/compare' }
            : { label: 'Judgment Library', href: '/judgments' },
          { label: truncate(doc.title, 60) },
        ]}
        description={
          [
            doc.metadata?.court,
            doc.metadata?.caseNumber,
            doc.metadata?.decisionDate ? `Decided ${formatDate(doc.metadata.decisionDate)}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || 'Case details are detected after preparation and can be updated anytime.'
        }
        meta={<StatusBadge status={doc.status} />}
        actions={
          <>
            <Button variant="outline" size="pill-sm" onClick={() => setEditOpen(true)}>
              <Pencil /> Edit metadata
            </Button>
            <Button variant="outline" size="pill-sm" onClick={() => void download()}>
              <Download /> PDF
            </Button>
            {doc.status === 'FAILED' || doc.status === 'OCR_REQUIRED' ? (
              <Button size="pill-sm" onClick={() => retry.mutate()} loading={retry.isPending}>
                <RotateCcw /> Retry processing
              </Button>
            ) : null}
            {['QUEUED', 'PROCESSING'].includes(doc.status) ? (
              <Button variant="outline" size="pill-sm" onClick={() => cancel.mutate()} loading={cancel.isPending}>
                <Square /> Cancel
              </Button>
            ) : null}
            <Button variant="ghost" size="pill-sm" onClick={() => archive.mutate()} loading={archive.isPending}>
              <Archive /> {doc.status === 'ARCHIVED' ? 'Unarchive' : 'Archive'}
            </Button>
          </>
        }
      />

      {doc.status === 'FAILED' && doc.processingError ? (
        <Alert variant="danger" title="Processing failed">
          {doc.processingError}
        </Alert>
      ) : null}
      {doc.status === 'OCR_REQUIRED' ? (
        <Alert variant="warning" title="Scanned PDF detected">
          {doc.processingError ?? 'This PDF appears to consist of scanned page images rather than selectable text.'} Upload
          a text-based PDF or ask an administrator to enable scanned-document text recognition.
        </Alert>
      ) : null}
      {doc.status === 'PROCESSING' || doc.status === 'QUEUED' ? (
        <Alert variant="info" title="Processing in progress">
          {doc.latestJob
            ? `${doc.latestJob.stage.replace(/_/g, ' ').toLowerCase()}, ${doc.latestJob.progress}% complete`
            : 'Queued'}
          . This page refreshes automatically.
        </Alert>
      ) : null}

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="document">Judgment PDF</TabsTrigger>
          <TabsTrigger value="text">Extracted text</TabsTrigger>
          <TabsTrigger value="passages">Passages</TabsTrigger>
          <TabsTrigger value="processing">Processing</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <JudgmentOverviewTab doc={doc} onOpenCitation={(citation) => openCitation(navigate, citation)} />
        </TabsContent>

        <TabsContent value="document" className="space-y-3">
          {highlight ? (
            <Alert variant="info" title="Cited passage excerpt">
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
              <button type="button" className="font-medium underline" onClick={() => void refetchFile()}>
                Retry
              </button>
            </Alert>
          ) : (
            <LoadingBlock label="Preparing secure document access" />
          )}
        </TabsContent>

        <TabsContent value="text">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Page-accurate extracted text</CardTitle>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setTextPage((value) => Math.max(1, value - 1))}
                  disabled={textPage <= 1}
                  aria-label="Previous text page"
                >
                  <ChevronLeft />
                </Button>
                <span className="min-w-[68px] text-center text-[12px] tabular-nums text-muted-foreground">
                  Page {textPage}
                </span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setTextPage((value) => value + 1)}
                  disabled={textPage >= doc.pageCount}
                  aria-label="Next text page"
                >
                  <ChevronRight />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {pagesLoading ? (
                <Skeleton className="h-48 w-full" />
              ) : pages?.items.length ? (
                pages.items.map((item) => (
                  <div key={item.pageNumber} className="space-y-3">
                    {item.needsOcr ? (
                      <Alert variant="warning" title="This page contains a scanned image">
                        Selectable text could not be read automatically from this page.
                      </Alert>
                    ) : null}
                    <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-2xl border border-border/80 bg-muted/35 p-5 font-sans text-[13.5px] leading-relaxed text-foreground">
                      {item.text || 'No text extracted from this page.'}
                    </pre>
                  </div>
                ))
              ) : isReadable ? (
                <EmptyState title="No stored text for this page" description="Try another page number." />
              ) : (
                <EmptyState
                  title="Text is available after processing"
                  description="This judgment has not finished processing yet."
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="passages">
          <Card>
            <CardHeader>
              <CardTitle>Searchable passages ({doc.chunkCount})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {chunks?.items.length ? (
                chunks.items.map((chunk) => (
                  <div key={chunk.id} className="rounded-2xl border border-border/80 bg-muted/35 p-4">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <Badge variant="outline">Page {chunk.pageNumber}</Badge>
                      {chunk.paragraphIndex ? <Badge variant="outline">Paragraph {chunk.paragraphIndex}</Badge> : null}
                      <span>Passage #{chunk.chunkIndex + 1}</span>
                    </div>
                    <p className="text-[13px] leading-relaxed text-foreground">{truncate(chunk.text, 500)}</p>
                  </div>
                ))
              ) : (
                <EmptyState title="No passages yet" description="Passages are created during processing." />
              )}
              {chunks ? (
                <PaginationBar
                  pagination={{
                    total: doc.chunkCount,
                    page: chunkPage,
                    limit: 25,
                    totalPages: Math.ceil(doc.chunkCount / 25),
                    hasNext: chunkPage * 25 < doc.chunkCount,
                    hasPrev: chunkPage > 1,
                  }}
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
                  <div key={job.id} className="rounded-2xl border border-border/80">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={job.status === 'COMPLETED' ? 'success' : job.status === 'FAILED' ? 'danger' : 'warning'}
                          dot
                        >
                          {titleCase(job.status)}
                        </Badge>
                        <span className="text-[12.5px] font-medium text-foreground">
                          {friendlyProcessingStage(job.stage)}
                        </span>
                        {job.attempts > 1 ? (
                          <span className="text-[11px] text-muted-foreground">retry {job.attempts}</span>
                        ) : null}
                      </div>
                      <span className="text-[11.5px] text-muted-foreground">{formatDateTime(job.createdAt)}</span>
                    </div>
                    <div className="space-y-2.5 px-4 py-3">
                      <Progress value={job.progress} />
                      {job.error ? (
                        <p className="text-[12px] text-destructive">
                          {safeDetail(job.error) ?? 'Processing stopped before it finished. Retry to continue.'}
                        </p>
                      ) : null}
                      <ul className="max-h-48 space-y-1.5 overflow-auto text-[11.5px] text-muted-foreground">
                        {job.logs.map((log) => (
                          <li key={log.id} className="flex gap-2.5">
                            <span className="w-16 shrink-0 tabular-nums">
                              {new Date(log.createdAt).toLocaleTimeString('en-IN')}
                            </span>
                            <span className={log.level === 'error' ? 'text-destructive' : ''}>
                              {log.level === 'error'
                                ? (safeDetail(log.message) ??
                                  'This step stopped unexpectedly. Retry processing to continue.')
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

      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-4">
        <Button variant="outline" size="pill-sm" asChild>
          <Link to={`/assistant/new?documentId=${doc.id}`}>
            <BookOpen /> Ask about this judgment
          </Link>
        </Button>
        <Button variant="outline" size="pill-sm" asChild>
          <Link to={`/analysis/summary?documentId=${doc.id}`}>
            <FileText /> Generate summary
          </Link>
        </Button>
        <Button variant="outline" size="pill-sm" asChild>
          <Link to={`/analysis/entities?documentId=${doc.id}`}>
            <Users /> Legal entities
          </Link>
        </Button>
        <Button variant="outline" size="pill-sm" asChild>
          <Link to={`/analysis/timeline?documentId=${doc.id}`}>
            <CalendarClock /> Timeline
          </Link>
        </Button>
        <Button variant="ghost" size="pill-sm" className="ml-auto text-destructive" onClick={() => setDeleteOpen(true)}>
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
