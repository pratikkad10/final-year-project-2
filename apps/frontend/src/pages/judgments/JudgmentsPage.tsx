import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowUpDown,
  BookOpen,
  Columns3,
  Download,
  FileText,
  FolderPlus,
  GitCompareArrows,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api, apiBlob } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { downloadBlob, formatBytes, formatDate, relativeTime } from '@/lib/utils';
import type { Collection, DocumentSummary, Paginated, Tag } from '@/types/api';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/card';
import { SearchField } from '@/components/ui/input';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Checkbox,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [collectionDialogOpen, setCollectionDialogOpen] = useState(false);
  const [targetCollectionId, setTargetCollectionId] = useState('');

  const query = params.get('query') ?? '';
  const [searchDraft, setSearchDraft] = useState(query);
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
    mutationFn: ({ id, archive: shouldArchive }: { id: string; archive: boolean }) =>
      api(`/documents/${id}/${shouldArchive ? 'archive' : 'unarchive'}`, { method: 'POST' }).then(() => shouldArchive),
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

  const addToCollection = useMutation({
    mutationFn: () =>
      api(`/collections/${targetCollectionId}/documents`, {
        method: 'POST',
        json: { documentIds: selectedIds },
      }),
    onSuccess: () => {
      notify.success(`${quantity(selectedIds.length, 'judgment')} added to collection`);
      setCollectionDialogOpen(false);
      setTargetCollectionId('');
      setSelectedIds([]);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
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
  const activeTag = tags.find((item) => item.id === tagId);

  const visibleItems = useMemo(() => data?.items ?? [], [data]);
  const visibleReadyIds = useMemo(
    () =>
      visibleItems
        .filter((doc) => doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt)))
        .map((doc) => doc.id),
    [visibleItems],
  );
  const allVisibleSelected =
    visibleReadyIds.length > 0 && visibleReadyIds.every((id) => selectedIds.includes(id));

  const toggleAllVisible = (checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleReadyIds])).slice(0, 10));
    } else {
      const visibleSet = new Set(visibleReadyIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    }
  };

  const activeFilters = useMemo(
    () => [query, court, status !== 'all' ? status : '', tagId, collectionId].filter(Boolean).length,
    [query, court, status, tagId, collectionId],
  );

  const clearAllFilters = () => {
    setSearchDraft('');
    setParams({}, { replace: true });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Judgment library"
        description="Private case repository indexed into page-accurate passages for search, summaries, and grounded Q&A."
        breadcrumbs={[{ label: 'Judgment Library' }, { label: 'All Judgments' }]}
        meta={
          data?.pagination.total !== undefined ? (
            <Badge variant="outline" className="tabular-nums">
              {quantity(data.pagination.total, 'judgment')}
            </Badge>
          ) : null
        }
        actions={
          <>
            <Button variant="outline" size="pill-sm" asChild>
              <Link to="/judgments/processing">Processing status</Link>
            </Button>
            <Button variant="outline" size="pill-sm" asChild>
              <Link to="/judgments/collections">
                <Archive /> Collections
              </Link>
            </Button>
            <Button size="pill-sm" asChild>
              <Link to="/judgments/upload">
                <Plus /> Upload judgment
              </Link>
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border/65 p-5">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                update({ query: searchDraft.trim() || null });
              }}
              className="flex-1"
            >
              <SearchField
                pill
                value={searchDraft}
                onChange={setSearchDraft}
                onClear={() => {
                  if (query) update({ query: null });
                }}
                onBlur={() => {
                  if (searchDraft.trim() !== query) update({ query: searchDraft.trim() || null });
                }}
                placeholder="Search by case name, number, court, or keyword..."
                aria-label="Search judgments"
              />
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={court || 'all'} onValueChange={(value) => update({ court: value === 'all' ? null : value })}>
                <SelectTrigger className="w-[170px]" aria-label="Filter by court">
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
                <SelectTrigger className="w-[148px]" aria-label="Filter by status">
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
                <SelectTrigger className="w-[140px]" aria-label="Filter by tag">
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

              <Select
                value={collectionId || 'all'}
                onValueChange={(value) => update({ collectionId: value === 'all' ? null : value })}
              >
                <SelectTrigger className="w-[160px]" aria-label="Filter by collection">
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
                <SelectTrigger className="w-[165px]" aria-label="Sort judgments">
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
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-medium text-foreground">Active filters:</span>
                {query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchDraft('');
                      update({ query: null });
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
                  >
                    Query: “{query}” <X className="size-3" />
                  </button>
                ) : null}
                {court ? (
                  <button
                    type="button"
                    onClick={() => update({ court: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
                  >
                    Court: {court} <X className="size-3" />
                  </button>
                ) : null}
                {status !== 'all' ? (
                  <button
                    type="button"
                    onClick={() => update({ status: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
                  >
                    Status: {STATUS_OPTIONS.find((item) => item.value === status)?.label ?? status} <X className="size-3" />
                  </button>
                ) : null}
                {tagId ? (
                  <button
                    type="button"
                    onClick={() => update({ tagId: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
                  >
                    Tag: {activeTag?.name ?? 'Selected'} <X className="size-3" />
                  </button>
                ) : null}
                {collectionId ? (
                  <button
                    type="button"
                    onClick={() => update({ collectionId: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-accent px-2.5 py-0.5 text-accent-foreground hover:bg-accent/80"
                  >
                    Collection: {activeCollection?.name ?? 'Selected'} <X className="size-3" />
                  </button>
                ) : null}
              </div>
              <button type="button" className="font-medium text-[var(--color-link)] hover:underline" onClick={clearAllFilters}>
                Clear all
              </button>
            </div>
          ) : null}
        </div>

        {selectedIds.length > 0 ? (
          <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/80 bg-muted/65 px-4 py-2.5 text-[12.5px]">
            <span className="font-semibold text-foreground">
              {quantity(selectedIds.length, 'judgment')} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="pill-sm"
                disabled={selectedIds.length < 2 || selectedIds.length > 10}
                onClick={() =>
                  navigate(`/analysis/compare?mode=manual&documentIds=${encodeURIComponent(selectedIds.join(','))}`)
                }
              >
                <Columns3 /> Compare side by side
              </Button>
              <Button
                size="pill-sm"
                variant="outline"
                disabled={selectedIds.length < 2 || selectedIds.length > 4}
                onClick={() =>
                  navigate(`/analysis/compare?mode=ai&documentIds=${encodeURIComponent(selectedIds.join(','))}`)
                }
              >
                <GitCompareArrows /> Detailed comparison
              </Button>
              {collections.length > 0 ? (
                <Button size="pill-sm" variant="outline" onClick={() => setCollectionDialogOpen(true)}>
                  <FolderPlus /> Add to collection
                </Button>
              ) : null}
              <Button size="pill-sm" variant="ghost" onClick={() => setSelectedIds([])}>
                Clear
              </Button>
            </div>
          </div>
        ) : null}

        {isError ? (
          <div className="p-5">
            <Alert variant="danger" title="Could not load your library">
              {errorText(error)}{' '}
              <button type="button" className="font-medium underline" onClick={() => void refetch()}>
                Retry
              </button>
            </Alert>
          </div>
        ) : isLoading ? (
          <div className="space-y-2.5 p-5">
            {['j-1', 'j-2', 'j-3', 'j-4', 'j-5', 'j-6'].map((key) => (
              <Skeleton key={key} className="h-14 w-full" />
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="p-5">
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
                    ? 'Try adjusting your search query, court, status, or clearing filters.'
                    : 'Upload Indian court judgment PDFs to start searching and asking questions.'
              }
              icon={<FileText className="size-5" />}
              action={
                activeFilters ? (
                  <Button variant="outline" size="sm" onClick={clearAllFilters}>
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
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-11">
                    {visibleReadyIds.length > 0 ? (
                      <Checkbox
                        checked={allVisibleSelected}
                        ariaLabel="Select all visible judgments"
                        onCheckedChange={toggleAllVisible}
                      />
                    ) : null}
                  </TableHead>
                  <TableHead>Judgment</TableHead>
                  <TableHead className="hidden md:table-cell">Court</TableHead>
                  <TableHead className="hidden sm:table-cell">Decision date</TableHead>
                  <TableHead className="hidden lg:table-cell">Pages</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden xl:table-cell">Added</TableHead>
                  <TableHead className="w-12 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleItems.map((doc) => {
                  const isReady = doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt));
                  const isChecked = selectedIds.includes(doc.id);
                  return (
                    <TableRow
                      key={doc.id}
                      className="cursor-pointer"
                      onClick={() => navigate(`/judgments/${doc.id}`)}
                    >
                      <TableCell onClick={(event) => event.stopPropagation()}>
                        {isReady ? (
                          <Checkbox
                            checked={isChecked}
                            ariaLabel={`Select ${doc.title} for comparison`}
                            onCheckedChange={(checked) =>
                              setSelectedIds((prev) =>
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
                      <TableCell className="max-w-[380px]">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted/75 text-muted-foreground">
                            <FileText className="size-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-[13.5px] font-semibold text-foreground">{doc.title}</p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                              {doc.metadata?.caseNumber ? <span>{doc.metadata.caseNumber}</span> : null}
                              <span>{formatBytes(doc.fileSize)}</span>
                              {doc.metadata?.court ? <span className="md:hidden">· {doc.metadata.court}</span> : null}
                              {doc.tags.slice(0, 2).map((tag) => (
                                <Badge key={tag.id} variant="default" className="text-[10.5px]">
                                  {tag.name}
                                </Badge>
                              ))}
                              {doc.tags.length > 2 ? (
                                <span className="text-[10.5px] text-muted-foreground">+{doc.tags.length - 2}</span>
                              ) : null}
                            </p>
                            {doc.status === 'FAILED' && doc.processingError ? (
                              <p className="mt-1 line-clamp-1 text-[11px] text-destructive">{doc.processingError}</p>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden max-w-[190px] truncate text-[12.5px] text-muted-foreground md:table-cell">
                        {doc.metadata?.court ?? '—'}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-[12.5px] tabular-nums text-muted-foreground sm:table-cell">
                        {formatDate(doc.metadata?.decisionDate)}
                      </TableCell>
                      <TableCell className="hidden tabular-nums text-[12.5px] text-muted-foreground lg:table-cell">
                        {doc.pageCount || '—'}
                      </TableCell>
                      <TableCell>
                        {doc.status === 'PROCESSED' ? (
                          <span className="text-[12px] font-medium text-muted-foreground">Available</span>
                        ) : (
                          <StatusBadge status={doc.status} />
                        )}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-[12px] text-muted-foreground xl:table-cell">
                        {relativeTime(doc.uploadedAt)}
                      </TableCell>
                      <TableCell className="text-right" onClick={(event) => event.stopPropagation()}>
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
                            <DropdownMenuItem onSelect={() => navigate(`/judgments/${doc.id}?tab=document`)}>
                              <BookOpen /> View PDF
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => void download(doc)}>
                              <Download /> Download PDF
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => void archive.mutate({ id: doc.id, archive: doc.status !== 'ARCHIVED' })}
                            >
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

      <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <ArrowUpDown className="size-3.5" /> Sorted by{' '}
        {sortBy === 'uploadedAt' ? 'upload date' : sortBy === 'decisionDate' ? 'decision date' : 'title'} (
        {sortDir === 'desc' ? 'descending' : 'ascending'})
      </p>

      <Dialog open={collectionDialogOpen} onOpenChange={setCollectionDialogOpen}>
        <DialogContent>
          <DialogHeader
            title="Add to collection"
            description={`Choose a collection for ${quantity(selectedIds.length, 'selected judgment')}.`}
          />
          <Select value={targetCollectionId} onValueChange={setTargetCollectionId}>
            <SelectTrigger aria-label="Choose collection">
              <SelectValue placeholder="Select a collection..." />
            </SelectTrigger>
            <SelectContent>
              {collections.map((collection) => (
                <SelectItem key={collection.id} value={collection.id}>
                  {collection.name} ({collection.documentCount})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCollectionDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => addToCollection.mutate()}
              loading={addToCollection.isPending}
              disabled={!targetCollectionId}
            >
              Add judgments
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
