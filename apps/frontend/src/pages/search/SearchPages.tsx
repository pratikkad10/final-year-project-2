import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  BookmarkPlus,
  ExternalLink,
  Filter,
  History,
  MessageSquare,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDate, relativeTime, truncate } from '@/lib/utils';
import type { CitationItem, SearchHistoryItem, SearchResponse, SearchResult } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, EmptyState, PageHeader, Skeleton, Spinner } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';
import { AnswerMarkdown, cleanAnswerText } from '@/components/AnswerMarkdown';
import { CitationList, openCitation, SaveCitationDialog } from '@/components/CitationList';

const HIGHLIGHT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'about', 'from', 'that', 'this', 'these', 'those',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how', 'did',
  'does', 'was', 'were', 'are', 'have', 'has', 'had', 'can', 'could', 'would',
  'should', 'will', 'shall', 'may', 'might', 'into', 'onto', 'upon', 'under',
  'over', 'between', 'against', 'through', 'during', 'before', 'after', 'not',
  'but', 'find', 'show', 'tell', 'give', 'list', 'explain', 'hold', 'held',
  'court', 'courts', 'case', 'cases', 'judgment', 'judgments', 'order', 'law',
  'issue', 'issues', 'matter', 'whether', 'regarding', 'respect', 'discuss',
  'discussing',
]);

export function extractHighlightTerms(query: string): string[] {
  const tokens = query.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  const filtered = tokens.filter(
    (token) => !HIGHLIGHT_STOPWORDS.has(token) && (token.length >= 3 || /^\d{2,}$/.test(token)),
  );
  if (filtered.length > 0) return Array.from(new Set(filtered)).slice(0, 12);
  return Array.from(new Set(tokens.filter((token) => token.length >= 3 || /^\d{2,}$/.test(token)))).slice(0, 12);
}

/** Detects natural-language legal questions that benefit from an automatic RAG answer. */
export function isNaturalLanguageQuestion(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length < 3) return false;
  if (trimmed.endsWith('?')) return true;
  if (
    /^(what|why|how|when|where|who|which|explain|summar(?:ise|ize)|compare|tell|did|does|is|are|can|could|would|should|whether|find)\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return trimmed.split(/\s+/).length >= 5;
}

export function focusedExcerpt(text: string, terms: string[], maxLen = 400): string {
  if (text.length <= maxLen || terms.length === 0) return truncate(text, maxLen);
  const lowered = text.toLowerCase();
  let earliest = -1;
  for (const term of terms) {
    const idx = lowered.indexOf(term.toLowerCase());
    if (idx !== -1 && (earliest === -1 || idx < earliest)) earliest = idx;
  }
  if (earliest === -1 || earliest < maxLen - 80) return truncate(text, maxLen);
  const start = Math.max(0, earliest - Math.floor(maxLen / 3));
  const alignedStart = start > 0 ? Math.max(start, text.indexOf(' ', start) + 1 || start) : 0;
  const slice = text.slice(alignedStart, alignedStart + maxLen);
  const prefix = alignedStart > 0 ? '...' : '';
  const suffix = alignedStart + maxLen < text.length ? '...' : '';
  return `${prefix}${slice.trim()}${suffix}`;
}

