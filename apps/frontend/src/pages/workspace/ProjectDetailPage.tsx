import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  Globe,
  NotebookPen,
  Pencil,
  Plus,
  Scale,
  Share2,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api, apiUrl, getAccessToken } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { downloadBlob, formatDate, relativeTime, titleCase, truncate } from '@/lib/utils';
import type {
  DocumentStatus,
  ProjectEffectiveRole,
  ProjectMatterIntelligence,
  ProjectPublicAccess,
  ResearchNote,
  SavedCitation,
} from '@/types/api';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Skeleton,
  StatusBadge,
} from '@/components/ui/card';
import { StatCard } from '@/components/ui/stat-card';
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
import { Drawer, DrawerBody, DrawerContent, DrawerHeader } from '@/components/ui/drawer';
import { DocumentPicker } from '@/components/DocumentPicker';
import { openCitation } from '@/components/CitationList';
import { ShareProjectDialog } from '@/components/workspace/ShareProjectDialog';
import { ProjectMatterTabs } from '@/components/workspace/ProjectMatterTabs';
import { ProjectCommentsPanel } from '@/components/workspace/ProjectCommentsPanel';

interface ProjectDetail {
  id: string;
  name: string;
  description: string | null;
  question: string | null;
  status: 'ACTIVE' | 'ARCHIVED' | 'COMPLETED';
  myRole?: ProjectEffectiveRole;
  isOwner?: boolean;
  owner?: { id: string; fullName: string; email: string };
  publicAccess?: ProjectPublicAccess;
  memberCount?: number;
  commentCount?: number;
  createdAt: string;
  updatedAt: string;
  documents: Array<{
    id: string;
    title: string;
    status: DocumentStatus;
    pageCount: number;
    court: string | null;
    caseNumber: string | null;
    decisionDate: string | null;
  }>;
  notes: ResearchNote[];
  citations: SavedCitation[];
}

interface ProjectDocumentPreviewData {
  id: string;
  title: string;
  pageCount: number;
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  judges: string[];
  summary: { caseOverview?: string; decision?: string } | null;
  savedCitations: Array<{ id: string; pageNumber: number | null; paragraphNumber: number | null; excerpt: string; note: string | null }>;
}

async function fetchReport(projectId: string, format: 'pdf' | 'docx' | 'csv', name: string) {
  const token = getAccessToken();
  const response = await fetch(apiUrl(`/reports/projects/${projectId}?format=${format}`), {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    credentials: 'include',
  });
  if (!response.ok) {
    throw Object.assign(new Error('The report could not be exported'), {
      status: response.status,
      code: 'EXPORT_FAILED',
    });
  }
  const blob = await response.blob();
  const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'research-report';
  downloadBlob(blob, format === 'csv' ? `${safe}-citations.csv` : `${safe}.${format}`);
}

