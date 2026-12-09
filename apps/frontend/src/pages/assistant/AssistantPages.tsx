import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime, relativeTime } from '@/lib/utils';
import type { ChatSessionDetail, ChatSessionSummary, CitationItem, DocumentDetail } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { Input, SearchField } from '@/components/ui/input';
import { Drawer, DrawerBody, DrawerContent, DrawerHeader } from '@/components/ui/drawer';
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
} from '@/components/ui/overlays';
import { DocumentPicker } from '@/components/DocumentPicker';
import { ChatMessageRow, type LocalChatMessage } from '@/components/assistant/ChatMessageRow';
import { ChatScopeRail } from '@/components/assistant/ChatScopeRail';
import { ConversationComposer } from '@/components/assistant/ConversationComposer';

const STARTER_PROMPTS = [
  'What were the main reasons the Supreme Court rejected or allowed the appeal?',
  'Which findings rest on circumstantial evidence or documentary proof?',
  'What did the court decide about maintainability and statutory compliance?',
  'Summarise the arguments made by the petitioner and respondent.',
];

export function AssistantPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [renameTarget, setRenameTarget] = useState<ChatSessionSummary | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ChatSessionSummary | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['chat', 'sessions'],
    queryFn: () => api<{ items: ChatSessionSummary[] }>('/chat/sessions'),
  });

  const rename = useMutation({
    mutationFn: () =>
      api(`/chat/sessions/${renameTarget?.id}`, { method: 'PATCH', json: { title: renameTitle.trim() } }),
    onSuccess: () => {
      notify.success('Conversation renamed');
      setRenameTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'sessions'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/chat/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Conversation deleted');
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'sessions'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (session) =>
        !q ||
        session.title.toLowerCase().includes(q) ||
        (session.lastMessage ?? '').toLowerCase().includes(q),
    );
  }, [data, search]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Research assistant"
        description="Ask questions grounded in your selected judgments. Every citation links directly to the source page."
        breadcrumbs={[{ label: 'Research Assistant' }, { label: 'Chat History' }]}
        actions={
          <Button size="pill-sm" onClick={() => navigate('/assistant/new')}>
            <Plus /> New conversation
          </Button>
        }
      />

      {(data?.items.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            pill
            value={search}
            onChange={setSearch}
            placeholder="Search conversations by title or message..."
            containerClassName="w-full sm:max-w-md"
            aria-label="Search conversations"
          />
          <span className="text-[12px] text-muted-foreground">
            {quantity(filteredSessions.length, 'conversation')}
          </span>
        </div>
      ) : null}

      {isLoading ? (
        <div className="space-y-3">
          {['ch-1', 'ch-2', 'ch-3', 'ch-4'].map((key) => (
            <Skeleton key={key} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No conversations yet"
          description="Select one or more judgments to start a grounded research conversation."
          icon={<MessageSquare className="size-5" />}
          action={
            <Button size="sm" onClick={() => navigate('/assistant/new')}>
              Start a conversation
            </Button>
          }
        />
      ) : filteredSessions.length === 0 ? (
        <EmptyState
          title="No matching conversations"
          description={`No conversation matched "${search.trim()}".`}
          action={
            <Button variant="outline" size="sm" onClick={() => setSearch('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3">
          {filteredSessions.map((session) => (
            <Card
              key={session.id}
              className="group flex items-start justify-between gap-4 p-5 transition-all hover:-translate-y-0.5 hover:border-border hover:shadow-[0_14px_30px_-16px_rgba(15,23,42,0.14)]"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => navigate(`/assistant/${session.id}`)}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-[14.5px] font-semibold text-foreground transition-colors group-hover:text-[var(--color-link)]">
                    {session.title}
                  </p>
                  <Badge variant={session.documentCount ? 'outline' : 'warning'}>
                    {session.documentCount ? quantity(session.documentCount, 'judgment') : 'No judgment selected'}
                  </Badge>
                </div>
                <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">
                  {session.lastMessage ?? 'No messages yet — open to ask your first legal question.'}
                </p>
                <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[11.5px] text-muted-foreground">
                  <span>{quantity(session.messageCount, 'message')}</span>
                  <span title={formatDateTime(session.updatedAt)}>Last active {relativeTime(session.updatedAt)}</span>
                </p>
              </button>

              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="secondary"
                  size="pill-sm"
                  className="hidden sm:inline-flex"
                  onClick={() => navigate(`/assistant/${session.id}`)}
                >
                  Open <ArrowUpRight />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${session.title}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => navigate(`/assistant/${session.id}`)}>
                      <MessageSquare /> Open conversation
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setRenameTarget(session);
                        setRenameTitle(session.title);
                      }}
                    >
                      <Pencil /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem destructive onSelect={() => setDeleteTarget(session)}>
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader title="Rename conversation" />
          <Input value={renameTitle} onChange={(event) => setRenameTitle(event.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button onClick={() => rename.mutate()} loading={rename.isPending} disabled={!renameTitle.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete conversation?"
        description="The conversation and its saved answers will be deleted. Saved citations remain in your workspace."
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() => deleteTarget && remove.mutate(deleteTarget.id)}
      />
    </div>
  );
}

export function NewConversationPage() {
  const [params] = useSearchParams();
  const documentId = params.get('documentId');
  const documentIdsParam = params.get('documentIds');
  const projectIdParam = params.get('projectId');
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState<string[]>(() => {
    if (documentIdsParam) {
      const ids = Array.from(
        new Set(
          documentIdsParam
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ).slice(0, 50);
      if (ids.length > 0) return ids;
    }
    return documentId ? [documentId] : [];
  });
  const [selectionWarning, setSelectionWarning] = useState(false);
  const scopeSectionRef = useRef<HTMLDivElement | null>(null);

  const { data: preselected } = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => api<DocumentDetail>(`/documents/${documentId}`),
    enabled: Boolean(documentId),
  });

  const create = useMutation({
    mutationFn: (documentIds: string[]) =>
      api<{ id: string }>('/chat/sessions', {
        method: 'POST',
        json: {
          title: title.trim() || undefined,
          documentIds,
          ...(projectIdParam ? { projectId: projectIdParam } : {}),
        },
      }),
    onSuccess: (session) => navigate(`/assistant/${session.id}`),
    onError: (err: Error) => notify.error(err),
  });

  const handleSelectionChange = (ids: string[]) => {
    setSelected(ids);
    if (ids.length > 0) setSelectionWarning(false);
  };

  const handleStartConversation = () => {
    if (selected.length === 0) {
      setSelectionWarning(true);
      notify.warning('Select at least one judgment before starting a conversation');
      scopeSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      scopeSectionRef.current?.querySelector('input')?.focus();
      return;
    }
    create.mutate(selected);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="New conversation"
        description="Select one or more judgments from your library to start a grounded research conversation."
        breadcrumbs={[{ label: 'Research Assistant', href: '/assistant' }, { label: 'New Conversation' }]}
        actions={
          <Button variant="outline" size="pill-sm" asChild>
            <Link to="/assistant">
              <ArrowLeft /> Back to conversations
            </Link>
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-8">
          <CardContent className="space-y-5 p-5 sm:p-6">
            {projectIdParam ? (
              <Alert variant="info" title="Scoped to Research Project">
                {quantity(selected.length, 'project judgment')} preselected. Start the conversation to link this discussion directly to your project.
              </Alert>
            ) : preselected ? (
              <Alert variant="info" title="Judgment preselected">
                {preselected.title}
              </Alert>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="conversation-title" className="text-[13px] font-medium text-foreground">
                Conversation title (optional)
              </label>
              <Input
                id="conversation-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Anticipatory bail in financial fraud cases"
              />
            </div>

            <div ref={scopeSectionRef} className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[13px] font-medium text-foreground">
                  Judgment scope <span className="text-red-500">*</span>
                </p>
                {selected.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => handleSelectionChange([])}
                    className="text-[12px] font-medium text-[var(--color-link)] hover:underline"
                  >
                    Clear selection
                  </button>
                ) : null}
              </div>
              {selectionWarning && selected.length === 0 ? (
                <Alert variant="warning" title="Judgment selection required">
                  Select at least one judgment below before starting a conversation.
                </Alert>
              ) : null}
              <DocumentPicker selected={selected} onChange={handleSelectionChange} max={50} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
              <p
                className={
                  selectionWarning && selected.length === 0
                    ? 'text-[12px] font-medium text-amber-700 dark:text-amber-400'
                    : 'text-[12px] text-muted-foreground'
                }
              >
                {selected.length === 0
                  ? 'Select at least one judgment to start this conversation.'
                  : `${quantity(selected.length, 'judgment')} selected for this conversation.`}
              </p>
              <Button size="pill" onClick={handleStartConversation} loading={create.isPending}>
                <Plus /> Start conversation
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4 lg:col-span-4">
          <Card>
            <CardContent className="space-y-3 p-5 text-[12.5px] text-muted-foreground">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <ShieldCheck className="size-4 text-emerald-600" /> Verified legal research
              </p>
              <p className="leading-relaxed">
                Ask focused questions about holdings, judicial reasoning, facts, statutory provisions, or final orders.
              </p>
              <p className="leading-relaxed">
                Every inline citation is checked against stored judgment passages and links directly to the PDF page.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2.5 p-5 text-[12px] text-muted-foreground">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <Sparkles className="size-4 text-[var(--color-brand-sky)]" /> Example legal questions
              </p>
              {STARTER_PROMPTS.map((example) => (
                <p key={example} className="rounded-2xl border border-border/70 bg-muted/40 px-3.5 py-2.5 text-foreground/85">
                  {example}
                </p>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ChatPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const [railDrawerOpen, setRailDrawerOpen] = useState(false);
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [renameOpen, setRenameOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const { data: session, isLoading, isError, error } = useQuery({
    queryKey: ['chat', 'session', id],
    queryFn: () => api<ChatSessionDetail>(`/chat/sessions/${id}`),
    enabled: Boolean(id),
  });

  useEffect(() => {
    if (!session) return;
    setMessages(
      session.messages.map((message) => ({
        ...message,
        retrievalNotes: undefined,
      })),
    );
    setSelectedDocs(session.documents.map((doc) => doc.id));
    setTitleDraft(session.title);
  }, [session]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, streaming]);

  const updateDocuments = useMutation({
    mutationFn: () => api(`/chat/sessions/${id}`, { method: 'PATCH', json: { documentIds: selectedDocs } }),
    onSuccess: () => {
      notify.success('Selected judgments updated');
      setDocumentsOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'session', id] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const rename = useMutation({
    mutationFn: () => api(`/chat/sessions/${id}`, { method: 'PATCH', json: { title: titleDraft.trim() } }),
    onSuccess: () => {
      notify.success('Conversation renamed');
      setRenameOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'session', id] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'sessions'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: () => api(`/chat/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Conversation deleted');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'sessions'] });
      navigate('/assistant');
    },
    onError: (err: Error) => notify.error(err),
  });

  const stop = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setMessages((current) =>
      current.map((message) =>
        message.status === 'STREAMING'
          ? { ...message, status: 'FAILED', error: 'Stopped before the answer finished.' }
          : message,
      ),
    );
  };

  const runStream = async (endpoint: string, body: unknown, assistantId: string) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    await streamApi(
      endpoint,
      body,
      {
        onToken: ({ text }) => {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId ? { ...message, content: message.content + text } : message,
            ),
          );
        },
        onDone: (data) => {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantId
                ? {
                    ...message,
                    id: String(data.messageId ?? message.id),
                    content: String(data.content ?? message.content),
                    status: 'COMPLETE',
                    citations: (data.citations as CitationItem[]) ?? [],
                    retrievalNotes: (data.retrieval as { notes?: string[] } | undefined)?.notes,
                    insufficientEvidence: Boolean(data.insufficientEvidence),
                    evidenceQuality: data.evidenceQuality ? String(data.evidenceQuality) : undefined,
                  }
                : message,
            ),
          );
          void queryClient.invalidateQueries({ queryKey: ['chat', 'sessions'] });
          void queryClient.invalidateQueries({ queryKey: ['chat', 'session', id] });
        },
        onError: (message) => {
          setMessages((current) =>
            current.map((item) => (item.id === assistantId ? { ...item, status: 'FAILED', error: message } : item)),
          );
          notify.error('The answer could not be completed', { description: message });
        },
      },
      controller.signal,
    );
    setStreaming(false);
    abortRef.current = null;
  };

  const send = async (overrideText?: string) => {
    const question = (overrideText ?? input).trim();
    if (question.length < 3 || streaming) return;
    if (!session || session.documents.length === 0) {
      notify.warning('Select at least one judgment before asking a question');
      setDocumentsOpen(true);
      return;
    }
    if (!overrideText) setInput('');
    const assistantId = `stream-${Date.now()}`;
    const now = new Date().toISOString();
    setMessages((current) => [
      ...current,
      {
        id: `local-${Date.now()}`,
        role: 'USER',
        content: question,
        status: 'COMPLETE',
        latencyMs: null,
        error: null,
        createdAt: now,
        citations: [],
      },
      {
        id: assistantId,
        role: 'ASSISTANT',
        content: '',
        status: 'STREAMING',
        latencyMs: null,
        error: null,
        createdAt: now,
        citations: [],
      },
    ]);
    await runStream(`/chat/sessions/${id}/messages`, { question }, assistantId);
  };

  const retry = async (message: LocalChatMessage) => {
    if (streaming) return;
    if (!session || session.documents.length === 0) {
      notify.warning('Select at least one judgment before asking a question');
      setDocumentsOpen(true);
      return;
    }
    const assistantId = `retry-${Date.now()}`;
    setMessages((current) => [
      ...current,
      {
        id: assistantId,
        role: 'ASSISTANT',
        content: '',
        status: 'STREAMING',
        latencyMs: null,
        error: null,
        createdAt: new Date().toISOString(),
        citations: [],
      },
    ]);
    await runStream(`/chat/sessions/${id}/retry`, {}, assistantId);
    void message;
  };

  const threadCitations = useMemo(() => {
    const seen = new Set<string>();
    const collected: CitationItem[] = [];
    for (const msg of messages) {
      for (const cite of msg.citations ?? []) {
        const key = `${cite.chunkId ?? cite.documentId}-${cite.pageNumber ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(cite);
      }
    }
    return collected;
  }, [messages]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  }

  if (isError || !session) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Conversation"
          breadcrumbs={[{ label: 'Research Assistant', href: '/assistant' }, { label: 'Conversation' }]}
        />
        <Alert variant="danger" title="Conversation unavailable">
          {errorText(error, 'This conversation could not be loaded.')}
        </Alert>
        <Button variant="outline" size="sm" asChild>
          <Link to="/assistant">Back to conversations</Link>
        </Button>
      </div>
    );
  }

  const hasSelectedDocuments = session.documents.length > 0;
  const scopeLabel = !hasSelectedDocuments
    ? 'No judgment selected'
    : session.documents.length === 1
      ? (session.documents[0]?.title ?? '1 selected judgment')
      : `${session.documents.length} selected judgments`;

  const handleSaveDocuments = () => {
    if (selectedDocs.length === 0) {
      notify.warning('Select at least one judgment for this conversation');
      return;
    }
    updateDocuments.mutate();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/80 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
            {session.projectId && session.projectName ? (
              <>
                <Link to={`/workspace/projects/${session.projectId}`} className="font-medium text-[var(--color-link)] hover:underline">
                  {session.projectName}
                </Link>
                <span>/</span>
              </>
            ) : null}
            <Link to="/assistant" className="hover:text-foreground">
              Research Assistant
            </Link>
            <span>/</span>
            <span>Conversation</span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <h1 className="truncate text-[20px] font-semibold tracking-tight text-foreground">{session.title}</h1>
            <Button variant="ghost" size="icon-sm" onClick={() => setRenameOpen(true)} aria-label="Rename conversation">
              <Pencil />
            </Button>
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <BookOpen className="size-3.5" /> {scopeLabel}
            </span>
            <span>· {quantity(messages.length, 'message')}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="pill-sm" className="xl:hidden" onClick={() => setRailDrawerOpen(true)}>
            <BookOpen /> Scope & sources ({threadCitations.length})
          </Button>
          <Button variant="outline" size="pill-sm" onClick={() => setDocumentsOpen(true)}>
            <Settings2 /> Selected judgments
          </Button>
          <Button variant="ghost" size="pill-sm" className="text-destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 /> Delete
          </Button>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-h-[calc(100vh-14.5rem)] min-w-0 flex-col gap-3">
          {!hasSelectedDocuments ? (
            <Alert
              variant="warning"
              title="No judgment selected"
              action={
                <Button size="pill-sm" variant="outline" onClick={() => setDocumentsOpen(true)}>
                  Select judgments
                </Button>
              }
            >
              Select at least one judgment before asking questions in this conversation.
            </Alert>
          ) : null}
          <Card className="flex-1 overflow-hidden">
            <div className="scrollbar-thin h-full max-h-[calc(100vh-22rem)] min-h-[360px] space-y-5 overflow-y-auto p-4 sm:p-6">
              {messages.length === 0 ? (
                <div className="mx-auto max-w-xl py-8 text-center">
                  <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)]">
                    <MessageSquare className="size-5" />
                  </div>
                  <h2 className="text-[15.5px] font-semibold text-foreground">
                    {hasSelectedDocuments ? 'Ask your first legal question' : 'Select a judgment to begin'}
                  </h2>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
                    {hasSelectedDocuments
                      ? 'Answers draw strictly from your selected judgments and link every claim to verified page citations.'
                      : 'Conversations require at least one selected judgment so every answer is grounded in verified passages.'}
                  </p>
                  {hasSelectedDocuments ? (
                    <div className="mt-5 grid gap-2.5 text-left sm:grid-cols-2">
                      {STARTER_PROMPTS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => void send(prompt)}
                          className="rounded-2xl border border-border/75 bg-muted/35 px-4 py-3 text-[12px] text-muted-foreground transition-all hover:border-border hover:bg-card hover:text-foreground"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-5 flex justify-center">
                      <Button size="pill" onClick={() => setDocumentsOpen(true)}>
                        <BookOpen /> Select judgments
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                messages.map((message) => (
                  <ChatMessageRow
                    key={message.id}
                    message={message}
                    streaming={streaming}
                    onRetry={(msg) => void retry(msg)}
                  />
                ))
              )}
              <div ref={bottomRef} />
            </div>
          </Card>

          <ConversationComposer
            textareaRef={textareaRef}
            value={input}
            onChange={setInput}
            onSend={() => void send()}
            onStop={stop}
            streaming={streaming}
            scopeSummary={
              hasSelectedDocuments
                ? quantity(session.documents.length, 'judgment')
                : 'Select a judgment'
            }
            onOpenScope={() => setDocumentsOpen(true)}
            hasSelection={hasSelectedDocuments}
          />
          <p className="text-center text-[11px] text-muted-foreground">
            For legal research reference only, not legal advice. Always verify cited passages in the judgment PDF.
          </p>
        </div>

        <div className="hidden xl:block">
          <div className="sticky top-20">
            <ChatScopeRail
              documents={session.documents}
              citations={threadCitations}
              onEditScope={() => setDocumentsOpen(true)}
            />
          </div>
        </div>
      </div>

      <Drawer open={railDrawerOpen} onOpenChange={setRailDrawerOpen}>
        <DrawerContent side="right" className="max-w-md">
          <DrawerHeader title="Scope & verified sources" description="Judgments included and citations found in this thread." />
          <DrawerBody>
            <ChatScopeRail
              documents={session.documents}
              citations={threadCitations}
              onEditScope={() => {
                setRailDrawerOpen(false);
                setDocumentsOpen(true);
              }}
            />
          </DrawerBody>
        </DrawerContent>
      </Drawer>

      <Dialog open={documentsOpen} onOpenChange={setDocumentsOpen}>
        <DialogContent>
          <DialogHeader
            title="Selected judgments"
            description="Select at least one judgment to scope this conversation."
          />
          {selectedDocs.length === 0 ? (
            <Alert variant="warning" title="Judgment selection required">
              Select at least one judgment below before saving or asking questions.
            </Alert>
          ) : null}
          <DocumentPicker selected={selectedDocs} onChange={setSelectedDocs} max={50} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDocumentsOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveDocuments} loading={updateDocuments.isPending}>
              Save selection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader title="Rename conversation" />
          <Input value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => rename.mutate()} loading={rename.isPending} disabled={!titleDraft.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this conversation?"
        description="The conversation and its messages will be permanently removed."
        destructive
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
