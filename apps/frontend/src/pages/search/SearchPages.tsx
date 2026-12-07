import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Clock,
  History,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime, relativeTime } from '@/lib/utils';
import type { CitationItem, Pagination, SearchHistoryItem, SearchResponse, SearchResult } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { Input, SearchField } from '@/components/ui/input';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDialog, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';
import { SaveCitationDialog } from '@/components/CitationList';
import {
  extractHighlightTerms,
  focusedExcerpt,
  Highlighted,
  isNaturalLanguageQuestion,
} from '@/components/search/SearchHelpers';
import { SearchResultCard } from '@/components/search/SearchResultCard';
import {
  INITIAL_ANSWER_STATE,
  SearchAnswerPanel,
  type SearchAnswerState,
} from '@/components/search/SearchAnswerPanel';
import { AdvancedFiltersPanel } from '@/components/search/AdvancedFiltersPanel';

export { extractHighlightTerms, focusedExcerpt, Highlighted, isNaturalLanguageQuestion };

const EXAMPLES = [
  'Find judgments discussing anticipatory bail in financial fraud cases',
  'What did the court hold about the limitation period for cheque dishonour complaints?',
  'Judgments where circumstantial evidence was held insufficient for conviction',
  'Interpretation of Section 138 of the Negotiable Instruments Act',
];

function retrievalModeLabel(retrieval: SearchResponse['retrieval']): string {
  const { denseUsed, keywordUsed, phraseUsed } = retrieval;
  if (denseUsed && (keywordUsed || phraseUsed)) return 'Best match';
  if (denseUsed) return 'By legal meaning';
  if (keywordUsed && phraseUsed) return 'Exact wording';
  if (phraseUsed) return 'Exact phrase';
  if (keywordUsed) return 'Word match';
  return 'No matches';
}

function searchModeName(mode: string): string {
  if (mode === 'hybrid') return 'Best match';
  if (mode === 'semantic') return 'By meaning';
  if (mode === 'keyword') return 'Exact wording';
  return mode;
}

