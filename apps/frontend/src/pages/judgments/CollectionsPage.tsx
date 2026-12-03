import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderPlus, Layers, Plus, Trash2, X } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import type { Collection, DocumentSummary } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/input';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/overlays';
import { DocumentPicker } from '@/components/DocumentPicker';

export function CollectionsPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [openCollection, setOpenCollection] = useState<Collection | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api<{ items: Collection[] }>('/collections'),
  });

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['collections', openCollection?.id],
    queryFn: () =>
      api<{ id: string; name: string; description: string | null; documents: Array<Pick<DocumentSummary, 'id' | 'title' | 'status' | 'pageCount' | 'uploadedAt'>> }>(
        `/collections/${openCollection?.id}`,
      ),
    enabled: Boolean(openCollection?.id),
  });

  const create = useMutation({
    mutationFn: () => api('/collections', { method: 'POST', json: { name: name.trim(), description: description.trim() || undefined } }),
    onSuccess: () => {
      notify.success('Collection created');
      setCreateOpen(false);
      setName('');
      setDescription('');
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
    mutationFn: () => api(`/collections/${openCollection?.id}/documents`, { method: 'POST', json: { documentIds: selected } }),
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

  return (
    <div>
      <PageHeader
        title="Collections"
        description="Group judgments by matter, statute or argument. Collections are private to your account."
        breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Collections' }]}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <FolderPlus /> New collection
          </Button>
        }
      />

      {isError ? (
        <Alert variant="danger" title="Could not load collections">
          {errorText(error)}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Retry
          </button>
        </Alert>
      ) : isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-32" />
          ))}
        </div>
      ) : data?.items.length === 0 ? (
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
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data?.items.map((collection) => (
            <Card key={collection.id} className="flex flex-col">
              <CardHeader className="flex-row items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="truncate">{collection.name}</CardTitle>
                  <p className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">
                    {collection.description || 'No description'}
                  </p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${collection.name}`} onClick={() => setDeleteTarget(collection)}>
                  <Trash2 />
                </Button>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col justify-between gap-3">
                <Badge variant="outline">{collection.documentCount} judgments</Badge>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setOpenCollection(collection);
                    setSelected([]);
                  }}
                >
                  Open collection
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader title="New collection" description="A collection can hold any number of judgments from your library." />
          <div className="space-y-3">
            <Field label="Name">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Anticipatory bail · financial fraud" />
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

      <Dialog
        open={Boolean(openCollection)}
        onOpenChange={(open) => {
          if (!open) {
            setOpenCollection(null);
            setAddOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader title={openCollection?.name ?? 'Collection'} description={openCollection?.description ?? undefined} />
          {detailLoading ? (
            <Skeleton className="h-32" />
          ) : detail?.documents.length === 0 ? (
            <EmptyState title="This collection is empty" description="Add judgments from your library." />
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {detail?.documents.map((doc) => (
                <li key={doc.id} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <Link to={`/judgments/${doc.id}`} className="truncate text-[12.5px] font-medium hover:underline">
                      {doc.title}
                    </Link>
                    <p className="text-[11px] text-muted-foreground">{doc.pageCount} pages</p>
                  </div>
                  <StatusBadge status={doc.status} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${doc.title}`}
                    onClick={() => openCollection && removeDocument.mutate({ collectionId: openCollection.id, documentId: doc.id })}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(true)}>
              <Plus /> Add judgments
            </Button>
            <Button variant="outline" asChild>
              <Link to={`/judgments?collectionId=${openCollection?.id ?? ''}`}>Search in library</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader title="Add judgments" description="Select processed judgments to add to this collection." />
          <DocumentPicker selected={selected} onChange={setSelected} max={100} onlyProcessed={false} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => addDocuments.mutate()} loading={addDocuments.isPending} disabled={selected.length === 0}>
              Add {selected.length || ''} judgments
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
