import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Pencil, Plus, StickyNote, Trash2 } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { formatDateTime, relativeTime, truncate } from '@/lib/utils';
import type { ProjectSummary, ResearchNote } from '@/types/api';
import { Badge, Button, Card, CardContent, CardHeader, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { Field, Input, SearchField, Textarea } from '@/components/ui/input';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';

export function NotesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ResearchNote | null>(null);
  const [form, setForm] = useState({ title: '', content: '', projectId: 'none' });
  const [deleteTarget, setDeleteTarget] = useState<ResearchNote | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['notes'],
    queryFn: () => api<{ items: ResearchNote[] }>('/research/notes'),
  });

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api<{ items: ProjectSummary[] }>('/research/projects'),
  });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        title: form.title.trim(),
        content: form.content.trim(),
        ...(form.projectId !== 'none' ? { projectId: form.projectId } : { projectId: null }),
      };
      return editing
        ? api(`/research/notes/${editing.id}`, { method: 'PATCH', json: payload })
        : api('/research/notes', {
            method: 'POST',
            json: {
              title: form.title.trim(),
              content: form.content.trim(),
              ...(form.projectId !== 'none' ? { projectId: form.projectId } : {}),
            },
          });
    },
    onSuccess: () => {
      notify.success(editing ? 'Note updated' : 'Note created');
      setDialogOpen(false);
      setEditing(null);
      setForm({ title: '', content: '', projectId: 'none' });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/research/notes/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Note deleted');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const openEditor = (note?: ResearchNote) => {
    if (note) {
      setEditing(note);
      setForm({ title: note.title, content: note.content, projectId: note.projectId ?? 'none' });
    } else {
      setEditing(null);
      setForm({ title: '', content: '', projectId: 'none' });
    }
    setDialogOpen(true);
  };

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter((note) => {
      if (projectFilter === 'unfiled' && note.projectId !== null) return false;
      if (projectFilter !== 'all' && projectFilter !== 'unfiled' && note.projectId !== projectFilter) return false;
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.content.toLowerCase().includes(q) ||
        (note.project?.name ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, search, projectFilter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Research notes"
        description="Working legal notes, optionally linked to a research project and included in exported reports."
        breadcrumbs={[{ label: 'Research Workspace' }, { label: 'Research Notes' }]}
        meta={
          data?.items ? (
            <Badge variant="outline" className="tabular-nums">
              {quantity(filteredNotes.length, 'note')}
            </Badge>
          ) : null
        }
        actions={
          <Button size="pill-sm" onClick={() => openEditor()}>
            <Plus /> New note
          </Button>
        }
      />

      {(data?.items.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <SearchField
            pill
            value={search}
            onChange={setSearch}
            placeholder="Search notes by title, content, or project..."
            containerClassName="flex-1"
            aria-label="Search research notes"
          />
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-full sm:w-[220px]" aria-label="Filter notes by project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              <SelectItem value="unfiled">Unfiled notes</SelectItem>
              {(projects?.items ?? []).map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {['rn-1', 'rn-2', 'rn-3', 'rn-4'].map((key) => (
            <Skeleton key={key} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No research notes"
          description="Write down legal findings, arguments, and open questions as you research."
          icon={<StickyNote className="size-5" />}
          action={
            <Button size="sm" onClick={() => openEditor()}>
              Write a note
            </Button>
          }
        />
      ) : filteredNotes.length === 0 ? (
        <EmptyState
          title="No matching notes"
          description="Try a different keyword or project filter."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch('');
                setProjectFilter('all');
              }}
            >
              Reset filters
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredNotes.map((note) => (
            <Card
              key={note.id}
              className="flex flex-col justify-between transition-all hover:-translate-y-0.5 hover:border-border hover:shadow-[0_14px_30px_-16px_rgba(15,23,42,0.14)]"
            >
              <div>
                <CardHeader className="flex-row items-start justify-between gap-2 pb-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => openEditor(note)}
                      className="block w-full truncate text-left text-[14px] font-semibold text-foreground hover:text-[var(--color-link)]"
                    >
                      {note.title}
                    </button>
                    <p className="mt-0.5 text-[11px] text-muted-foreground" title={formatDateTime(note.updatedAt)}>
                      Updated {relativeTime(note.updatedAt)}
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${note.title}`}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onSelect={() => openEditor(note)}>
                        <Pencil /> Edit note
                      </DropdownMenuItem>
                      <DropdownMenuItem destructive onSelect={() => setDeleteTarget(note)}>
                        <Trash2 /> Delete note
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </CardHeader>
                <CardContent className="py-3.5">
                  <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground">
                    {truncate(note.content, 420)}
                  </p>
                </CardContent>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border/65 px-6 py-3 text-[11.5px]">
                {note.project ? (
                  <Link to={`/workspace/projects/${note.project.id}`} className="truncate font-medium text-[var(--color-link)] hover:underline">
                    {note.project.name}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">Unfiled</span>
                )}
                <button
                  type="button"
                  onClick={() => openEditor(note)}
                  className="shrink-0 font-medium text-muted-foreground hover:text-foreground"
                >
                  Edit
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader title={editing ? 'Edit note' : 'New research note'} />
          <div className="space-y-3">
            <Field label="Title">
              <Input value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} />
            </Field>
            <Field label="Research project">
              <Select value={form.projectId} onValueChange={(value) => setForm((current) => ({ ...current, projectId: value }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No project</SelectItem>
                  {(projects?.items ?? []).map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Note">
              <Textarea rows={10} value={form.content} onChange={(event) => setForm((current) => ({ ...current, content: event.target.value }))} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!form.title.trim() || !form.content.trim()}>
              Save note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete note?"
        description="This research note will be permanently deleted."
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() => deleteTarget && remove.mutate(deleteTarget.id)}
      />
    </div>
  );
}