export function SearchPage({ advanced = false }: { advanced?: boolean }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1'));
  const [input, setInput] = useState(q);
  const [court, setCourt] = useState('');
  const [judge, setJudge] = useState('');
  const [provision, setProvision] = useState('');
  const [tagNames, setTagNames] = useState<string[]>([]);
  const [decisionFrom, setDecisionFrom] = useState('');
  const [decisionTo, setDecisionTo] = useState('');
  const [mode, setMode] = useState<'hybrid' | 'semantic' | 'keyword'>('hybrid');
  const [saveTarget, setSaveTarget] = useState<CitationItem | null>(null);
  const [answerState, setAnswerState] = useState<SearchAnswerState>(INITIAL_ANSWER_STATE);
  const answerAbortRef = useRef<AbortController | null>(null);

  const { data: facets } = useQuery({
    queryKey: ['search', 'facets'],
    queryFn: () =>
      api<{
        courts: Array<{ value: string; count: number }>;
        judges: Array<{ value: string; count: number }>;
        tags: Array<{ id: string; value: string; count: number }>;
      }>('/search/facets'),
    staleTime: 60_000,
  });

  const recentHistoryQuery = useQuery({
    queryKey: ['search', 'history', 'quick'],
    queryFn: () => api<{ items: SearchHistoryItem[] }>('/search/history?page=1&limit=6'),
    enabled: !q,
    staleTime: 30_000,
  });

  const filters = useMemo(
    () => ({ court, judge, provision, tags: tagNames, decisionFrom, decisionTo }),
    [court, judge, provision, tagNames, decisionFrom, decisionTo],
  );

  const searchPayload = useMemo(
    () => ({
      query: q,
      mode,
      ...(court ? { court } : {}),
      ...(judge ? { judge } : {}),
      ...(provision ? { provision } : {}),
      ...(tagNames.length ? { tags: tagNames } : {}),
      ...(decisionFrom ? { decisionFrom } : {}),
      ...(decisionTo ? { decisionTo } : {}),
    }),
    [q, mode, court, judge, provision, tagNames, decisionFrom, decisionTo],
  );

  const searchPayloadRef = useRef(searchPayload);
  searchPayloadRef.current = searchPayload;

  const { data, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['search', q, page, mode, filters],
    queryFn: () =>
      api<SearchResponse>('/search', {
        method: 'POST',
        json: {
          ...searchPayload,
          page,
          limit: 20,
        },
      }),
    enabled: q.trim().length >= 2,
  });

  const runAnswer = useCallback(async () => {
    const activeQuery = q.trim();
    if (activeQuery.length < 3) return;
    answerAbortRef.current?.abort();
    const controller = new AbortController();
    answerAbortRef.current = controller;
    setAnswerState({
      status: 'streaming',
      content: '',
      citations: [],
      insufficientEvidence: false,
      evidenceQuality: null,
      error: null,
      usedDocumentIds: [],
    });

    await streamApi(
      '/search/answer',
      searchPayloadRef.current,
      {
        onToken: ({ text }) => {
          if (controller.signal.aborted) return;
          setAnswerState((current) => ({ ...current, content: current.content + text }));
        },
        onDone: (payload) => {
          if (controller.signal.aborted) return;
          setAnswerState({
            status: 'complete',
            content: String(payload.content ?? ''),
            citations: (payload.citations as CitationItem[]) ?? [],
            insufficientEvidence: Boolean(payload.insufficientEvidence),
            evidenceQuality: payload.evidenceQuality ? String(payload.evidenceQuality) : null,
            error: null,
            usedDocumentIds: Array.isArray(payload.usedDocumentIds)
              ? (payload.usedDocumentIds as string[])
              : [],
          });
        },
        onError: (message) => {
          if (controller.signal.aborted) return;
          setAnswerState((current) => ({
            ...current,
            status: 'error',
            error: message,
          }));
        },
      },
      controller.signal,
    );
  }, [q]);

  const stopAnswer = () => {
    answerAbortRef.current?.abort();
    setAnswerState((current) =>
      current.status === 'streaming'
        ? { ...current, status: current.content ? 'complete' : 'idle' }
        : current,
    );
  };

  useEffect(() => {
    answerAbortRef.current?.abort();
    if (!q || q.trim().length < 3) {
      setAnswerState(INITIAL_ANSWER_STATE);
      return;
    }
    if (isNaturalLanguageQuestion(q)) {
      void runAnswer();
    } else {
      setAnswerState(INITIAL_ANSWER_STATE);
    }
    return () => {
      answerAbortRef.current?.abort();
    };
  }, [q, mode, runAnswer]);

  const promoteToChat = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/search/promote-to-chat', {
        method: 'POST',
        json: {
          query: q,
          answer: answerState.content,
          documentIds: answerState.usedDocumentIds,
          citationChunkIds: answerState.citations
            .map((c) => c.chunkId)
            .filter((id): id is string => Boolean(id)),
        },
      }),
    onSuccess: (session) => navigate(`/assistant/${session.id}`),
    onError: (err: Error) => notify.error(err),
  });

  const terms = useMemo(() => extractHighlightTerms(q), [q]);

  const runQuery = (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      notify.error('Enter at least 2 characters');
      return;
    }
    setInput(trimmed);
    const next = new URLSearchParams(params);
    next.set('q', trimmed);
    next.delete('page');
    setParams(next);
  };

  const submit = (event?: React.FormEvent) => {
    event?.preventDefault();
    runQuery(input);
  };

  const clearQuery = () => {
    setInput('');
    if (q) {
      const next = new URLSearchParams(params);
      next.delete('q');
      next.delete('page');
      setParams(next);
    }
  };

  const setPageParam = (next: number) => {
    const updated = new URLSearchParams(params);
    updated.set('page', String(next));
    setParams(updated, { replace: true });
  };

  useEffect(() => {
    setInput(q);
  }, [q]);

  const saveCitation = (result: SearchResult) => {
    setSaveTarget({
      chunkId: result.chunkId,
      documentId: result.documentId,
      documentTitle: result.documentTitle,
      court: result.court,
      caseNumber: result.caseNumber,
      decisionDate: result.decisionDate,
      pageNumber: result.pageNumber,
      paragraphNumber: result.paragraphNumber,
      excerpt: result.excerpt,
      verified: true,
      rank: 1,
    });
  };

  const recentItems = recentHistoryQuery.data?.items ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={advanced ? 'Advanced search' : 'Smart search'}
        description={
          advanced
            ? 'Combine plain-language legal queries with court, judge, statutory provision, tag, and date range filters.'
            : 'Search across your judgment library using legal questions, statutory references, or exact phrases.'
        }
        breadcrumbs={[{ label: 'Legal Research' }, { label: advanced ? 'Advanced Search' : 'Smart Search' }]}
        actions={
          <>
            <Button variant="outline" size="pill-sm" asChild>
              <Link to={advanced ? '/search' : '/search/advanced'}>
                <SlidersHorizontal /> {advanced ? 'Smart search' : 'Advanced filters'}
              </Link>
            </Button>
            <Button variant="outline" size="pill-sm" asChild>
              <Link to="/search/history">
                <History /> Research history
              </Link>
            </Button>
          </>
        }
      />

      <Card>
        <CardContent className="space-y-4 p-5 sm:p-6">
          <form onSubmit={submit} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask a legal question, section, or key phrase..."
                className="h-11 rounded-full bg-muted/45 pl-11 pr-10 text-[13.5px] focus-visible:bg-card"
                aria-label="Legal search query"
              />
              {input ? (
                <button
                  type="button"
                  onClick={clearQuery}
                  aria-label="Clear search query"
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>
            {!advanced ? (
              <div className="w-full sm:w-[185px]">
                <Select value={mode} onValueChange={(value) => setMode(value as typeof mode)}>
                  <SelectTrigger className="h-11 rounded-full" aria-label="Search mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hybrid">Best match</SelectItem>
                    <SelectItem value="semantic">By legal meaning</SelectItem>
                    <SelectItem value="keyword">Exact wording</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <Button type="submit" size="pill-lg" className="h-11 px-6" loading={isFetching}>
              <Search /> Search
            </Button>
          </form>

          {advanced ? (
            <AdvancedFiltersPanel
              mode={mode}
              onModeChange={setMode}
              court={court}
              onCourtChange={setCourt}
              judge={judge}
              onJudgeChange={setJudge}
              provision={provision}
              onProvisionChange={setProvision}
              decisionFrom={decisionFrom}
              onDecisionFromChange={setDecisionFrom}
              decisionTo={decisionTo}
              onDecisionToChange={setDecisionTo}
              tagNames={tagNames}
              onTagNamesChange={setTagNames}
              facets={facets}
              onReset={() => {
                setCourt('');
                setJudge('');
                setProvision('');
                setDecisionFrom('');
                setDecisionTo('');
                setTagNames([]);
              }}
            />
          ) : null}
        </CardContent>
      </Card>

      {!q ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <Card className={recentItems.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'}>
            <CardContent className="p-6">
              <div className="mb-4 flex items-center gap-3">
                <span className="flex size-9 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)]">
                  <Sparkles className="size-4" />
                </span>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-foreground">Search across your judgment library</h2>
                  <p className="text-[12px] text-muted-foreground">
                    Hybrid keyword + semantic passage retrieval linked directly to source pages.
                  </p>
                </div>
              </div>
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                Example legal queries
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => runQuery(example)}
                    className="group flex items-start gap-2.5 rounded-2xl border border-border/75 bg-muted/35 px-4 py-3 text-left text-[12.5px] text-muted-foreground transition-all hover:border-border hover:bg-card hover:text-foreground"
                  >
                    <Search className="mt-0.5 size-3.5 shrink-0 text-subtle-foreground group-hover:text-[var(--color-link)]" />
                    <span className="leading-snug">{example}</span>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          {recentItems.length > 0 ? (
            <Card className="lg:col-span-5">
              <CardContent className="p-6">
                <div className="mb-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Clock className="size-4 text-muted-foreground" />
                    <h2 className="text-[14px] font-semibold text-foreground">Recent searches</h2>
                  </div>
                  <Link to="/search/history" className="text-[12px] font-medium text-[var(--color-link)] hover:underline">
                    View all
                  </Link>
                </div>
                <ul className="divide-y divide-border/65">
                  {recentItems.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => runQuery(entry.query)}
                        className="group flex w-full items-center justify-between gap-3 py-2.5 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-medium text-foreground group-hover:text-[var(--color-link)]">
                            {entry.query}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {searchModeName(entry.mode)} · {entry.resultCount} matches · {relativeTime(entry.createdAt)}
                          </p>
                        </div>
                        <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : isError ? (
        <Alert variant="danger" title="Search failed">
          {errorText(error)}{' '}
          <button type="button" className="font-medium underline" onClick={() => void refetch()}>
            Retry
          </button>
        </Alert>
      ) : isFetching && !data ? (
        <div className="space-y-3">
          {['sr-1', 'sr-2', 'sr-3', 'sr-4'].map((key) => (
            <Skeleton key={key} className="h-36 w-full rounded-xl" />
          ))}
        </div>
      ) : data || answerState.status !== 'idle' ? (
        <div className="space-y-4">
          <SearchAnswerPanel
            query={q}
            answerState={answerState}
            onRunAnswer={() => void runAnswer()}
            onStopAnswer={stopAnswer}
            onPromoteToChat={() => promoteToChat.mutate()}
            promoting={promoteToChat.isPending}
          />

          {data ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                <span>
                  <span className="font-semibold text-foreground tabular-nums">{data.pagination.total}</span> matching
                  passage{data.pagination.total === 1 ? '' : 's'} for “{data.query}”
                </span>
                {data.pagination.total > 0 ? <Badge variant="outline">{retrievalModeLabel(data.retrieval)}</Badge> : null}
              </div>
              {data.retrieval.notes.length > 0 ? <Alert variant="info">{data.retrieval.notes[0]}</Alert> : null}
              {data.results.length === 0 ? (
                <EmptyState
                  title="No matching passages found"
                  description="No uploaded judgment passages matched this query. Try different legal wording, remove filters, or upload a matching judgment."
                  action={
                    <Button variant="outline" size="sm" onClick={clearQuery}>
                      Clear search
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {data.results.map((result) => (
                    <SearchResultCard key={result.chunkId} result={result} terms={terms} onSave={saveCitation} />
                  ))}
                </div>
              )}
              {data.pagination.total > 0 ? (
                <Card className="overflow-hidden">
                  <PaginationBar pagination={data.pagination} onPageChange={setPageParam} label="Passages" />
                </Card>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {saveTarget ? <SaveCitationDialog citation={saveTarget} onClose={() => setSaveTarget(null)} /> : null}
    </div>
  );
}

export function SearchHistoryPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page') ?? '1'));
  const [filterText, setFilterText] = useState('');
  const [modeFilter, setModeFilter] = useState('all');
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['search', 'history', page],
    queryFn: () =>
      api<{ items: SearchHistoryItem[]; pagination: Pagination }>(`/search/history?page=${page}&limit=25`),
  });

  const removeOne = useMutation({
    mutationFn: (id: string) => api(`/search/history/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Search removed from history');
      void queryClient.invalidateQueries({ queryKey: ['search', 'history'] });
    },
  });

  const clear = useMutation({
    mutationFn: () => api('/search/history', { method: 'DELETE' }),
    onSuccess: () => {
      setClearConfirmOpen(false);
      notify.success('Search history cleared');
      void queryClient.invalidateQueries({ queryKey: ['search', 'history'] });
    },
  });

  const filteredItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      if (modeFilter !== 'all' && item.mode !== modeFilter) return false;
      if (q && !item.query.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, filterText, modeFilter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Research history"
        description="Every search you run is stored privately so you can revisit and continue your research trail."
        breadcrumbs={[{ label: 'Legal Research', href: '/search' }, { label: 'Research History' }]}
        actions={
          <Button
            variant="outline"
            size="pill-sm"
            onClick={() => setClearConfirmOpen(true)}
            loading={clear.isPending}
            disabled={(data?.items.length ?? 0) === 0}
          >
            <Trash2 /> Clear history
          </Button>
        }
      />

      <Card className="overflow-hidden">
        {(data?.items.length ?? 0) > 0 ? (
          <div className="flex flex-col gap-2.5 border-b border-border/65 p-5 sm:flex-row sm:items-center">
            <SearchField
              pill
              value={filterText}
              onChange={setFilterText}
              placeholder="Filter past searches..."
              containerClassName="flex-1"
              aria-label="Filter research history"
            />
            <Select value={modeFilter} onValueChange={setModeFilter}>
              <SelectTrigger className="w-full sm:w-[170px]" aria-label="Filter by search type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All search types</SelectItem>
                <SelectItem value="hybrid">Best match</SelectItem>
                <SelectItem value="semantic">By meaning</SelectItem>
                <SelectItem value="keyword">Exact wording</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {isLoading ? (
          <div className="space-y-2.5 p-5">
            {['h-1', 'h-2', 'h-3', 'h-4', 'h-5', 'h-6'].map((key) => (
              <Skeleton key={key} className="h-11 w-full" />
            ))}
          </div>
        ) : (data?.items.length ?? 0) === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No research history yet"
              description="Searches you run across your judgment library appear here."
              icon={<History className="size-5" />}
              action={
                <Button size="sm" asChild>
                  <Link to="/search">Run a search</Link>
                </Button>
              }
            />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No matching searches"
              description="Adjust the filter text or search type to view entries."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setFilterText('');
                    setModeFilter('all');
                  }}
                >
                  Reset filters
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Search query</TableHead>
                  <TableHead>Search type</TableHead>
                  <TableHead>Results</TableHead>
                  <TableHead>Date & time</TableHead>
                  <TableHead className="w-32 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-[440px]">
                      <Link
                        to={`/search?q=${encodeURIComponent(item.query)}`}
                        title={item.query}
                        className="block truncate font-medium text-foreground hover:text-[var(--color-link)] hover:underline"
                      >
                        {item.query}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{searchModeName(item.mode)}</Badge>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{item.resultCount}</TableCell>
                    <TableCell className="whitespace-nowrap text-[12px] text-muted-foreground">
                      <span title={formatDateTime(item.createdAt)}>{formatDateTime(item.createdAt)}</span>
                      <span className="ml-1.5 text-muted-foreground/75">({relativeTime(item.createdAt)})</span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button variant="ghost" size="sm" asChild>
                          <Link to={`/search?q=${encodeURIComponent(item.query)}`}>
                            Open <ArrowUpRight />
                          </Link>
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete search"
                          onClick={() => removeOne.mutate(item.id)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PaginationBar
              pagination={data?.pagination}
              onPageChange={(next) => {
                const updated = new URLSearchParams(params);
                updated.set('page', String(next));
                setParams(updated, { replace: true });
              }}
              label="History"
            />
          </>
        )}
      </Card>

      <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <ShieldCheck className="size-3.5" /> Search history is private to your account and is never shared.
      </p>

      <ConfirmDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title="Clear all research history?"
        description="Every saved search query in your research history will be permanently removed."
        confirmLabel="Clear history"
        destructive
        loading={clear.isPending}
        onConfirm={() => clear.mutate()}
      />
    </div>
  );
}
