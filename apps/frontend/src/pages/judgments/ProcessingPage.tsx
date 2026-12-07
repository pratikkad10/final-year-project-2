import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, ListChecks, Loader2, Plus, RotateCcw, ScanLine, Square } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { friendlyProcessingStage, relativeTime } from '@/lib/utils';
import type { DocumentSummary, Paginated } from '@/types/api';
import { Alert, Button, Card, EmptyState, PageHeader, Progress, Skeleton, StatusBadge } from '@/components/ui/card';
import { StatCard } from '@/components/ui/stat-card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const ACTIVE_STATUSES = 'QUEUED,PROCESSING,PENDING,UPLOADED,FAILED,OCR_REQUIRED';
type FilterBucket = 'ALL' | 'ACTIVE' | 'PENDING' | 'FAILED' | 'OCR_REQUIRED';

export function ProcessingPage() {
  const queryClient = useQueryClient();
  const [bucket, setBucket] = useState<FilterBucket>('ALL');

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['documents', 'processing'],
    queryFn: () =>
      api<Paginated<DocumentSummary>>(`/documents?limit=50&status=${ACTIVE_STATUSES}&sortBy=uploadedAt&sortDir=desc`),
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

  const items = useMemo(() => data?.items ?? [], [data]);
  const counts = useMemo(
    () => ({
      active: items.filter((doc) => ['QUEUED', 'PROCESSING'].includes(doc.status)).length,
      pending: items.filter((doc) => ['PENDING', 'UPLOADED'].includes(doc.status)).length,
      failed: items.filter((doc) => doc.status === 'FAILED').length,
      ocr: items.filter((doc) => doc.status === 'OCR_REQUIRED').length,
    }),
    [items],
  );

  const visibleItems = useMemo(() => {
    switch (bucket) {
      case 'ACTIVE':
        return items.filter((doc) => ['QUEUED', 'PROCESSING'].includes(doc.status));
      case 'PENDING':
        return items.filter((doc) => ['PENDING', 'UPLOADED'].includes(doc.status));
      case 'FAILED':
        return items.filter((doc) => doc.status === 'FAILED');
      case 'OCR_REQUIRED':
        return items.filter((doc) => doc.status === 'OCR_REQUIRED');
      default:
        return items;
    }
  }, [items, bucket]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Processing status"
        description="Track active extraction, pending uploads, failed jobs, and scanned documents awaiting attention."
        breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Processing Status' }]}
        actions={
          <>
            <Button variant="outline" size="pill-sm" loading={isFetching} onClick={() => void refetch()}>
              <RotateCcw /> Refresh
            </Button>
            <Button size="pill-sm" asChild>
              <Link to="/judgments/upload">
                <Plus /> Upload
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active processing"
          value={counts.active}
          hint="Currently extracting and indexing"
          icon={<Loader2 className={counts.active ? 'size-4 animate-spin' : 'size-4'} />}
          tone="primary"
        />
        <StatCard
          label="Pending uploads"
          value={counts.pending}
          hint="Awaiting worker pickup"
          icon={<Clock className="size-4" />}
        />
        <StatCard
          label="Failed processing"
          value={counts.failed}
          hint={counts.failed ? 'Click Retry to re-process' : 'No failures'}
          icon={<AlertTriangle className="size-4" />}
          tone={counts.failed ? 'danger' : 'default'}
        />
        <StatCard
          label="Scanned documents"
          value={counts.ocr}
          hint="Require selectable-text PDF"
          icon={<ScanLine className="size-4" />}
          tone={counts.ocr ? 'warning' : 'default'}
        />
      </div>

      {items.length > 0 ? (
        <Tabs value={bucket} onValueChange={(value) => setBucket(value as FilterBucket)}>
          <TabsList className="flex-wrap">
            <TabsTrigger value="ALL">All ({items.length})</TabsTrigger>
            <TabsTrigger value="ACTIVE">Active ({counts.active})</TabsTrigger>
            <TabsTrigger value="PENDING">Pending ({counts.pending})</TabsTrigger>
            <TabsTrigger value="FAILED">Failed ({counts.failed})</TabsTrigger>
            <TabsTrigger value="OCR_REQUIRED">Scanned ({counts.ocr})</TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}

      <Card>
        {isError ? (
          <div className="p-5">
            <Alert variant="danger" title="Processing status unavailable">
              {errorText(error)}
            </Alert>
          </div>
        ) : isLoading ? (
          <div className="space-y-2.5 p-5">
            {['p-1', 'p-2', 'p-3', 'p-4', 'p-5'].map((key) => (
              <Skeleton key={key} className="h-12 w-full" />
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title={items.length === 0 ? 'All judgments are prepared' : 'No judgments in this state'}
              description={
                items.length === 0
                  ? 'All uploaded judgments are available to read, search, and compare. New uploads appear here while being prepared.'
                  : 'Switch tabs above to inspect other processing queues.'
              }
              icon={items.length === 0 ? <CheckCircle2 className="size-5" /> : <ListChecks className="size-5" />}
              action={
                items.length === 0 ? (
                  <Button size="sm" asChild>
                    <Link to="/judgments">Back to library</Link>
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => setBucket('ALL')}>
                    Show all items
                  </Button>
                )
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
                <TableHead className="w-[190px]">Progress</TableHead>
                <TableHead>Error / Note</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="w-[160px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleItems.map((doc) => {
                const job = doc.latestJob;
                const active = ['QUEUED', 'PROCESSING'].includes(doc.status);
                return (
                  <TableRow key={doc.id}>
                    <TableCell className="max-w-[260px]">
                      <Link
                        to={`/judgments/${doc.id}`}
                        title={doc.title}
                        className="block truncate font-medium text-foreground hover:text-[var(--color-link)] hover:underline"
                      >
                        {doc.title}
                      </Link>
                      <p className="truncate text-[11.5px] text-muted-foreground">{doc.originalFileName}</p>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={doc.status} />
                    </TableCell>
                    <TableCell className="text-[12px] text-muted-foreground">
                      {job ? friendlyProcessingStage(job.stage) : '-'}
                      {job?.attempts && job.attempts > 1 ? ` · retry ${job.attempts}` : ''}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <Progress value={job?.progress ?? 0} tone="sky" className="flex-1" />
                        <span className="w-9 text-right text-[11.5px] tabular-nums text-muted-foreground">
                          {job?.progress ?? 0}%
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[280px] text-[12px]">
                      {doc.processingError ? (
                        <span className="line-clamp-2 text-destructive" title={doc.processingError}>
                          {doc.processingError}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground">
                      {job ? relativeTime(job.finishedAt ?? job.startedAt ?? job.createdAt) : relativeTime(doc.uploadedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex justify-end gap-1.5">
                        {active ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => cancel.mutate(doc.id)}
                            loading={cancel.isPending && cancel.variables === doc.id}
                          >
                            <Square /> Cancel
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => retry.mutate(doc.id)}
                            loading={retry.isPending && retry.variables === doc.id}
                          >
                            <RotateCcw /> Retry
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/judgments/${doc.id}?tab=processing`}>Details</Link>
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
    </div>
  );
}
