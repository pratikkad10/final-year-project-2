import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowUpDown,
  Columns3,
  Download,
  FileText,
  GitCompareArrows,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, apiBlob } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { downloadBlob, formatBytes, formatDate, relativeTime } from '@/lib/utils';
import type { Collection, DocumentSummary, Paginated, Tag } from '@/types/api';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, PaginationBar } from '@/components/ui/table';
import {
  Checkbox,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';

const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'PROCESSED', label: 'Available' },
  { value: 'PROCESSING', label: 'Preparing' },
  { value: 'QUEUED', label: 'Waiting' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'OCR_REQUIRED', label: 'Scanned PDF' },
  { value: 'ARCHIVED', label: 'Archived' },
];

export function JudgmentsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [deleteTarget, setDeleteTarget] = useState<{ doc: DocumentSummary; permanent: boolean } | null>(null);
  const [selectedForCompare, setSelectedForCompare] = useState<string[]>([]);

  const query = params.get('query') ?? '';
  const court = params.get('court') ?? '';
  const status = params.get('status') ?? 'all';
  const sortBy = params.get('sortBy') ?? 'uploadedAt';
  const sortDir = params.get('sortDir') ?? 'desc';
  const page = Number(params.get('page') ?? '1');
  const tagId = params.get('tagId') ?? '';
  const collectionId = params.get('collectionId') ?? '';
  const includeArchived = params.get('includeArchived') === 'true';

  const update = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(updates)) {
      if (!value || value === 'all' || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (!('page' in updates)) next.delete('page');
    setParams(next, { replace: true });
  };

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['documents', { query, court, status, sortBy, sortDir, page, tagId, collectionId, includeArchived }],
    queryFn: () =>
      api<Paginated<DocumentSummary>>(
        `/documents?limit=20&page=${page}&sortBy=${sortBy}&sortDir=${sortDir}` +
          (query ? `&query=${encodeURIComponent(query)}` : '') +
          (court ? `&court=${encodeURIComponent(court)}` : '') +
          (status !== 'all' ? `&status=${status}` : '') +
          (tagId ? `&tagIds=${encodeURIComponent(tagId)}` : '') +
          (collectionId ? `&collectionId=${encodeURIComponent(collectionId)}` : '') +
          (includeArchived ? '&includeArchived=true' : ''),
      ),
  });

  const { data: facets } = useQuery({
    queryKey: ['search', 'facets'],
    queryFn: () => api<{ courts: Array<{ value: string; count: number }>; tags: Tag[] }>('/search/facets'),
    staleTime: 60_000,
  });

  const { data: collectionsData } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api<{ items: Collection[] }>('/collections'),
    staleTime: 60_000,
  });

  const archive = useMutation({
    mutationFn: ({ id, archive }: { id: string; archive: boolean }) =>
      api(`/documents/${id}/${archive ? 'archive' : 'unarchive'}`, { method: 'POST' }).then(() => archive),
    onSuccess: (archived) => {
      notify.success(archived ? 'Judgment archived' : 'Restored from archive');
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['document'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: ({ id, permanent }: { id: string; permanent: boolean }) =>
      api(`/documents/${id}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }).then(() => permanent),
    onSuccess: (permanent) => {
      notify.success(permanent ? 'Judgment deleted permanently' : 'Judgment moved to trash', {
        description: permanent
          ? 'The PDF and its extracted text are gone for good.'
          : 'It is hidden from your library and can be restored later.',
      });
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const download = async (doc: DocumentSummary) => {
    try {
      const blob = await apiBlob(`/documents/${doc.id}/download`);
      downloadBlob(blob, doc.originalFileName);
    } catch (err) {
      notify.error(err, 'Could not download judgment');
    }
  };

  const courts = facets?.courts ?? [];
  const tags = facets?.tags ?? [];
  const collections = collectionsData?.items ?? [];
  const activeCollection = collections.find((item) => item.id === collectionId);
  const activeFilters = useMemo(
    () => [query, court, status !== 'all' ? status : '', tagId, collectionId].filter(Boolean).length,
    [query, court, status, tagId, collectionId],
  );

  return (
    <div>
      <PageHeader
        title="Judgment library"
        description="Every judgment you upload is private to your account and processed into page-accurate searchable passages."
        breadcrumbs={[{ label: 'Judgment Library' }, { label: 'All Judgments' }]}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/judgments/collections">
                <Archive /> Collections
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link to="/judgments/upload">
                <Plus /> Upload
              </Link>
            </Button>
          </>
        }
      />

      <Card>
        <div className="flex flex-col gap-2 border-b border-border p-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              defaultValue={query}
              key={`search-${query}`}
              placeholder="Search by case name, number, court, or keyword"
              className="pl-8"
              onKeyDown={(event) => {
                if (event.key === 'Enter') update({ query: (event.target as HTMLInputElement).value });
              }}
              onBlur={(event) => {
                if (event.target.value !== query) update({ query: event.target.value });
              }}
              aria-label="Search judgments"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Select value={court || 'all'} onValueChange={(value) => update({ court: value === 'all' ? null : value })}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="All courts" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All courts</SelectItem>
                {courts.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.value} ({item.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={(value) => update({ status: value === 'all' ? null : value })}>
              <SelectTrigger className="w-[160px]">
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={tagId || 'all'} onValueChange={(value) => update({ tagId: value === 'all' ? null : value })}>
              <SelectTrigger className="w-[150px]">
                <SelectValue placeholder="All tags" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All tags</SelectItem>
                {tags.map((tag) => (
                  <SelectItem key={tag.id} value={tag.id}>
                    {tag.name} ({tag.documentCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={collectionId || 'all'} onValueChange={(value) => update({ collectionId: value === 'all' ? null : value })}>
              <SelectTrigger className="w-[170px]" aria-label="Filter by collection">
                <SelectValue placeholder="All collections" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All collections</SelectItem>
                {collections.map((collection) => (
                  <SelectItem key={collection.id} value={collection.id}>
                    {collection.name} ({collection.documentCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={`${sortBy}:${sortDir}`}
              onValueChange={(value) => {
                const [nextSort, nextDir] = value.split(':');
                update({ sortBy: nextSort ?? 'uploadedAt', sortDir: nextDir ?? 'desc' });
              }}
            >
              <SelectTrigger className="w-[170px]">
                <SelectValue placeholder="Sort" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="uploadedAt:desc">Newest uploaded</SelectItem>
                <SelectItem value="uploadedAt:asc">Oldest uploaded</SelectItem>
                <SelectItem value="decisionDate:desc">Newest decision</SelectItem>
                <SelectItem value="title:asc">Title A to Z</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {activeFilters > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
            <span className="flex flex-wrap items-center gap-2">
              <span>
                {activeFilters} filter{activeFilters === 1 ? '' : 's'} active
              </span>
              {collectionId ? (
                <Badge variant="primary">Collection: {activeCollection?.name ?? 'Selected collection'}</Badge>
              ) : null}
            </span>
            <button type="button" className="text-primary hover:underline" onClick={() => setParams({}, { replace: true })}>
              Clear filters
            </button>
          </div>
        ) : null}

        {selectedForCompare.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-primary/5 px-3 py-2 text-[12px]">
            <span className="font-medium text-foreground">
              {selectedForCompare.length} judgment{selectedForCompare.length === 1 ? '' : 's'} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                disabled={selectedForCompare.length < 2 || selectedForCompare.length > 10}
                onClick={() => navigate(`/analysis/compare?mode=manual&documentIds=${encodeURIComponent(selectedForCompare.join(','))}`)}
              >
                <Columns3 /> Compare side by side
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={selectedForCompare.length < 2 || selectedForCompare.length > 4}
                onClick={() => navigate(`/analysis/compare?mode=ai&documentIds=${encodeURIComponent(selectedForCompare.join(','))}`)}
              >
                <GitCompareArrows /> Detailed comparison
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedForCompare([])}>
                Clear
              </Button>
            </div>
          </div>
        ) : null}

        {isError ? (
          <div className="p-4">
            <Alert variant="danger" title="Could not load your library">
              {errorText(error)}{' '}
              <button type="button" className="underline" onClick={() => void refetch()}>
                Retry
              </button>
            </Alert>
          </div>
        ) : isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-11 w-full" />
            ))}
          </div>
        ) : (data?.items.length ?? 0) === 0 ? (
          <div className="p-4">
            <EmptyState
              title={
                collectionId && activeFilters === 1
                  ? 'No judgments in this collection'
                  : activeFilters
                    ? 'No judgments match these filters'
                    : 'No judgments yet'
              }
              description={
                collectionId && activeFilters === 1
                  ? 'Add judgments to this collection from Collections, or view all judgments in your library.'
                  : activeFilters
                    ? 'Try a different court, status or search term, or clear the filters.'
                    : 'Upload Indian court judgment PDFs to start searching and asking questions.'
              }
              icon={<FileText className="size-5" />}
              action={
                activeFilters ? (
                  <Button variant="outline" size="sm" onClick={() => setParams({}, { replace: true })}>
                    Clear filters
                  </Button>
                ) : (
                  <Button size="sm" asChild>
                    <Link to="/judgments/upload">Upload judgment</Link>
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Judgment</TableHead>
                  <TableHead>Court</TableHead>
                  <TableHead>Decision date</TableHead>
                  <TableHead>Pages</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data?.items.map((doc) => {
                  const isReady = doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt));
                  const isChecked = selectedForCompare.includes(doc.id);
                  return (
                  <TableRow key={doc.id} className="cursor-pointer" onClick={() => navigate(`/judgments/${doc.id}`)}>
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      {isReady ? (
                        <Checkbox
                          checked={isChecked}
                          ariaLabel={`Select ${doc.title} for comparison`}
                          onCheckedChange={(checked) =>
                            setSelectedForCompare((prev) =>
                              checked
                                ? prev.includes(doc.id) || prev.length >= 10
                                  ? prev
                                  : [...prev, doc.id]
                                : prev.filter((item) => item !== doc.id),
                            )
                          }
                        />
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-[360px]">
                      <div className="flex items-start gap-2">
                        <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{doc.title}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                            {doc.metadata?.caseNumber ? <span>{doc.metadata.caseNumber}</span> : null}
                            <span>{formatBytes(doc.fileSize)}</span>
                            {doc.tags.slice(0, 2).map((tag) => (
                              <Badge key={tag.id} variant="default">
                                {tag.name}
                              </Badge>
                            ))}
                          </p>
                          {doc.status === 'FAILED' && doc.processingError ? (
                            <p className="mt-1 line-clamp-1 text-[11px] text-destructive">{doc.processingError}</p>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-muted-foreground">{doc.metadata?.court ?? '-'}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(doc.metadata?.decisionDate)}</TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{doc.pageCount || '-'}</TableCell>
                    <TableCell>
                      {doc.status === 'PROCESSED' ? (
                        <span className="text-[11.5px] text-muted-foreground">Available</span>
                      ) : (
                        <StatusBadge status={doc.status} />
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">{relativeTime(doc.uploadedAt)}</TableCell>
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${doc.title}`}>
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuLabel>Judgment actions</DropdownMenuLabel>
                          <DropdownMenuItem onSelect={() => navigate(`/judgments/${doc.id}`)}>
                            <FileText /> Open detail
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void download(doc)}>
                            <Download /> Download PDF
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void archive.mutate({ id: doc.id, archive: doc.status !== 'ARCHIVED' })}>
                            <Archive /> {doc.status === 'ARCHIVED' ? 'Restore from archive' : 'Archive'}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => navigate(`/judgments/${doc.id}?tab=processing`)}>
                            <RotateCcw /> Processing history
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem destructive onSelect={() => setDeleteTarget({ doc, permanent: false })}>
                            <Trash2 /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <PaginationBar
              pagination={data?.pagination}
              onPageChange={(next) => update({ page: String(next) })}
              label="Judgments"
            />
          </>
        )}
      </Card>

      <p className="mt-3 flex items-center gap-1 text-[11px] text-muted-foreground">
        <ArrowUpDown className="size-3" /> Sorted by {sortBy === 'uploadedAt' ? 'upload date' : sortBy === 'decisionDate' ? 'decision date' : 'title'} (
        {sortDir === 'desc' ? 'descending' : 'ascending'})
      </p>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={deleteTarget?.permanent ? 'Delete permanently?' : 'Delete this judgment?'}
        description={
          deleteTarget?.permanent
            ? `"${deleteTarget.doc.title}" and its passages will be permanently removed, including the stored PDF. This cannot be undone.`
            : `"${deleteTarget?.doc.title ?? ''}" will be removed from your library. Research citations and projects referencing it may stop resolving.`
        }
        confirmLabel={deleteTarget?.permanent ? 'Delete permanently' : 'Delete'}
        destructive
        loading={remove.isPending}
        onConfirm={() => deleteTarget && remove.mutate({ id: deleteTarget.doc.id, permanent: deleteTarget.permanent })}
      />
    </div>
  );
}
