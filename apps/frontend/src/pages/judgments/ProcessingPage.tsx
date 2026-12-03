import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, ListChecks, Loader2, RotateCcw, Square } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { relativeTime } from '@/lib/utils';
import type { DocumentSummary, Paginated } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Progress, Skeleton, StatusBadge } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const ACTIVE_STATUSES = 'QUEUED,PROCESSING,PENDING,UPLOADED,FAILED,OCR_REQUIRED';

export function ProcessingPage() {
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['documents', 'processing'],
    queryFn: () => api<Paginated<DocumentSummary>>(`/documents?limit=50&status=${ACTIVE_STATUSES}&sortBy=uploadedAt&sortDir=desc`),
    refetchInterval: 5000,
  });

  const retry = useMutation({
    mutationFn: (id: string) => api(`/documents/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      notify.success('Processing queued');
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api(`/documents/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      notify.success('Processing cancelled');
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const items = data?.items ?? [];
  const counts = {
    active: items.filter((doc) => ['QUEUED', 'PROCESSING'].includes(doc.status)).length,
    failed: items.filter((doc) => doc.status === 'FAILED').length,
    ocr: items.filter((doc) => doc.status === 'OCR_REQUIRED').length,
    pending: items.filter((doc) => ['PENDING', 'UPLOADED'].includes(doc.status)).length,
  };

  return (
    <div>
      <PageHeader
        title="Processing status"
        description="Live state of the extraction, chunking, embedding and indexing pipeline. This page refreshes every five seconds."
        breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Processing Status' }]}
        actions={
          <>
            <Badge variant={isFetching ? 'warning' : 'success'}>{isFetching ? 'Refreshing' : 'Live'}</Badge>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              <RotateCcw /> Refresh now
            </Button>
            <Button size="sm" asChild>
              <Link to="/judgments/upload">Upload</Link>
            </Button>
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Active', value: counts.active, icon: <Loader2 className={counts.active ? 'size-4 animate-spin' : 'size-4'} />, tone: 'text-primary' },
          { label: 'Pending upload', value: counts.pending, icon: <Clock className="size-4" />, tone: 'text-muted-foreground' },
          { label: 'Failed', value: counts.failed, icon: <AlertTriangle className="size-4" />, tone: 'text-destructive' },
          { label: 'OCR required', value: counts.ocr, icon: <ListChecks className="size-4" />, tone: 'text-amber-600' },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardContent className="flex items-center gap-3">
              <span className={`flex size-8 items-center justify-center rounded-md bg-muted ${stat.tone}`}>{stat.icon}</span>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{stat.label}</p>
                <p className="text-lg font-semibold tabular-nums">{stat.value}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        {isError ? (
          <div className="p-4">
            <Alert variant="danger" title="Processing status unavailable">
              {errorText(error)}
            </Alert>
          </div>
        ) : isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Nothing in the queue"
              description="All uploaded judgments have finished processing. New uploads will appear here automatically."
              icon={<CheckCircle2 className="size-5" />}
              action={
                <Button size="sm" asChild>
                  <Link to="/judgments">Back to library</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Judgment</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="w-[180px]">Progress</TableHead>
                <TableHead>Detail</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="w-[150px]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((doc) => {
                const job = doc.latestJob;
                const active = ['QUEUED', 'PROCESSING'].includes(doc.status);
                return (
                  <TableRow key={doc.id}>
                    <TableCell className="max-w-[260px]">
                      <Link to={`/judgments/${doc.id}`} className="truncate font-medium hover:underline">
                        {doc.title}
                      </Link>
                      <p className="text-[11px] text-muted-foreground">{doc.originalFileName}</p>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={doc.status} />
                    </TableCell>
                    <TableCell className="text-[11.5px] text-muted-foreground">
                      {job ? job.stage.replace(/_/g, ' ') : '—'}
                      {job?.attempts ? ` · attempt ${job.attempts}` : ''}
                    </TableCell>
                    <TableCell>
                      <Progress value={job?.progress ?? 0} />
                      <p className="mt-1 text-[10.5px] text-muted-foreground">{job?.progress ?? 0}%</p>
                    </TableCell>
                    <TableCell className="max-w-[280px] text-[11.5px]">
                      {doc.processingError ? (
                        <span className="line-clamp-2 text-destructive" title={doc.processingError}>
                          {doc.processingError}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">
                      {job ? relativeTime(job.finishedAt ?? job.startedAt ?? job.createdAt) : relativeTime(doc.uploadedAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        {active ? (
                          <Button variant="outline" size="sm" onClick={() => cancel.mutate(doc.id)} loading={cancel.isPending && cancel.variables === doc.id}>
                            <Square /> Cancel
                          </Button>
                        ) : (
                          <Button variant="outline" size="sm" onClick={() => retry.mutate(doc.id)} loading={retry.isPending && retry.variables === doc.id}>
                            <RotateCcw /> Retry
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/judgments/${doc.id}?tab=processing`}>Logs</Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Pipeline stages</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 text-[11.5px] text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Validation', 'PDF signature, corruption and password checks'],
              ['Extraction', 'PyMuPDF page text with pdfplumber fallback'],
              ['OCR', 'Only if enabled; scanned pages are never silently skipped'],
              ['Cleaning & mapping', 'Page and paragraph references preserved'],
              ['Metadata', 'Court, case number, judges, acts and sections'],
              ['Chunking', 'Paragraph-aware passages within a single page'],
              ['Embeddings', 'Hosted model, 1536 dimensions, validated'],
              ['Indexing', 'pgvector HNSW and full-text indexes'],
            ].map(([title, detail]) => (
              <div key={title} className="rounded-md border border-border p-2.5">
                <p className="font-medium text-foreground">{title}</p>
                <p className="mt-0.5 leading-relaxed">{detail}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