export function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const branches = terms.map((term) => {
    const stemmed = term.length >= 6 && /[bcdfghjklmnpqrtvwxz]s$/i.test(term) ? term.slice(0, -1) : term;
    const escaped = stemmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return stemmed.length >= 4 ? `${escaped}[a-z0-9]*` : escaped;
  });
  const pattern = new RegExp(`(\\b(?:${branches.join('|')})\\b)`, 'gi');
  const matcher = new RegExp(`^\\b(?:${branches.join('|')})\\b$`, 'i');
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, index) =>
        matcher.test(part) ? (
          <mark key={index} className="rounded-sm bg-amber-200/70 px-0.5 text-inherit dark:bg-amber-500/30">
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function ResultCard({ result, terms, onSave }: { result: SearchResult; terms: string[]; onSave: (result: SearchResult) => void }) {
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={`/judgments/${result.documentId}`} className="text-[13.5px] font-semibold hover:underline">
            {result.documentTitle}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
            {result.court ? <span>{result.court}</span> : <span>Court not recorded</span>}
            {result.caseNumber ? <span>| {result.caseNumber}</span> : null}
            {result.decisionDate ? <span>| Decided {formatDate(result.decisionDate)}</span> : null}
            <span>| Page {result.pageNumber}</span>
            {result.paragraphNumber ? <span>| Paragraph {result.paragraphNumber}</span> : null}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {result.denseRank === 1 || result.keywordRank === 1 || result.phraseRank === 1 ? (
            <Badge variant="primary" dot>Top match</Badge>
          ) : null}
          {result.phraseRank != null ? (
            <Badge variant="success">Exact phrase</Badge>
          ) : result.denseRank !== null ? (
            <Badge variant="outline">Semantic match</Badge>
          ) : result.keywordRank !== null ? (
            <Badge variant="outline">Keyword match</Badge>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="mt-2 block w-full text-left text-[12.5px] leading-relaxed text-muted-foreground hover:text-foreground"
      >
        <Highlighted text={expanded ? result.excerpt : focusedExcerpt(result.excerpt, terms, 400)} terms={terms} />
      </button>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            openCitation(navigate, {
              chunkId: result.chunkId,
              documentId: result.documentId,
              documentTitle: result.documentTitle,
              court: result.court,
              caseNumber: result.caseNumber,
              decisionDate: result.decisionDate,
              pageNumber: result.pageNumber,
              paragraphNumber: result.paragraphNumber,
              excerpt: result.excerpt,
            })
          }
        >
          <ExternalLink /> Open page {result.pageNumber}
        </Button>
        <Button variant="outline" size="sm" onClick={() => onSave(result)}>
          <BookmarkPlus /> Save citation
        </Button>
        <span className="ml-auto text-[11px] text-muted-foreground">
          {result.pageCount ? `${result.pageCount} pages` : ''}
        </span>
      </div>
    </Card>
  );
}

const EXAMPLES = [
  'Find judgments discussing anticipatory bail in financial fraud cases',
  'What did the court hold about the limitation period for cheque dishonour complaints?',
  'Judgments where circumstantial evidence was held insufficient for conviction',
  'Interpretation of Section 138 of the Negotiable Instruments Act',
];

interface SearchAnswerState {
  status: 'idle' | 'streaming' | 'complete' | 'error';
  content: string;
  citations: CitationItem[];
  insufficientEvidence: boolean;
  evidenceQuality: string | null;
  error: string | null;
  usedDocumentIds: string[];
}

const INITIAL_ANSWER_STATE: SearchAnswerState = {
  status: 'idle',
  content: '',
  citations: [],
  insufficientEvidence: false,
  evidenceQuality: null,
  error: null,
  usedDocumentIds: [],
};

function retrievalModeLabel(retrieval: SearchResponse['retrieval']): string {
  const { denseUsed, keywordUsed, phraseUsed } = retrieval;
  if (denseUsed && (keywordUsed || phraseUsed)) return 'Semantic embeddings + Keyword/Phrase (Hybrid)';
  if (denseUsed) return 'Semantic embeddings';
  if (keywordUsed && phraseUsed) return 'Keyword + Exact phrase';
  if (phraseUsed) return 'Exact phrase';
  if (keywordUsed) return 'Keyword search';
  return 'No matches';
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

  const submit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (input.trim().length < 2) {
      notify.error('Enter at least 2 characters');
      return;
    }
    const next = new URLSearchParams(params);
    next.set('q', input.trim());
    next.delete('page');
    setParams(next);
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

  return (
    <div>
      <PageHeader
        title={advanced ? 'Advanced search' : 'Smart search'}
        description={
          advanced
            ? 'Filter by court, judge, legal provision, tag, and decision date alongside plain-language search.'
            : 'Search judgments using plain English, legal phrases, or case concepts.'
        }
        breadcrumbs={[{ label: 'Legal Research' }, { label: advanced ? 'Advanced Search' : 'Smart Search' }]}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/search/history">
              <History /> Research history
            </Link>
          </Button>
        }
      />

      <Card className="mb-4 shadow-sm">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask a legal question, section, or key phrase"
                className="h-11 rounded-lg pl-10 pr-9 text-[13.5px]"
                aria-label="Legal search query"
              />
              {input ? (
                <button
                  type="button"
                  onClick={() => {
                    setInput('');
                    if (q) {
                      const next = new URLSearchParams(params);
                      next.delete('q');
                      next.delete('page');
                      setParams(next);
                    }
                  }}
                  aria-label="Clear search query"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>
            {!advanced ? (
              <div className="w-full sm:w-[190px]">
                <Select value={mode} onValueChange={(value) => setMode(value as typeof mode)}>
                  <SelectTrigger className="h-11 rounded-lg">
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
            <Button type="submit" className="h-11 rounded-lg px-5" loading={isFetching}>
              <Search /> Search
            </Button>
          </form>

          {advanced ? (
            <div className="space-y-3 border-t border-border/70 pt-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                <div className="space-y-1">
                  <label htmlFor="search-mode" className="block text-[11px] font-medium text-muted-foreground">
                    Match style
                  </label>
                  <Select value={mode} onValueChange={(value) => setMode(value as typeof mode)}>
                    <SelectTrigger id="search-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hybrid">Best match</SelectItem>
                      <SelectItem value="semantic">By legal meaning</SelectItem>
                      <SelectItem value="keyword">Exact wording</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="search-court" className="block text-[11px] font-medium text-muted-foreground">
                    Court
                  </label>
                  <Select value={court || 'all'} onValueChange={(value) => setCourt(value === 'all' ? '' : value)}>
                    <SelectTrigger id="search-court">
                      <SelectValue placeholder="Any court" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Any court</SelectItem>
                      {(facets?.courts ?? []).map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="search-judge" className="block text-[11px] font-medium text-muted-foreground">
                    Judge
                  </label>
                  <Select value={judge || 'all'} onValueChange={(value) => setJudge(value === 'all' ? '' : value)}>
                    <SelectTrigger id="search-judge">
                      <SelectValue placeholder="Any judge" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Any judge</SelectItem>
                      {(facets?.judges ?? []).map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="search-provision" className="block text-[11px] font-medium text-muted-foreground">
                    Section / Act
                  </label>
                  <Input
                    id="search-provision"
                    value={provision}
                    onChange={(event) => setProvision(event.target.value)}
                    placeholder="e.g. Section 138 NI Act"
                    aria-label="Provision filter"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="search-from" className="block text-[11px] font-medium text-muted-foreground">
                    Decision from
                  </label>
                  <Input
                    id="search-from"
                    type="date"
                    value={decisionFrom}
                    onChange={(event) => setDecisionFrom(event.target.value)}
                    aria-label="Decision from"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="search-to" className="block text-[11px] font-medium text-muted-foreground">
                    Decision to
                  </label>
                  <Input
                    id="search-to"
                    type="date"
                    value={decisionTo}
                    onChange={(event) => setDecisionTo(event.target.value)}
                    aria-label="Decision to"
                  />
                </div>
              </div>

              {court || judge || provision || decisionFrom || decisionTo || tagNames.length > 0 ? (
                <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                  <span>
                    {[court, judge, provision, decisionFrom && `From ${decisionFrom}`, decisionTo && `To ${decisionTo}`, ...tagNames]
                      .filter(Boolean)
                      .length}{' '}
                    filter(s) active
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCourt('');
                      setJudge('');
                      setProvision('');
                      setDecisionFrom('');
                      setDecisionTo('');
                      setTagNames([]);
                    }}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <RotateCcw className="size-3" /> Reset filters
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {advanced && (facets?.tags.length ?? 0) > 0 ? (
            <div className="flex flex-wrap items-center gap-3 border-t border-border/70 pt-3">
              <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Filter className="size-3" /> Tags:
              </span>
              {(facets?.tags ?? []).map((tag) => (
                <Checkbox
                  key={tag.id}
                  label={`${tag.value} (${tag.count})`}
                  checked={tagNames.includes(tag.value)}
                  onCheckedChange={(checked) =>
                    setTagNames((current) => (checked ? [...current, tag.value] : current.filter((name) => name !== tag.value)))
                  }
                />
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {!q ? (
        <Card>
          <CardContent className="p-6 sm:p-8">
            <div className="mx-auto max-w-2xl text-center">
              <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Search className="size-5" />
              </div>
              <h2 className="text-base font-semibold text-foreground">Search across your judgment library</h2>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                Searches only the judgments in your library and links every matching passage directly to its page.
              </p>
            </div>
            <div className="mx-auto mt-6 max-w-3xl">
              <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Try an example query
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setInput(example);
                      const next = new URLSearchParams(params);
                      next.set('q', example);
                      setParams(next);
                    }}
                    className="group flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-left text-[12px] text-muted-foreground transition-colors hover:border-primary/50 hover:bg-card hover:text-foreground"
                  >
                    <Search className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/70 group-hover:text-primary" />
                    <span className="leading-snug">{example}</span>
                  </button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : isError ? (
        <Alert variant="danger" title="Search failed">
          {errorText(error)}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Retry
          </button>
        </Alert>
      ) : isFetching && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-32 w-full" />
          ))}
        </div>
      ) : data || answerState.status !== 'idle' ? (
        <>
          {q.trim().length >= 3 ? (
            answerState.status === 'idle' ? (
              <Card className="mb-4">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:px-4">
                  <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                    <BookOpen className="size-4 shrink-0 text-foreground" />
                    <span>Want a summary explanation grounded in these matching judgment passages?</span>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void runAnswer()}>
                    <Scale /> Explain from passages
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <Card className="mb-4 shadow-sm">
                <CardContent className="p-4 sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Scale className="size-4 text-muted-foreground" />
                      <span className="text-[13.5px] font-semibold text-foreground">Research Answer</span>
                      {answerState.status === 'streaming' ? (
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <Spinner className="size-3" /> Preparing answer...
                        </span>
                      ) : !answerState.insufficientEvidence && answerState.evidenceQuality ? (
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <span
                            aria-hidden="true"
                            className={`size-1.5 rounded-full ${
                              answerState.evidenceQuality === 'strong' ? 'bg-emerald-500' : 'bg-blue-500'
                            }`}
                          />
                          {answerState.evidenceQuality === 'strong'
                            ? 'Strong evidence'
                            : answerState.evidenceQuality === 'moderate'
                              ? 'Grounded answer'
                              : 'Limited evidence'}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {answerState.status === 'streaming' ? (
                        <Button size="sm" variant="outline" onClick={stopAnswer}>
                          <Square /> Stop
                        </Button>
                      ) : answerState.status === 'complete' && !answerState.insufficientEvidence && answerState.content ? (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={promoteToChat.isPending}
                          onClick={() => promoteToChat.mutate()}
                        >
                          <MessageSquare /> Continue in AI Assistant
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {answerState.status === 'error' ? (
                    <Alert variant="danger" title="Could not generate an AI answer">
                      {answerState.error ?? 'The AI service could not complete this answer.'}{' '}
                      <button type="button" className="underline" onClick={() => void runAnswer()}>
                        Retry
                      </button>
                    </Alert>
                  ) : answerState.status === 'complete' && answerState.insufficientEvidence ? (
                    <Alert variant="warning" title="No relevant judgment evidence found">
                      {answerState.content}
                    </Alert>
                  ) : answerState.content ? (
                    <>
                      <AnswerMarkdown
                        content={answerState.status === 'streaming' ? cleanAnswerText(answerState.content) : answerState.content}
                        citations={answerState.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                      {answerState.status === 'complete' ? (
                        <>
                          <CitationList citations={answerState.citations} />
                          <p className="mt-2.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <ShieldCheck className="size-3.5 text-emerald-600" />
                            Grounded strictly in your retrieved judgments. Click any source citation to inspect the original PDF page.
                          </p>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <div className="flex items-center gap-2 py-2 text-[12.5px] text-muted-foreground">
                      <Spinner /> Searching judgment embeddings and preparing a grounded explanation...
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          ) : null}

          {data ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                <span>
                  {data.pagination.total} matching passage{data.pagination.total === 1 ? '' : 's'} for “{data.query}”
                </span>
                {data.pagination.total > 0 ? <span>{retrievalModeLabel(data.retrieval)}</span> : null}
              </div>
              {data.retrieval.notes.length > 0 ? (
                <div className="mb-3">
                  <Alert variant="info">{data.retrieval.notes[0]}</Alert>
                </div>
              ) : null}
              {data.results.length === 0 ? (
                <EmptyState
                  title="No matching passages found"
                  description="No uploaded judgment passages matched this query. Try different legal wording, remove filters, or upload a matching judgment."
                />
              ) : (
                <div className="space-y-2">
                  {data.results.map((result) => (
                    <ResultCard key={result.chunkId} result={result} terms={terms} onSave={saveCitation} />
                  ))}
                </div>
              )}
              <div className="mt-3 rounded-md border border-border bg-card">
                <PaginationBar pagination={data.pagination} onPageChange={setPageParam} label="Passages" />
              </div>
            </>
          ) : null}
        </>
      ) : null}

      {saveTarget ? <SaveCitationDialog citation={saveTarget} onClose={() => setSaveTarget(null)} /> : null}
    </div>
  );
}

export function SearchHistoryPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page') ?? '1'));

  const { data, isLoading } = useQuery({
    queryKey: ['search', 'history', page],
    queryFn: () => api<{ items: SearchHistoryItem[]; pagination: { total: number; page: number; limit: number; totalPages: number; hasNext: boolean; hasPrev: boolean } }>(`/search/history?page=${page}&limit=25`),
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
      notify.success('Search history cleared');
      void queryClient.invalidateQueries({ queryKey: ['search', 'history'] });
    },
  });

  return (
    <div>
      <PageHeader
        title="Research history"
        description="Every search you run is stored privately so you can resume your research trail."
        breadcrumbs={[{ label: 'Legal Research' }, { label: 'Research History' }]}
        actions={
          <Button variant="outline" size="sm" onClick={() => clear.mutate()} loading={clear.isPending} disabled={(data?.items.length ?? 0) === 0}>
            <Trash2 /> Clear history
          </Button>
        }
      />
      <Card>
        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : data?.items.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No research history yet"
              description="Searches you run appear here."
              action={
                <Button size="sm" asChild>
                  <Link to="/search">Run a search</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Query</TableHead>
                  <TableHead>Mode</TableHead>
                  <TableHead>Results</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data?.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-[420px]">
                      <Link
                        to={`/search?q=${encodeURIComponent(item.query)}`}
                        title={item.query}
                        className="block truncate font-medium hover:underline"
                      >
                        {item.query}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {item.mode === 'hybrid'
                          ? 'Best match'
                          : item.mode === 'semantic'
                            ? 'By meaning'
                            : item.mode === 'keyword'
                              ? 'Exact wording'
                              : item.mode}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">{item.resultCount}</TableCell>
                    <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">{relativeTime(item.createdAt)}</TableCell>
                    <TableCell>
                      <Button variant="ghost" size="icon-sm" aria-label="Delete search" onClick={() => removeOne.mutate(item.id)}>
                        <Trash2 />
                      </Button>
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
            />
          </>
        )}
      </Card>
      <p className="mt-3 flex items-center gap-1 text-[11px] text-muted-foreground">
        <ShieldCheck className="size-3" /> History is scoped to your account and is never shared.
      </p>
    </div>
  );
}
