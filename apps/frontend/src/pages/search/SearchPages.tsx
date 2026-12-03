import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookmarkPlus,
  ExternalLink,
  Filter,
  History,
  Info,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDate, relativeTime, truncate } from '@/lib/utils';
import type { CitationItem, SearchHistoryItem, SearchResponse, SearchResult } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';
import { openCitation, SaveCitationDialog } from '@/components/CitationList';

function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  const matcher = new RegExp(pattern.source, 'i');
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
            {result.caseNumber ? <span>· {result.caseNumber}</span> : null}
            {result.decisionDate ? <span>· Decided {formatDate(result.decisionDate)}</span> : null}
            <span>· Page {result.pageNumber}</span>
            {result.paragraphNumber ? <span>· Paragraph {result.paragraphNumber}</span> : null}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {result.denseRank ? <Badge variant="primary">Semantic #{result.denseRank}</Badge> : null}
          {result.keywordRank ? <Badge variant="outline">Keyword #{result.keywordRank}</Badge> : null}
          <Badge variant="default">{result.score.toFixed(4)}</Badge>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="mt-2 block w-full text-left text-[12.5px] leading-relaxed text-muted-foreground hover:text-foreground"
      >
        <Highlighted text={expanded ? result.excerpt : truncate(result.excerpt, 380)} terms={terms} />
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

export function SearchPage({ advanced = false }: { advanced?: boolean }) {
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

  const filters = { court, judge, provision, tags: tagNames, decisionFrom, decisionTo };

  const { data, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['search', q, page, mode, filters],
    queryFn: () =>
      api<SearchResponse>('/search', {
        method: 'POST',
        json: {
          query: q,
          page,
          limit: 20,
          mode,
          ...(court ? { court } : {}),
          ...(judge ? { judge } : {}),
          ...(provision ? { provision } : {}),
          ...(tagNames.length ? { tags: tagNames } : {}),
          ...(decisionFrom ? { decisionFrom } : {}),
          ...(decisionTo ? { decisionTo } : {}),
        },
      }),
    enabled: q.trim().length >= 2,
  });

  const terms = useMemo(() => q.split(/\s+/).filter((term) => term.length >= 3).slice(0, 6), [q]);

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
        title={advanced ? 'Advanced search' : 'Semantic search'}
        description={
          advanced
            ? 'Combine natural-language retrieval with court, judge, provision, tag and date filters.'
            : 'Ask in plain language. Hybrid retrieval combines embeddings, full-text search and exact phrases.'
        }
        breadcrumbs={[{ label: 'Legal Research' }, { label: advanced ? 'Advanced Search' : 'Semantic Search' }]}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/search/history">
              <History /> Research history
            </Link>
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="space-y-3">
          <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Sparkles className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-primary" />
              <Input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Find judgments discussing anticipatory bail in financial fraud cases…"
                className="h-10 pl-9"
                aria-label="Legal search query"
              />
            </div>
            <Button type="submit" className="h-10" loading={isFetching}>
              <Search /> Search
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <Select value={mode} onValueChange={(value) => setMode(value as typeof mode)}>
              <SelectTrigger className="w-[190px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="hybrid">Hybrid (recommended)</SelectItem>
                <SelectItem value="semantic">Semantic only</SelectItem>
                <SelectItem value="keyword">Keyword only</SelectItem>
              </SelectContent>
            </Select>
            {advanced ? (
              <>
                <Select value={court || 'all'} onValueChange={(value) => setCourt(value === 'all' ? '' : value)}>
                  <SelectTrigger className="w-[190px]">
                    <SelectValue placeholder="Court" />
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
                <Select value={judge || 'all'} onValueChange={(value) => setJudge(value === 'all' ? '' : value)}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder="Judge" />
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
                <Input
                  value={provision}
                  onChange={(event) => setProvision(event.target.value)}
                  placeholder="Section / Act"
                  className="w-[170px]"
                  aria-label="Provision filter"
                />
                <Input type="date" value={decisionFrom} onChange={(event) => setDecisionFrom(event.target.value)} className="w-[150px]" aria-label="Decision from" />
                <Input type="date" value={decisionTo} onChange={(event) => setDecisionTo(event.target.value)} className="w-[150px]" aria-label="Decision to" />
              </>
            ) : null}
          </div>

          {advanced && (facets?.tags.length ?? 0) > 0 ? (
            <div className="flex flex-wrap gap-3 border-t border-border pt-3">
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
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
          <CardContent>
            <EmptyState
              title="Search across your judgment library"
              description="Retrieval runs only over judgments you own. Results show the exact page and paragraph so you can verify the source."
              icon={<Search className="size-5" />}
            />
            <div className="mt-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Example queries</p>
              <div className="flex flex-wrap gap-2">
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
                    className="rounded-full border border-border bg-card px-3 py-1.5 text-left text-[11.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
                  >
                    {example}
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
      ) : data ? (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
            <span>
              {data.pagination.total} matching passage{data.pagination.total === 1 ? '' : 's'} for “{data.query}”
            </span>
            <Badge variant={data.retrieval.denseUsed ? 'success' : 'warning'}>
              {data.retrieval.denseUsed ? 'Semantic index used' : 'Semantic index unavailable'}
            </Badge>
            {data.retrieval.keywordUsed ? <Badge variant="outline">Keyword index used</Badge> : null}
            {data.retrieval.phraseUsed ? <Badge variant="outline">Phrase match</Badge> : null}
          </div>
          {data.retrieval.notes.map((note) => (
            <div key={note} className="mb-2">
              <Alert variant="warning" title="Retrieval note">
                {note}
              </Alert>
            </div>
          ))}
          {data.results.length === 0 ? (
            <EmptyState
              title="No passages found"
              description="Try different wording, remove filters, or upload a relevant judgment. The assistant will not answer without evidence."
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
          <p className="mt-2 flex items-center gap-1 text-[10.5px] text-muted-foreground">
            <Info className="size-3" /> Scores blend dense and keyword ranks; the rank labels show where each retriever placed the passage.
          </p>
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
                      <Link to={`/search?q=${encodeURIComponent(item.query)}`} className="truncate font-medium hover:underline">
                        {item.query}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{item.mode}</Badge>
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
