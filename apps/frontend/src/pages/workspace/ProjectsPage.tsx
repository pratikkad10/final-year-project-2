import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FolderKanban, FolderPlus, MoreHorizontal, Trash2 } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { relativeTime, titleCase } from '@/lib/utils';
import type { ProjectSummary } from '@/types/api';
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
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
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui/overlays';

type ProjectFilter = 'ALL' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';

export function ProjectsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProjectFilter>('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [question, setQuestion] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api<{ items: ProjectSummary[] }>('/research/projects'),
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/research/projects', {
        method: 'POST',
        json: {
          name: name.trim(),
          description: description.trim() || undefined,
          question: question.trim() || undefined,
        },
      }),
    onSuccess: () => {
      notify.success('Research project created');
      setCreateOpen(false);
      setName('');
      setDescription('');
      setQuestion('');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/research/projects/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Project deleted');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const items = useMemo(() => data?.items ?? [], [data]);
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((project) => {
      if (statusFilter !== 'ALL' && project.status !== statusFilter) return false;
      if (!q) return true;
      return (
        project.name.toLowerCase().includes(q) ||
        (project.question ?? '').toLowerCase().includes(q) ||
        (project.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [items, search, statusFilter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Research projects"
        description="Organise judgments, verified citations, and research notes around a single legal question, then export a formatted report."
        breadcrumbs={[{ label: 'Research Workspace' }, { label: 'Projects' }]}
        actions={
          <Button size="pill-sm" onClick={() => setCreateOpen(true)}>
            <FolderPlus /> New project
          </Button>
        }
      />

      {items.length > 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            pill
            value={search}
            onChange={setSearch}
            placeholder="Filter projects by name or research question..."
            containerClassName="w-full sm:max-w-sm"
            aria-label="Filter projects"
          />
          <Tabs value={statusFilter} onValueChange={(value) => setStatusFilter(value as ProjectFilter)}>
            <TabsList>
              <TabsTrigger value="ALL">All ({items.length})</TabsTrigger>
              <TabsTrigger value="ACTIVE">
                Active ({items.filter((p) => p.status === 'ACTIVE').length})
              </TabsTrigger>
              <TabsTrigger value="COMPLETED">
                Completed ({items.filter((p) => p.status === 'COMPLETED').length})
              </TabsTrigger>
              <TabsTrigger value="ARCHIVED">
                Archived ({items.filter((p) => p.status === 'ARCHIVED').length})
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      ) : null}

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {['pr-1', 'pr-2', 'pr-3', 'pr-4'].map((key) => (
            <Skeleton key={key} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No research projects"
          description="Create a project to group judgments, citations, and notes into an exportable research memo."
          icon={<FolderKanban className="size-5" />}
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Create project
            </Button>
          }
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title="No matching projects"
          description="Adjust the search or status filter above."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch('');
                setStatusFilter('ALL');
              }}
            >
              Reset filters
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((project) => (
            <Card
              key={project.id}
              className="group flex flex-col justify-between transition-all hover:-translate-y-0.5 hover:border-border hover:shadow-[0_14px_30px_-16px_rgba(15,23,42,0.14)]"
            >
              <CardHeader className="flex-row items-start justify-between gap-2 border-b-0 pb-2">
                <div className="min-w-0">
                  <div className="mb-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                    {project.status !== 'ACTIVE' ? (
                      <>
                        <span className="font-medium text-foreground">{titleCase(project.status)}</span>
                        <span>·</span>
                      </>
                    ) : null}
                    <span>Updated {relativeTime(project.updatedAt)}</span>
                  </div>
                  <CardTitle className="truncate text-[15px]">
                    <Link to={`/workspace/projects/${project.id}`} className="hover:text-[var(--color-link)] hover:underline">
                      {project.name}
                    </Link>
                  </CardTitle>
                  <p className="mt-1.5 line-clamp-2 min-h-[2.4rem] text-[12.5px] leading-relaxed text-muted-foreground">
                    {project.question || project.description || 'No research question recorded'}
                  </p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${project.name}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => navigate(`/workspace/projects/${project.id}`)}>
                      <FolderKanban /> Open project
                    </DropdownMenuItem>
                    <DropdownMenuItem destructive onSelect={() => setDeleteTarget(project)}>
                      <Trash2 /> Delete project
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2 border-t border-border/65 py-3.5">
                <span className="text-[11.5px] tabular-nums text-muted-foreground">
                  {quantity(project.documentCount, 'judgment')} · {quantity(project.citationCount, 'citation')} ·{' '}
                  {quantity(project.noteCount, 'note')}
                </span>
                <Button variant="secondary" size="pill-sm" className="h-7 gap-1 px-3 text-[12px]" asChild>
                  <Link to={`/workspace/projects/${project.id}`}>
                    Open <ArrowRight className="size-3.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader
            title="New research project"
            description="A project groups the judgments, citations and notes for one research question."
          />
          <div className="space-y-3">
            <Field label="Project name">
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Anticipatory bail and economic offences"
              />
            </Field>
            <Field label="Research question (optional)">
              <Textarea
                rows={2}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="What is the prevailing standard for grant of anticipatory bail in financial fraud cases?"
              />
            </Field>
            <Field label="Description (optional)">
              <Textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!name.trim()}>
              Create project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete project?"
        description="The project, its notes and its saved citations will be deleted. The judgments remain in your library."
        destructive
        confirmLabel="Delete project"
        loading={remove.isPending}
        onConfirm={() => deleteTarget && remove.mutate(deleteTarget.id)}
      />
    </div>
  );
}
