import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime, relativeTime } from '@/lib/utils';
import type { ChatMessageItem, ChatSessionDetail, ChatSessionSummary, CitationItem, DocumentDetail } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, EmptyState, PageHeader, Skeleton, Spinner } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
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
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';

interface StreamingMeta {
  retrievalNotes?: string[];
  insufficientEvidence?: boolean;
  provider?: string | null;
  model?: string | null;
  evidenceQuality?: string | null;
}

type LocalMessage = ChatMessageItem & StreamingMeta;

export function AssistantPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [renameTarget, setRenameTarget] = useState<ChatSessionSummary | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ChatSessionSummary | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['chat', 'sessions'],
    queryFn: () => api<{ items: ChatSessionSummary[] }>('/chat/sessions'),
  });

  const rename = useMutation({
    mutationFn: () => api(`/chat/sessions/${renameTarget?.id}`, { method: 'PATCH', json: { title: renameTitle.trim() } }),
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

  return (
    <div>
      <PageHeader
        title="AI assistant"
        description="Ask questions grounded in your own judgments. Every citation is verified against the stored passage before it is shown."
        breadcrumbs={[{ label: 'AI Assistant' }, { label: 'Chat History' }]}
        actions={
          <Button size="sm" onClick={() => navigate('/assistant/new')}>
            <Plus /> New conversation
          </Button>
        }
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-20 w-full" />
          ))}
        </div>
      ) : data?.items.length === 0 ? (
        <EmptyState
          title="No conversations yet"
          description="Start a conversation about a judgment, a group of judgments, or your entire library."
          icon={<MessageSquare className="size-5" />}
          action={
            <Button size="sm" onClick={() => navigate('/assistant/new')}>
              Start a conversation
            </Button>
          }
        />
      ) : (
        <div className="space-y-2">
          {data?.items.map((session) => (
            <Card key={session.id} className="flex items-start justify-between gap-3 p-4">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => navigate(`/assistant/${session.id}`)}>
                <p className="truncate text-[13px] font-medium">{session.title}</p>
                <p className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">{session.lastMessage ?? 'No messages yet'}</p>
                <p className="mt-1.5 flex flex-wrap gap-x-2 text-[10.5px] text-muted-foreground">
                  <span>{session.messageCount} messages</span>
                  <span>· {session.documentCount || 'Library-wide'} judgments</span>
                  <span>· {relativeTime(session.updatedAt)}</span>
                </p>
              </button>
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
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [selected, setSelected] = useState<string[]>(documentId ? [documentId] : []);

  const { data: preselected } = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => api<DocumentDetail>(`/documents/${documentId}`),
    enabled: Boolean(documentId),
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/chat/sessions', {
        method: 'POST',
        json: {
          title: title.trim() || undefined,
          documentIds: selected.length ? selected : undefined,
        },
      }),
    onSuccess: (session) => navigate(`/assistant/${session.id}`),
    onError: (err: Error) => notify.error(err),
  });

  return (
    <div>
      <PageHeader
        title="New conversation"
        description="Choose the judgments the assistant may search. Leave empty to search your whole processed library."
        breadcrumbs={[{ label: 'AI Assistant', href: '/assistant' }, { label: 'New Conversation' }]}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/assistant">
              <ArrowLeft /> Back to conversations
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardContent className="space-y-4">
            {preselected ? (
              <Alert variant="info" title="Judgment preselected">
                {preselected.title}
              </Alert>
            ) : null}
            <div className="space-y-1.5">
              <label htmlFor="conversation-title" className="text-[13px] font-medium">
                Conversation title (optional)
              </label>
              <Input
                id="conversation-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Anticipatory bail in financial fraud"
              />
            </div>
            <div>
              <p className="mb-2 text-[13px] font-medium">Judgments in scope</p>
              <DocumentPicker selected={selected} onChange={setSelected} max={50} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <p className="text-[11.5px] text-muted-foreground">
                {selected.length === 0
                  ? 'No judgment selected — questions will search your entire library.'
                  : `${selected.length} judgment(s) selected.`}
              </p>
              <Button onClick={() => create.mutate()} loading={create.isPending}>
                <Plus /> Start conversation
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-2 text-[12px] text-muted-foreground">
              <p className="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck className="size-4 text-emerald-600" /> How answers are built
              </p>
              <p>Your question is embedded and matched against passages you own using hybrid retrieval.</p>
              <p>Only the retrieved excerpts are sent to the language model, never your whole library.</p>
              <p>The model must cite passage IDs. The backend then confirms each ID exists, belongs to you and was retrieved for this question.</p>
              <p>If nothing supports an answer, the assistant says so instead of guessing.</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-2 text-[12px] text-muted-foreground">
              <p className="font-medium text-foreground">Good questions</p>
              {[
                'What were the main reasons the Supreme Court rejected the appeal?',
                'Which findings rest on circumstantial evidence?',
                'What did the court decide about maintainability?',
                'Summarise the arguments made by the respondent.',
              ].map((example) => (
                <p key={example} className="rounded-md bg-muted/50 px-2.5 py-1.5">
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
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(false);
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
      notify.success('Conversation scope updated');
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
          ? { ...message, status: 'FAILED', error: 'Generation stopped. The partial answer may still be saved on the server.' }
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
            current.map((message) => (message.id === assistantId ? { ...message, content: message.content + text } : message)),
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
                    provider: data.provider ? String(data.provider) : message.provider,
                    model: data.model ? String(data.model) : message.model,
                    retrievalNotes: (data.retrieval as { notes?: string[] } | undefined)?.notes,
                    insufficientEvidence: Boolean(data.insufficientEvidence),
                    evidenceQuality: data.evidenceQuality ? String(data.evidenceQuality) : undefined,
                  }
                : message,
            ),
          );
          void queryClient.invalidateQueries({ queryKey: ['chat', 'sessions'] });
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

  const send = async () => {
    const question = input.trim();
    if (question.length < 3 || streaming) return;
    setInput('');
    const assistantId = `stream-${Date.now()}`;
    const now = new Date().toISOString();
    setMessages((current) => [
      ...current,
      {
        id: `local-${Date.now()}`,
        role: 'USER',
        content: question,
        status: 'COMPLETE',
        provider: null,
        model: null,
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
        provider: null,
        model: null,
        latencyMs: null,
        error: null,
        createdAt: now,
        citations: [],
      },
    ]);
    await runStream(`/chat/sessions/${id}/messages`, { question }, assistantId);
  };

  const retry = async (message: LocalMessage) => {
    if (streaming) return;
    const assistantId = `retry-${Date.now()}`;
    setMessages((current) => [
      ...current,
      {
        id: assistantId,
        role: 'ASSISTANT',
        content: '',
        status: 'STREAMING',
        provider: null,
        model: null,
        latencyMs: null,
        error: null,
        createdAt: new Date().toISOString(),
        citations: [],
      },
    ]);
    await runStream(`/chat/sessions/${id}/retry`, {}, assistantId);
    void message;
  };

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-1/3" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (isError || !session) {
    return (
      <div>
        <PageHeader title="Conversation" breadcrumbs={[{ label: 'AI Assistant', href: '/assistant' }, { label: 'Conversation' }]} />
        <Alert variant="danger" title="Conversation unavailable">
          {errorText(error, 'This conversation could not be loaded.')}
        </Alert>
        <Button variant="outline" size="sm" className="mt-3" asChild>
          <Link to="/assistant">Back to conversations</Link>
        </Button>
      </div>
    );
  }

  const scopeLabel =
    session.documents.length === 0
      ? 'Entire processed library'
      : session.documents.length === 1
        ? session.documents[0]?.title
        : `${session.documents.length} selected judgments`;

  return (
    <div className="flex min-h-[calc(100vh-7rem)] flex-col">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Link to="/assistant" className="hover:text-foreground">
              AI Assistant
            </Link>
            <span>/</span>
            <span>Conversation</span>
          </div>
          <h1 className="mt-1 flex items-center gap-2 truncate text-lg font-semibold">
            {session.title}
            <Button variant="ghost" size="icon-sm" onClick={() => setRenameOpen(true)} aria-label="Rename conversation">
              <Pencil />
            </Button>
          </h1>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <BookOpen className="size-3.5" /> {scopeLabel} · {session.messages.length} messages
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setDocumentsOpen(true)}>
            <Settings2 /> Judgments in scope
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 /> Delete
          </Button>
        </div>
      </div>

      <div className="scrollbar-thin flex-1 space-y-5 overflow-y-auto rounded-lg border border-border bg-card p-4 lg:p-6">
        {messages.length === 0 ? (
          <EmptyState
            title="Ask your first question"
            description="Answers are limited to the judgments in scope and cite the exact page of each supporting passage."
            icon={<MessageSquare className="size-5" />}
          />
        ) : (
          messages.map((message) => (
            <div key={message.id} className={message.role === 'USER' ? 'flex justify-end' : 'flex justify-start'}>
              {message.role === 'USER' ? (
                <div className="max-w-[85%] rounded-lg rounded-br-sm bg-primary px-3.5 py-2.5 text-[13px] text-primary-foreground">
                  {message.content}
                </div>
              ) : (
                <div className="w-full max-w-3xl">
                  <div className="mb-1 flex items-center gap-2 text-[10.5px] text-muted-foreground">
                    <span className="font-medium uppercase tracking-wide">Assistant</span>
                    {message.provider ? <Badge variant="outline">{message.provider}</Badge> : null}
                    {message.model && message.model !== 'none' ? <span className="truncate">{message.model}</span> : null}
                    {message.status === 'STREAMING' ? (
                      <span className="flex items-center gap-1">
                        <Spinner className="size-3" /> generating
                      </span>
                    ) : null}
                    {message.createdAt ? <span>{formatDateTime(message.createdAt)}</span> : null}
                  </div>

                  {message.status === 'FAILED' ? (
                    <Alert variant="danger" title="The assistant could not complete this answer">
                      {message.error ?? 'Generation failed.'}
                      <div className="mt-2">
                        <Button variant="outline" size="sm" onClick={() => void retry(message)} disabled={streaming}>
                          <RotateCcw /> Retry
                        </Button>
                      </div>
                    </Alert>
                  ) : message.content ? (
                    <AnswerMarkdown
                      content={message.status === 'STREAMING' ? message.content.replace(/\[\[chunk:[^\]]+\]\]/g, '') : message.content}
                      citations={message.citations}
                      onCitationClick={(citation) => openCitation(navigate, citation)}
                    />
                  ) : (
                    <div className="flex items-center gap-2 py-2 text-[12px] text-muted-foreground">
                      <Spinner /> Retrieving evidence and preparing an answer…
                    </div>
                  )}

                  {message.status === 'COMPLETE' ? (
                    <>
                      {message.insufficientEvidence ? (
                        <div className="mt-2">
                          <Alert variant="warning" title="Insufficient evidence">
                            No verified passage supported a reliable answer, so none was presented as fact.
                          </Alert>
                        </div>
                      ) : null}
                      <CitationList citations={message.citations} />
                      {message.retrievalNotes?.length ? (
                        <div className="mt-2 space-y-1">
                          {message.retrievalNotes.map((note) => (
                            <p key={note} className="flex items-start gap-1.5 text-[10.5px] text-muted-foreground">
                              <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {note}
                            </p>
                          ))}
                        </div>
                      ) : null}
                      <div className="mt-2 flex items-center gap-2 text-[10px] text-muted-foreground">
                        <ShieldCheck className="size-3" /> Answer grounded in {message.citations.length} verified source
                        {message.citations.length === 1 ? '' : 's'}. Verify before relying on it.
                      </div>
                    </>
                  ) : null}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <div className="mt-3 rounded-lg border border-border bg-card p-3">
        <Textarea
          ref={textareaRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder="Ask a question about the judgments in scope…"
          rows={2}
          disabled={streaming}
          className="min-h-[52px] resize-none border-0 shadow-none focus-visible:border-0"
          aria-label="Question"
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="text-[10.5px] text-muted-foreground">Enter to send · Shift+Enter for a new line · Answers are not legal advice.</p>
          <div className="flex gap-1.5">
            {streaming ? (
              <Button variant="outline" size="sm" onClick={stop}>
                <Square /> Stop
              </Button>
            ) : null}
            <Button size="sm" onClick={() => void send()} disabled={streaming || input.trim().length < 3}>
              <ArrowUp /> Ask
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={documentsOpen} onOpenChange={setDocumentsOpen}>
        <DialogContent>
          <DialogHeader
            title="Judgments in scope"
            description="Retrieval is restricted to these judgments. Leave empty to search your entire processed library."
          />
          <DocumentPicker selected={selectedDocs} onChange={setSelectedDocs} max={50} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDocumentsOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => updateDocuments.mutate()} loading={updateDocuments.isPending}>
              Save scope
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
