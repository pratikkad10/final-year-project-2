import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileDown,
  FolderKanban,
  FolderPlus,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Plus,
  Scale,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api, apiUrl, getAccessToken } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { downloadBlob, formatDate, relativeTime, titleCase, truncate } from '@/lib/utils';
import type { ProjectSummary, ResearchNote, SavedCitation } from '@/types/api';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Skeleton,
  StatusBadge,
} from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/input';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/overlays';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DocumentPicker } from '@/components/DocumentPicker';
import { openCitation } from '@/components/CitationList';

const STATUS_VARIANT: Record<string, 'primary' | 'success' | 'default'> = {
  ACTIVE: 'primary',
  COMPLETED: 'success',
  ARCHIVED: 'default',
};

interface ProjectDetail {
  id: string;
  name: string;
  description: string | null;
  question: string | null;
  status: 'ACTIVE' | 'ARCHIVED' | 'COMPLETED';
  createdAt: string;
  updatedAt: string;
  documents: Array<{
    id: string;
    title: string;
    status: 'PENDING' | 'UPLOADED' | 'QUEUED' | 'PROCESSING' | 'OCR_REQUIRED' | 'PROCESSED' | 'FAILED' | 'ARCHIVED';
    pageCount: number;
    court: string | null;
    caseNumber: string | null;
    decisionDate: string | null;
  }>;
  notes: ResearchNote[];
  citations: SavedCitation[];
}