export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [addDocsOpen, setAddDocsOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<ResearchNote | null>(null);
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [form, setForm] = useState({ name: '', description: '', question: '', status: 'ACTIVE' });
  const [noteForm, setNoteForm] = useState({ title: '', content: '' });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);

  const { data: project, isLoading, isError, error } = useQuery({
    queryKey: ['projects', id],
    queryFn: () => api<ProjectDetail>(`/research/projects/${id}`),
    enabled: Boolean(id),
  });

  const intelligenceQuery = useQuery({
    queryKey: ['projects', id, 'intelligence'],
    queryFn: () => api<ProjectMatterIntelligence>(`/research/projects/${id}/intelligence`),
    enabled: Boolean(id) && Boolean(project),
  });

  const docPreviewQuery = useQuery({
    queryKey: ['projects', id, 'doc-preview', previewDocId],
    queryFn: () => api<ProjectDocumentPreviewData>(`/research/projects/${id}/documents/${previewDocId}/preview`),
    enabled: Boolean(id) && Boolean(previewDocId),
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

  const saveNote = useMutation({
    mutationFn: () =>
      editingNote
        ? api(`/research/notes/${editingNote.id}`, {
            method: 'PATCH',
            json: { title: noteForm.title.trim(), content: noteForm.content.trim(), projectId: id },
          })
        : api('/research/notes', {
            method: 'POST',
            json: { title: noteForm.title.trim(), content: noteForm.content.trim(), projectId: id },
          }),
    onSuccess: () => {
      notify.success(editingNote ? 'Note updated' : 'Note added');
      setNoteOpen(false);
      setEditingNote(null);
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

  if (isLoading) return <Skeleton className="h-80 w-full rounded-xl" />;
  if (isError || !project) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Research project"
          breadcrumbs={[{ label: 'Research Workspace', href: '/workspace/projects' }, { label: 'Project' }]}
        />
        <Alert variant="danger" title="Project unavailable">
          {errorText(error, 'The project could not be loaded.')}
        </Alert>
      </div>
    );
  }

  const myRole: ProjectEffectiveRole = project.myRole ?? 'OWNER';
  const isOwner = project.isOwner ?? myRole === 'OWNER';
  const canEdit = myRole === 'OWNER' || myRole === 'EDITOR';

  const downloadProjectDocument = async (docId: string, title: string) => {
    try {
      const token = getAccessToken();
      const response = await fetch(apiUrl(`/research/projects/${id}/documents/${docId}/download`), {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!response.ok) throw new Error('Could not download judgment');
      const blob = await response.blob();
      const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'judgment';
      downloadBlob(blob, `${safe}.pdf`);
    } catch (err) {
      notify.error(err);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={project.name}
        description={project.question ?? project.description ?? undefined}
        breadcrumbs={[{ label: 'Research Workspace', href: '/workspace/projects' }, { label: project.name }]}
        meta={
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            {project.status !== 'ACTIVE' ? (
              <span className="font-medium text-foreground">{titleCase(project.status)}</span>
            ) : null}
            {!isOwner && project.owner ? (
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <Users className="size-3.5" /> Shared by {project.owner.fullName} ({myRole.toLowerCase()})
              </span>
            ) : (project.memberCount ?? 0) > 0 || (project.publicAccess && project.publicAccess !== 'DISABLED') ? (
              <span className="inline-flex items-center gap-1 font-medium text-[var(--color-brand-sky)]">
                <Globe className="size-3.5" />
                {project.publicAccess && project.publicAccess !== 'DISABLED' ? 'Public link active' : ''}
                {project.publicAccess && project.publicAccess !== 'DISABLED' && (project.memberCount ?? 0) > 0 ? ' · ' : ''}
                {(project.memberCount ?? 0) > 0 ? quantity(project.memberCount ?? 0, 'collaborator') : ''}
              </span>
            ) : null}
          </div>
        }
        actions={
          <>
            <Button variant="outline" size="pill-sm" onClick={() => navigate('/workspace/projects')}>
              <ArrowLeft /> Projects
            </Button>
            {isOwner ? (
              <Button size="pill-sm" onClick={() => setShareOpen(true)}>
                <Share2 /> Share
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="pill-sm" loading={Boolean(exporting)}>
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
            {canEdit ? (
              <Button
                variant="outline"
                size="pill-sm"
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
            ) : null}
            {isOwner ? (
              <Button variant="ghost" size="pill-sm" className="text-destructive" onClick={() => setDeleteOpen(true)}>
                <Trash2 /> Delete
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Status" value={titleCase(project.status)} hint={`Updated ${relativeTime(project.updatedAt)}`} />
        <StatCard label="Associated judgments" value={project.documents.length} icon={<FileText className="size-4" />} tone="primary" />
        <StatCard label="Saved citations" value={project.citations.length} icon={<Scale className="size-4" />} tone="success" />
        <StatCard label="Research notes" value={project.notes.length} icon={<StickyNote className="size-4" />} />
      </div>

      <Tabs defaultValue="documents" className="space-y-4">
        <TabsList>
          <TabsTrigger value="documents">Judgments ({project.documents.length})</TabsTrigger>
          <TabsTrigger value="citations">Citations ({project.citations.length})</TabsTrigger>
          <TabsTrigger value="notes">Notes ({project.notes.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="documents">
          <Card className="overflow-hidden">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Supporting judgments</CardTitle>
              {canEdit ? (
                <Button variant="outline" size="pill-sm" onClick={() => setAddDocsOpen(true)}>
                  <Plus /> Add judgments
                </Button>
              ) : null}
            </CardHeader>
            {project.documents.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No judgments in this project"
                  description="Add judgments from your library to ground the research memo."
                  action={
                    canEdit ? (
                      <Button size="sm" onClick={() => setAddDocsOpen(true)}>
                        Add judgments
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Judgment</TableHead>
                    <TableHead>Court</TableHead>
                    <TableHead>Decided</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-14 text-right" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {project.documents.map((doc) => (
                    <TableRow key={doc.id}>
                      <TableCell className="max-w-[360px]">
                        {isOwner ? (
                          <Link
                            to={`/judgments/${doc.id}`}
                            title={doc.title}
                            className="block truncate font-medium text-foreground hover:text-[var(--color-link)] hover:underline"
                          >
                            {doc.title}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPreviewDocId(doc.id)}
                            className="block max-w-full truncate text-left font-medium text-foreground hover:text-[var(--color-link)] hover:underline"
                          >
                            {doc.title}
                          </button>
                        )}
                        <p className="text-[11.5px] text-muted-foreground">{doc.pageCount} pages</p>
                      </TableCell>
                      <TableCell className="max-w-[240px] truncate text-[12px] text-muted-foreground">
                        {doc.court ?? '—'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                        {formatDate(doc.decisionDate)}
                      </TableCell>
                      <TableCell>
                        {doc.status === 'PROCESSED' ? (
                          <span className="text-[12px] text-muted-foreground">Available</span>
                        ) : (
                          <StatusBadge status={doc.status} />
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {canEdit ? (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${doc.title}`}
                            onClick={() => removeDocument.mutate(doc.id)}
                          >
                            <X />
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Preview ${doc.title}`}
                            onClick={() => setPreviewDocId(doc.id)}
                          >
                            <ExternalLink />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="citations">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Verified citations</CardTitle>
              <Button variant="outline" size="pill-sm" asChild>
                <Link to="/search">Find more passages</Link>
              </Button>
            </CardHeader>
            {project.citations.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No citations saved"
                  description="Save passages from search results or answers into this project."
                />
              </div>
            ) : (
              <div className="divide-y divide-border/70">
                {project.citations.map((citation) => (
                  <div key={citation.id} className="p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openCitation(navigate, { ...citation, verified: true })}
                        className="min-w-0 text-left"
                      >
                        <p className="truncate text-[13.5px] font-semibold text-foreground hover:text-[var(--color-link)]">
                          {citation.documentTitle}
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                          {citation.court ? `${citation.court} · ` : ''}Page {citation.pageNumber ?? 'n/a'}
                          {citation.paragraphNumber ? ` · Paragraph ${citation.paragraphNumber}` : ''}
                        </p>
                      </button>
                      <div className="flex shrink-0 gap-1">
                        {isOwner ? (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Open citation"
                            onClick={() => openCitation(navigate, { ...citation, verified: true })}
                          >
                            <ExternalLink />
                          </Button>
                        ) : null}
                        {canEdit ? (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Delete citation"
                            onClick={() => deleteCitation.mutate(citation.id)}
                          >
                            <Trash2 />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <p className="mt-2.5 line-clamp-4 border-l-2 border-[var(--color-brand-sky)]/50 pl-3 text-[12.5px] leading-relaxed text-muted-foreground">
                      {citation.excerpt}
                    </p>
                    {citation.note ? (
                      <p className="mt-2 text-[11.5px] italic text-muted-foreground">Note: {citation.note}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="notes">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Research notes</CardTitle>
              {canEdit ? (
                <Button
                  variant="outline"
                  size="pill-sm"
                  onClick={() => {
                    setEditingNote(null);
                    setNoteForm({ title: '', content: '' });
                    setNoteOpen(true);
                  }}
                >
                  <NotebookPen /> Add note
                </Button>
              ) : null}
            </CardHeader>
            {project.notes.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No notes yet"
                  description="Record your analysis and findings. Notes are included in the exported report."
                />
              </div>
            ) : (
              <div className="grid gap-3.5 p-5 md:grid-cols-2">
                {project.notes.map((note) => (
                  <div key={note.id} className="rounded-2xl border border-border/75 bg-muted/35 p-4.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[13.5px] font-semibold text-foreground">{note.title}</p>
                      {canEdit ? (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Edit ${note.title}`}
                            onClick={() => {
                              setEditingNote(note);
                              setNoteForm({ title: note.title, content: note.content });
                              setNoteOpen(true);
                            }}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${note.title}`}
                            onClick={() => deleteNote.mutate(note.id)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      ) : null}
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground">
                      {truncate(note.content, 320)}
                    </p>
                    <p className="mt-2 text-[11px] text-muted-foreground">Updated {relativeTime(note.updatedAt)}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      <ProjectMatterTabs
        projectId={id}
        documentIds={project.documents.map((d) => d.id)}
        canEdit={canEdit}
        intelligence={intelligenceQuery.data}
        isLoading={intelligenceQuery.isLoading}
        onRefreshed={(next) => queryClient.setQueryData<ProjectMatterIntelligence>(['projects', id, 'intelligence'], next)}
      />

      <ProjectCommentsPanel projectId={id} myRole={myRole} />

      <Drawer open={Boolean(previewDocId)} onOpenChange={(open) => !open && setPreviewDocId(null)}>
        <DrawerContent side="right" className="max-w-lg">
          <DrawerHeader title="Project Judgment Preview" description="Scoped view from this shared project." />
          <DrawerBody className="space-y-4">
            {docPreviewQuery.isLoading || !docPreviewQuery.data ? (
              <Skeleton className="h-44 w-full rounded-xl" />
            ) : (
              <>
                <div className="space-y-1.5 rounded-2xl border border-border/80 bg-muted/35 p-4 text-[12.5px]">
                  <p className="text-[14px] font-semibold text-foreground">{docPreviewQuery.data.title}</p>
                  <p className="text-muted-foreground">
                    {docPreviewQuery.data.court ?? 'Court unrecorded'}
                    {docPreviewQuery.data.caseNumber ? ` · ${docPreviewQuery.data.caseNumber}` : ''}
                    {docPreviewQuery.data.decisionDate ? ` · ${formatDate(docPreviewQuery.data.decisionDate)}` : ''}
                  </p>
                  <Button
                    size="pill-sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => void downloadProjectDocument(docPreviewQuery.data.id, docPreviewQuery.data.title)}
                  >
                    <Download /> Download judgment PDF
                  </Button>
                </div>
                {docPreviewQuery.data.summary?.caseOverview ? (
                  <div className="space-y-1">
                    <p className="text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">Overview</p>
                    <p className="text-[13px] leading-relaxed text-foreground">{docPreviewQuery.data.summary.caseOverview}</p>
                  </div>
                ) : null}
                {docPreviewQuery.data.savedCitations.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Cited passages in this project ({docPreviewQuery.data.savedCitations.length})
                    </p>
                    {docPreviewQuery.data.savedCitations.map((c) => (
                      <div key={c.id} className="rounded-xl border-l-2 border-[var(--color-brand-sky)] bg-muted/30 p-3 text-[12px]">
                        <p className="font-medium text-foreground">
                          Page {c.pageNumber ?? 'n/a'}
                          {c.paragraphNumber ? ` · Para ${c.paragraphNumber}` : ''}
                        </p>
                        <p className="mt-1 text-muted-foreground">{c.excerpt}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </DrawerBody>
        </DrawerContent>
      </Drawer>

      {isOwner ? (
        <ShareProjectDialog
          projectId={id}
          projectName={project.name}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
      ) : null}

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

      <Dialog
        open={noteOpen}
        onOpenChange={(open) => {
          setNoteOpen(open);
          if (!open) setEditingNote(null);
        }}
      >
        <DialogContent>
          <DialogHeader title={editingNote ? 'Edit research note' : 'New research note'} />
          <div className="space-y-3">
            <Field label="Title">
              <Input
                value={noteForm.title}
                onChange={(event) => setNoteForm((current) => ({ ...current, title: event.target.value }))}
              />
            </Field>
            <Field label="Note">
              <Textarea
                rows={8}
                value={noteForm.content}
                onChange={(event) => setNoteForm((current) => ({ ...current, content: event.target.value }))}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoteOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => saveNote.mutate()}
              loading={saveNote.isPending}
              disabled={!noteForm.title.trim() || !noteForm.content.trim()}
            >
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
