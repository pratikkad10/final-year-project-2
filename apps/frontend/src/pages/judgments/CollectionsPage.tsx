import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { cn, relativeTime } from '@/lib/utils';
import type { Collection, DocumentSummary } from '@/types/api';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/card';
import { Field, Input, SearchField, Textarea } from '@/components/ui/input';
import { Drawer, DrawerBody, DrawerContent, DrawerFooter, DrawerHeader } from '@/components/ui/drawer';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';
import { DocumentPicker } from '@/components/DocumentPicker';

export function CollectionsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'count'>('updated');
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editTarget, setEditTarget] = useState<Collection | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [openCollection, setOpenCollection] = useState<Collection | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);

  const openCollectionDrawer = (collection: Collection) => {
    setOpenCollection(collection);
    setSelected([]);
  };

  const openEditModal = (collection: Collection) => {
    setEditTarget(collection);
    setEditName(collection.name);
    setEditDescription(collection.description ?? '');
  };

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api<{ items: Collection[] }>('/collections'),
  });

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['collections', openCollection?.id],
    queryFn: () =>
      api<{
        id: string;
        name: string;
        description: string | null;
        documents: Array<Pick<DocumentSummary, 'id' | 'title' | 'status' | 'pageCount' | 'uploadedAt'>>;
      }>(`/collections/${openCollection?.id}`),
    enabled: Boolean(openCollection?.id),
  });

  const create = useMutation({
    mutationFn: () =>
      api('/collections', { method: 'POST', json: { name: name.trim(), description: description.trim() || undefined } }),
    onSuccess: () => {
      notify.success('Collection created');
      setCreateOpen(false);
      setName('');
      setDescription('');
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const update = useMutation({
    mutationFn: () =>
      api(`/collections/${editTarget?.id}`, {
        method: 'PATCH',
        json: { name: editName.trim(), description: editDescription.trim() },
      }),
    onSuccess: () => {
      notify.success('Collection updated');
      setEditTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/collections/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Collection deleted');
      setDeleteTarget(null);
      setOpenCollection(null);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const addDocuments = useMutation({
    mutationFn: () =>
      api(`/collections/${openCollection?.id}/documents`, { method: 'POST', json: { documentIds: selected } }),
    onSuccess: () => {
      const added = selected.length;
      setAddOpen(false);
      setSelected([]);
      if (added === 0) return;
      notify.success(`${quantity(added, 'judgment')} added to the collection`);
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const removeDocument = useMutation({
    mutationFn: ({ collectionId, documentId }: { collectionId: string; documentId: string }) =>
      api(`/collections/${collectionId}/documents/${documentId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Removed from collection');
      void queryClient.invalidateQueries({ queryKey: ['collections'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const filteredCollections = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.items ?? []).filter(
      (item) =>
        !q ||
        item.name.toLowerCase().includes(q) ||
        (item.description ?? '').toLowerCase().includes(q),
    );
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'count') return b.documentCount - a.documentCount;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [data, search, sortBy]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Collections"
        description="Group judgments by matter, statute, or legal doctrine. Collections are private to your account."
        breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Collections' }]}
        actions={
          <Button size="pill-sm" onClick={() => setCreateOpen(true)}>
            <FolderPlus /> New collection
          </Button>
        }
      />

      {(data?.items.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            pill
            value={search}
            onChange={setSearch}
            placeholder="Filter collections by name or description..."
            containerClassName="w-full sm:max-w-sm"
            aria-label="Filter collections"
          />
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-muted-foreground">
              {filteredCollections.length} of {data?.items.length ?? 0}
            </span>
            <Select value={sortBy} onValueChange={(value) => setSortBy(value as typeof sortBy)}>
              <SelectTrigger className="w-[170px]" aria-label="Sort collections">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="updated">Recently updated</SelectItem>
                <SelectItem value="name">Name A to Z</SelectItem>
                <SelectItem value="count">Most judgments</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}

      {isError ? (
        <Alert variant="danger" title="Could not load collections">
          {errorText(error)}{' '}
          <button type="button" className="font-medium underline" onClick={() => void refetch()}>
            Retry
          </button>
        </Alert>
      ) : isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6'].map((key) => (
            <Skeleton key={key} className="h-44 rounded-xl" />
          ))}
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No collections yet"
          description="Create a collection to keep related judgments together for a matter or research question."
          icon={<Layers className="size-5" />}
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Create collection
            </Button>
          }
        />
      ) : filteredCollections.length === 0 ? (
        <EmptyState
          title="No matching collections"
          description={`No collection matched "${search.trim()}".`}
          icon={<Layers className="size-5" />}
          action={
            <Button variant="outline" size="sm" onClick={() => setSearch('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredCollections.map((collection) => (
            <Card
              key={collection.id}
              className="group flex flex-col justify-between transition-all duration-150 hover:-translate-y-0.5 hover:border-border hover:shadow-[0_14px_30px_-16px_rgba(15,23,42,0.14)]"
            >
              <div className="p-6 pb-4">
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => openCollectionDrawer(collection)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                      <Folder className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[14.5px] font-semibold tracking-tight text-foreground transition-colors group-hover:text-[var(--color-link)]">
                        {collection.name}
                      </h3>
                      <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                        Updated {relativeTime(collection.updatedAt)}
                      </p>
                    </div>
                  </button>

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${collection.name}`}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onSelect={() => openCollectionDrawer(collection)}>
                        <FolderOpen /> Open collection
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openEditModal(collection)}>
                        <Pencil /> Edit details
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          openCollectionDrawer(collection);
                          setAddOpen(true);
                        }}
                      >
                        <Plus /> Add judgments
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => setDeleteTarget(collection)}>
                        <Trash2 /> Delete collection
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <p
                  className={cn(
                    'mt-3.5 line-clamp-2 min-h-[2.4rem] text-[12.5px] leading-relaxed',
                    collection.description ? 'text-muted-foreground' : 'italic text-muted-foreground/70',
                  )}
                >
                  {collection.description || 'No description added.'}
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-border/65 px-6 py-3.5">
                <Badge variant="default" className="gap-1.5 font-medium">
                  <FileText className="size-3" />
                  {quantity(collection.documentCount, 'judgment')}
                </Badge>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="pill-sm"
                    className="h-7 px-2.5 text-[12px] text-muted-foreground hover:text-foreground"
                    onClick={() => openEditModal(collection)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="secondary"
                    size="pill-sm"
                    className="h-7 gap-1 px-3 text-[12px]"
                    onClick={() => openCollectionDrawer(collection)}
                  >
                    Open <ArrowRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader
            title="New collection"
            description="A collection can hold any number of judgments from your library."
          />
          <div className="space-y-3">
            <Field label="Name">
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Anticipatory bail and financial fraud"
              />
            </Field>
            <Field label="Description (optional)">
              <Textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => create.mutate()} loading={create.isPending} disabled={name.trim().length === 0}>
              Create collection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader title="Edit collection" description="Update the collection name or description." />
          <div className="space-y-3">
            <Field label="Name">
              <Input value={editName} onChange={(event) => setEditName(event.target.value)} />
            </Field>
            <Field label="Description (optional)">
              <Textarea rows={3} value={editDescription} onChange={(event) => setEditDescription(event.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => update.mutate()}
              loading={update.isPending}
              disabled={editName.trim().length === 0}
            >
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Drawer
        open={Boolean(openCollection)}
        onOpenChange={(open) => {
          if (!open) {
            setOpenCollection(null);
            setAddOpen(false);
          }
        }}
      >
        <DrawerContent side="right" className="max-w-lg">
          <DrawerHeader
            title={openCollection?.name ?? 'Collection'}
            description={openCollection?.description ?? 'Judgments grouped in this collection.'}
          />
          <DrawerBody className="space-y-3">
            {detailLoading ? (
              <div className="space-y-2">
                {['d-1', 'd-2', 'd-3'].map((key) => (
                  <Skeleton key={key} className="h-14 w-full" />
                ))}
              </div>
            ) : detail?.documents.length === 0 ? (
              <EmptyState
                title="This collection is empty"
                description="Add judgments from your library to organize them under this collection."
                action={
                  <Button size="sm" onClick={() => setAddOpen(true)}>
                    <Plus /> Add judgments
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border bg-card">
                {detail?.documents.map((doc) => (
                  <li key={doc.id} className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/35">
                    <div className="min-w-0 flex-1">
                      <Link
                        to={`/judgments/${doc.id}`}
                        title={doc.title}
                        className="block truncate text-[13px] font-medium text-foreground hover:text-[var(--color-link)] hover:underline"
                      >
                        {doc.title}
                      </Link>
                      <p className="text-[11.5px] text-muted-foreground">{quantity(doc.pageCount, 'page')}</p>
                    </div>
                    <StatusBadge status={doc.status} />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${doc.title}`}
                      onClick={() =>
                        openCollection &&
                        removeDocument.mutate({ collectionId: openCollection.id, documentId: doc.id })
                      }
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </DrawerBody>
          <DrawerFooter className="justify-between">
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => openCollection && setDeleteTarget(openCollection)}
            >
              <Trash2 /> Delete
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
                <Plus /> Add judgments
              </Button>
              <Button size="sm" variant="subtle" asChild>
                <Link to={`/judgments?collectionId=${openCollection?.id ?? ''}`}>View in library</Link>
              </Button>
            </div>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader title="Add judgments" description="Select judgments from your library to add to this collection." />
          <DocumentPicker selected={selected} onChange={setSelected} max={100} onlyProcessed={false} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => addDocuments.mutate()} loading={addDocuments.isPending} disabled={selected.length === 0}>
              {selected.length > 0 ? `Add ${quantity(selected.length, 'judgment')}` : 'Add judgments'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete collection?"
        description={`"${deleteTarget?.name ?? ''}" will be deleted. The judgments themselves remain in your library.`}
        destructive
        confirmLabel="Delete collection"
        loading={remove.isPending}
        onConfirm={() => deleteTarget && remove.mutate(deleteTarget.id)}
      />
    </div>
  );
}