async function fetchReport(projectId: string, format: 'pdf' | 'docx' | 'csv', name: string) {
  const token = getAccessToken();
  const response = await fetch(apiUrl(`/reports/projects/${projectId}?format=${format}`), {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    credentials: 'include',
  });
  if (!response.ok) {
    // Carry the status so the toast can explain the failure in plain language.
    throw Object.assign(new Error('The report could not be exported'), {
      status: response.status,
      code: 'EXPORT_FAILED',
    });
  }
  const blob = await response.blob();
  const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'research-report';
  downloadBlob(blob, format === 'csv' ? `${safe}-citations.csv` : `${safe}.${format}`);
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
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

  return (
    <div>
      <PageHeader
        title="Research projects"
        description="Organise judgments, verified citations and notes around a research question, then export a report."
        breadcrumbs={[{ label: 'Research Workspace' }, { label: 'Projects' }]}
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <FolderPlus /> New project
          </Button>
        }
      />

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-40 w-full" />
          ))}
        </div>
      ) : data?.items.length === 0 ? (
        <EmptyState
          title="No research projects"
          description="Create a project to group judgments and build a cited research memo."
          icon={<FolderKanban className="size-5" />}
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              Create project
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data?.items.map((project) => (
            <Card key={project.id} className="flex flex-col">
              <CardHeader className="flex-row items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="truncate">
                    <Link to={`/workspace/projects/${project.id}`} className="hover:underline">
                      {project.name}
                    </Link>
                  </CardTitle>
                  <p className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">{project.question || project.description || 'No research question recorded'}</p>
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
              <CardContent className="flex flex-1 flex-col justify-between gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                  <Badge variant={STATUS_VARIANT[project.status] ?? 'default'} dot>
                    {titleCase(project.status)}
                  </Badge>
                  <span className="tabular-nums">
                    {quantity(project.documentCount, 'judgment')} · {quantity(project.citationCount, 'citation')} · {quantity(project.noteCount, 'note')}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] text-muted-foreground">Updated {relativeTime(project.updatedAt)}</span>
                  <Button variant="outline" size="sm" asChild>
                    <Link to={`/workspace/projects/${project.id}`}>Open</Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader title="New research project" description="A project groups the judgments, citations and notes for one research question." />
          <div className="space-y-3">
            <Field label="Project name">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Anticipatory bail and economic offences" />
            </Field>
            <Field label="Research question (optional)">
              <Textarea rows={2} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="What is the prevailing standard for grant of anticipatory bail in financial fraud cases?" />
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

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [addDocsOpen, setAddDocsOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [form, setForm] = useState({ name: '', description: '', question: '', status: 'ACTIVE' });
  const [noteForm, setNoteForm] = useState({ title: '', content: '' });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);

  const { data: project, isLoading, isError, error } = useQuery({
    queryKey: ['projects', id],
    queryFn: () => api<ProjectDetail>(`/research/projects/${id}`),
    enabled: Boolean(id),
  });

  const update = useMutation({
    mutationFn: () =>
      api(`/research/projects/${id}`, {
        method: 'PATCH',
        json: {
          name: form.name.trim(),
          description: form.description.trim() || undefined,
          question: form.question.trim() || undefined,
          status: form.status as 'ACTIVE' | 'ARCHIVED' | 'COMPLETED',
        },
      }),
    onSuccess: () => {
      notify.success('Project updated');
      setEditOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const addDocuments = useMutation({
    mutationFn: () => api(`/research/projects/${id}/documents`, { method: 'POST', json: { documentIds: selectedDocs } }),
    onSuccess: () => {
      const added = selectedDocs.length;
      setAddDocsOpen(false);
      setSelectedDocs([]);
      if (added === 0) return;
      notify.success(`${quantity(added, 'judgment')} added to this project`);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const removeDocument = useMutation({
    mutationFn: (documentId: string) => api(`/research/projects/${id}/documents/${documentId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Removed from project');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const addNote = useMutation({
    mutationFn: () => api('/research/notes', { method: 'POST', json: { ...noteForm, projectId: id } }),
    onSuccess: () => {
      notify.success('Note added');
      setNoteOpen(false);
      setNoteForm({ title: '', content: '' });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const deleteNote = useMutation({
    mutationFn: (noteId: string) => api(`/research/notes/${noteId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Note deleted');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const deleteCitation = useMutation({
    mutationFn: (citationId: string) => api(`/research/citations/${citationId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Citation removed');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['citations'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const removeProject = useMutation({
    mutationFn: () => api(`/research/projects/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Project deleted');
      navigate('/workspace/projects');
    },
    onError: (err: Error) => notify.error(err),
  });

  const download = async (format: 'pdf' | 'docx' | 'csv') => {
    setExporting(format);
    try {
      await fetchReport(id, format, project?.name ?? 'research-report');
      notify.success(`${format.toUpperCase()} report downloaded`);
    } catch (err) {
      notify.error(err, 'Export failed');
    } finally {
      setExporting(null);
    }
  };

  if (isLoading) return <Skeleton className="h-72 w-full" />;
  if (isError || !project) {
    return (
      <div>
        <PageHeader title="Research project" breadcrumbs={[{ label: 'Research Workspace', href: '/workspace/projects' }, { label: 'Project' }]} />
        <Alert variant="danger" title="Project unavailable">
          {errorText(error, 'The project could not be loaded.')}
        </Alert>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={project.name}
        description={project.question ?? project.description ?? undefined}
        breadcrumbs={[{ label: 'Research Workspace', href: '/workspace/projects' }, { label: project.name }]}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/workspace/projects')}>
              <ArrowLeft /> Projects
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" loading={Boolean(exporting)}>
                  <Download /> Export report
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Download as</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => void download('pdf')}>
                  <FileDown /> PDF report
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void download('docx')}>
                  <FileDown /> Word document
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void download('csv')}>
                  <FileDown /> Citations CSV
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setForm({
                  name: project.name,
                  description: project.description ?? '',
                  question: project.question ?? '',
                  status: project.status,
                });
                setEditOpen(true);
              }}
            >
              <Pencil /> Edit
            </Button>
            <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeleteOpen(true)}>
              <Trash2 /> Delete
            </Button>
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[
          { label: 'Status', value: titleCase(project.status) },
          { label: 'Judgments', value: project.documents.length },
          { label: 'Verified citations', value: project.citations.length },
          { label: 'Notes', value: project.notes.length },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardContent>
              <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">{stat.label}</p>
              <p className="mt-0.5 text-lg font-semibold">{stat.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="documents">
        <TabsList>
          <TabsTrigger value="documents">Judgments ({project.documents.length})</TabsTrigger>
          <TabsTrigger value="citations">Citations ({project.citations.length})</TabsTrigger>
          <TabsTrigger value="notes">Notes ({project.notes.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="documents" className="mt-3">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Supporting judgments</CardTitle>
              <Button variant="outline" size="sm" onClick={() => setAddDocsOpen(true)}>
                <Plus /> Add judgments
              </Button>
            </CardHeader>
            {project.documents.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No judgments in this project" description="Add judgments from your library to ground the research memo." action={<Button size="sm" onClick={() => setAddDocsOpen(true)}>Add judgments</Button>} />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Judgment</TableHead>
                    <TableHead>Court</TableHead>
                    <TableHead>Decided</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-12" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {project.documents.map((doc) => (
                    <TableRow key={doc.id}>
                      <TableCell className="max-w-[340px]">
                        <Link
                          to={`/judgments/${doc.id}`}
                          title={doc.title}
                          className="block truncate font-medium hover:underline"
                        >
                          {doc.title}
                        </Link>
                        <p className="text-[11px] text-muted-foreground">{doc.pageCount} pages</p>
                      </TableCell>
                      <TableCell className="max-w-[240px] text-[11.5px] text-muted-foreground">
                        <span className="block truncate" title={doc.court ?? undefined}>
                          {doc.court ?? '-'}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground">{formatDate(doc.decisionDate)}</TableCell>
                      <TableCell>
                        {doc.status === 'PROCESSED' ? (
                          <span className="text-[11.5px] text-muted-foreground">Available</span>
                        ) : (
                          <StatusBadge status={doc.status} />
                        )}
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${doc.title}`} onClick={() => removeDocument.mutate(doc.id)}>
                          <X />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="citations" className="mt-3">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Verified citations</CardTitle>
              <Button variant="outline" size="sm" asChild>
                <Link to="/search">Find more passages</Link>
              </Button>
            </CardHeader>
            {project.citations.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No citations saved" description="Save passages from search results or answers into this project." />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {project.citations.map((citation) => (
                  <div key={citation.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openCitation(navigate, { ...citation, verified: true })}
                        className="min-w-0 text-left"
                      >
                        <p className="truncate text-[12.5px] font-medium">{citation.documentTitle}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {citation.court ? `${citation.court}, ` : ''}Page {citation.pageNumber ?? 'n/a'}
                          {citation.paragraphNumber ? `, Paragraph ${citation.paragraphNumber}` : ''}
                        </p>
                      </button>
                      <div className="flex shrink-0 gap-1">
                        <Button variant="ghost" size="icon-sm" aria-label="Open citation" onClick={() => openCitation(navigate, { ...citation, verified: true })}>
                          <ExternalLink />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label="Delete citation" onClick={() => deleteCitation.mutate(citation.id)}>
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                    <p className="mt-2 line-clamp-4 border-l-2 border-border pl-2 text-[11.5px] leading-relaxed text-muted-foreground">{citation.excerpt}</p>
                    {citation.note ? <p className="mt-1.5 text-[11px] italic text-muted-foreground">Note: {citation.note}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="notes" className="mt-3">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Research notes</CardTitle>
              <Button variant="outline" size="sm" onClick={() => setNoteOpen(true)}>
                <NotebookPen /> Add note
              </Button>
            </CardHeader>
            {project.notes.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No notes yet" description="Record your analysis and findings. Notes are included in the exported report." />
              </div>
            ) : (
              <div className="grid gap-3 p-4 md:grid-cols-2">
                {project.notes.map((note) => (
                  <div key={note.id} className="rounded-md border border-border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[12.5px] font-medium">{note.title}</p>
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${note.title}`} onClick={() => deleteNote.mutate(note.id)}>
                        <Trash2 />
                      </Button>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[11.5px] leading-relaxed text-muted-foreground">{truncate(note.content, 320)}</p>
                    <p className="mt-1.5 text-[10.5px] text-muted-foreground">Updated {relativeTime(note.updatedAt)}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader title="Edit project" />
          <div className="space-y-3">
            <Field label="Name">
              <Input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
            </Field>
            <Field label="Research question">
              <Textarea rows={2} value={form.question} onChange={(event) => setForm((current) => ({ ...current, question: event.target.value }))} />
            </Field>
            <Field label="Description">
              <Textarea rows={2} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} />
            </Field>
            <Field label="Status">
              <Select value={form.status} onValueChange={(value) => setForm((current) => ({ ...current, status: value }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ACTIVE">Active</SelectItem>
                  <SelectItem value="COMPLETED">Completed</SelectItem>
                  <SelectItem value="ARCHIVED">Archived</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => update.mutate()} loading={update.isPending} disabled={!form.name.trim()}>
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={addDocsOpen} onOpenChange={setAddDocsOpen}>
        <DialogContent>
          <DialogHeader title="Add judgments" description="Select judgments to include in this project's research memo." />
          <DocumentPicker selected={selectedDocs} onChange={setSelectedDocs} max={100} onlyProcessed={false} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddDocsOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => addDocuments.mutate()} loading={addDocuments.isPending} disabled={selectedDocs.length === 0}>
              Add {selectedDocs.length || ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent>
          <DialogHeader title="New research note" />
          <div className="space-y-3">
            <Field label="Title">
              <Input value={noteForm.title} onChange={(event) => setNoteForm((current) => ({ ...current, title: event.target.value }))} />
            </Field>
            <Field label="Note">
              <Textarea rows={8} value={noteForm.content} onChange={(event) => setNoteForm((current) => ({ ...current, content: event.target.value }))} />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoteOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => addNote.mutate()} loading={addNote.isPending} disabled={!noteForm.title.trim() || !noteForm.content.trim()}>
              Save note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this project?"
        description="Its notes and saved citations will also be deleted. Judgments remain in your library."
        destructive
        confirmLabel="Delete project"
        loading={removeProject.isPending}
        onConfirm={() => removeProject.mutate()}
      />
    </div>
  );
}

export function CitationsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [projectFilter, setProjectFilter] = useState('all');

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api<{ items: ProjectSummary[] }>('/research/projects'),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['citations', projectFilter],
    queryFn: () => api<{ items: SavedCitation[] }>(`/research/citations${projectFilter !== 'all' ? `?projectId=${projectFilter}` : ''}`),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/research/citations/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Citation removed');
      void queryClient.invalidateQueries({ queryKey: ['citations'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const grouped = useMemo(() => {
    const map = new Map<string, SavedCitation[]>();
    for (const citation of data?.items ?? []) {
      const key = citation.projectName ?? 'Unfiled';
      const list = map.get(key) ?? [];
      list.push(citation);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [data]);

  return (
    <div>
      <PageHeader
        title="Saved citations"
        description="Passages saved from search results and answers, each linked to its original page."
        breadcrumbs={[{ label: 'Research Workspace' }, { label: 'Saved Citations' }]}
        actions={
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All projects</SelectItem>
              {(projects?.items ?? []).map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-28 w-full" />
          ))}
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No saved citations"
          description="Save a passage from search results or an answer to keep it in your workspace."
          icon={<Scale className="size-5" />}
          action={
            <Button size="sm" asChild>
              <Link to="/search">Search judgments</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-5">
          {grouped.map(([group, citations]) => (
            <div key={group}>
              <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <FolderKanban className="size-3.5" /> {group} ({citations.length})
              </p>
              <div className="grid gap-2 lg:grid-cols-2">
                {citations.map((citation) => (
                  <Card key={citation.id} className="p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <button type="button" className="min-w-0 text-left" onClick={() => openCitation(navigate, { ...citation, verified: true })}>
                        <p className="truncate text-[12.5px] font-medium">{citation.documentTitle}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {citation.court ? `${citation.court}, ` : ''}Page {citation.pageNumber ?? 'n/a'}
                          {citation.paragraphNumber ? `, Paragraph ${citation.paragraphNumber}` : ''}
                        </p>
                      </button>
                      <div className="flex shrink-0 gap-1">
                        <Button variant="ghost" size="icon-sm" aria-label="Open citation" onClick={() => openCitation(navigate, { ...citation, verified: true })}>
                          <ExternalLink />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label="Delete citation" onClick={() => remove.mutate(citation.id)}>
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                    <p className="mt-2 line-clamp-4 border-l-2 border-border pl-2 text-[11.5px] leading-relaxed text-muted-foreground">{citation.excerpt}</p>
                    {citation.note ? <p className="mt-1.5 text-[11px] italic text-muted-foreground">Note: {citation.note}</p> : null}
                    <div className="mt-2 flex items-center justify-between">
                      <Badge variant="success" dot>Verified passage</Badge>
                      <span className="text-[10px] text-muted-foreground">Saved {relativeTime(citation.createdAt)}</span>
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function NotesPage() {
  const queryClient = useQueryClient();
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
        ...(form.projectId !== 'none' ? { projectId: form.projectId } : {}),
      };
      return editing
        ? api(`/research/notes/${editing.id}`, { method: 'PATCH', json: payload })
        : api('/research/notes', { method: 'POST', json: payload });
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

  return (
    <div>
      <PageHeader
        title="Research notes"
        description="Your working notes, optionally attached to a project and included in exported reports."
        breadcrumbs={[{ label: 'Research Workspace' }, { label: 'Research Notes' }]}
        actions={
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setForm({ title: '', content: '', projectId: 'none' });
              setDialogOpen(true);
            }}
          >
            <Plus /> New note
          </Button>
        }
      />

      {isLoading ? (
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-40 w-full" />
          ))}
        </div>
      ) : data?.items.length === 0 ? (
        <EmptyState title="No research notes" description="Write down findings, arguments and open questions as you research." icon={<StickyNote className="size-5" />} action={<Button size="sm" onClick={() => setDialogOpen(true)}>Write a note</Button>} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data?.items.map((note) => (
            <Card key={note.id} className="flex flex-col">
              <CardHeader className="flex-row items-start justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="truncate">{note.title}</CardTitle>
                  <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                    {note.project ? note.project.name : 'Unfiled'}, updated {relativeTime(note.updatedAt)}
                  </p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${note.title}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem
                      onSelect={() => {
                        setEditing(note);
                        setForm({ title: note.title, content: note.content, projectId: note.projectId ?? 'none' });
                        setDialogOpen(true);
                      }}
                    >
                      <Pencil /> Edit note
                    </DropdownMenuItem>
                    <DropdownMenuItem destructive onSelect={() => setDeleteTarget(note)}>
                      <Trash2 /> Delete note
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </CardHeader>
              <CardContent className="flex-1">
                <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-muted-foreground">{truncate(note.content, 420)}</p>
              </CardContent>
              {note.project ? (
                <div className="border-t border-border px-5 py-2">
                  <Link to={`/workspace/projects/${note.project.id}`} className="text-[11px] text-primary hover:underline">
                    Open project →
                  </Link>
                </div>
              ) : null}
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
            <Field label="Project">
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

export function UploadShortcut() {
  return (
    <Button variant="outline" size="sm" asChild>
      <Link to="/judgments/upload">
        <Upload /> Upload judgment
      </Link>
    </Button>
  );
}
