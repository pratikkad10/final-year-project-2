import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Clock3, ExternalLink, GitCompareArrows, Landmark, ListChecks, RefreshCw, Scale, Search, Sparkles, Users } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDate } from '@/lib/utils';
import type { CitationItem, SummaryResponse } from '@/types/api';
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
} from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DocumentPicker } from '@/components/DocumentPicker';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';

function useInitialDocument() {
  const [params] = useSearchParams();
  const initial = params.get('documentId');
  const [documentId, setDocumentId] = useState<string | null>(initial);
  return { documentId, setDocumentId };
}

function SelectionCard({
  documentId,
  onChange,
  multiple = false,
  max = 1,
  label,
  hint,
}: {
  documentId: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  max?: number;
  label: string;
  hint?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{label}</CardTitle>
        {hint ? <p className="text-[11.5px] text-muted-foreground">{hint}</p> : null}
      </CardHeader>
      <CardContent>
        <DocumentPicker selected={documentId} onChange={onChange} max={multiple ? max : 1} />
      </CardContent>
    </Card>
  );
}

function SummaryBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground">{children}</div>
    </div>
  );
}

export function SummaryPage() {
  const { documentId, setDocumentId } = useInitialDocument();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['analysis', 'summary', documentId],
    queryFn: () => api<SummaryResponse>(`/analysis/summary/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const regenerate = useMutation({
    mutationFn: () => api<SummaryResponse>('/analysis/summary', { method: 'POST', json: { documentId, refresh: true } }),
    onSuccess: (result) => {
      queryClient.setQueryData(['analysis', 'summary', documentId], result);
      notify.success('Summary regenerated from the stored passages');
    },
    onError: (err: Error) => notify.error(err),
  });

  return (
    <div>
      <PageHeader
        title="Judgment summary"
        description="A structured case summary created directly from the judgment text, with page-level citations."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Judgment Summary' }]}
      />
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-3">
          <SelectionCard
            documentId={documentId ? [documentId] : []}
            onChange={(ids) => setDocumentId(ids[ids.length - 1] ?? null)}
            label="Choose a judgment"
            hint="Only ready judgments can be summarised."
          />
          {data ? (
            <Card>
              <CardContent className="space-y-2 text-[11.5px] text-muted-foreground">
                <p className="flex items-center justify-between">
                  Verified citations <Badge variant={data.citations.length ? 'success' : 'warning'}>{data.citations.length} verified</Badge>
                </p>
                <Button variant="outline" size="sm" className="mt-1 w-full" onClick={() => regenerate.mutate()} loading={regenerate.isPending}>
                  <RefreshCw /> Regenerate summary
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div>
          {!documentId ? (
            <EmptyState
              title="Select a judgment"
              description="Choose a processed judgment to see its overview, issues, reasoning and decision with citations."
              icon={<BookOpen className="size-5" />}
            />
          ) : isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-24 w-full" />
              ))}
            </div>
          ) : isError ? (
            <Alert variant="warning" title="Summary unavailable">
              {errorText(error)}
            </Alert>
          ) : data ? (
            <div className="space-y-3">
              <Card>
                <CardHeader className="flex-row items-center justify-between">
                  <div>
                    <CardTitle>Case overview</CardTitle>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">Generated {formatDate(data.generatedAt)}</p>
                  </div>
                  <Badge variant="primary">{data.legalIssues.length} issues</Badge>
                </CardHeader>
                <CardContent className="space-y-3">
                  <AnswerMarkdown
                    content={data.caseOverview}
                    citations={data.citations}
                    onCitationClick={(citation) => openCitation(navigate, citation)}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SummaryBlock title="Parties">
                      <AnswerMarkdown
                        content={data.parties || 'Not recorded'}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                    <SummaryBlock title="Provisions">
                      <AnswerMarkdown
                        content={data.provisions.length ? data.provisions.join('; ') : 'None identified'}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                    <SummaryBlock title="Facts">
                      <AnswerMarkdown
                        content={data.facts || 'Not recorded'}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                    <SummaryBlock title="Arguments">
                      <AnswerMarkdown
                        content={data.arguments || 'Not recorded'}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                  </div>
                  <SummaryBlock title="Legal issues">
                    {data.legalIssues.length ? (
                      <ul className="list-disc space-y-1 pl-4">
                        {data.legalIssues.map((issue) => (
                          <li key={issue}>
                            <AnswerMarkdown
                              content={issue}
                              citations={data.citations}
                              onCitationClick={(citation) => openCitation(navigate, citation)}
                            />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      'None identified'
                    )}
                  </SummaryBlock>
                  <SummaryBlock title="Reasoning">
                    <AnswerMarkdown
                      content={data.reasoning || 'Not recorded'}
                      citations={data.citations}
                      onCitationClick={(citation) => openCitation(navigate, citation)}
                    />
                  </SummaryBlock>
                  <SummaryBlock title="Decision">
                    <AnswerMarkdown
                      content={data.decision || 'Not recorded'}
                      citations={data.citations}
                      onCitationClick={(citation) => openCitation(navigate, citation)}
                    />
                  </SummaryBlock>
                  {data.observations.length ? (
                    <SummaryBlock title="Observations">
                      <ul className="list-disc space-y-1 pl-4">
                        {data.observations.map((observation) => (
                          <li key={observation}>
                            <AnswerMarkdown
                              content={observation}
                              citations={data.citations}
                              onCitationClick={(citation) => openCitation(navigate, citation)}
                            />
                          </li>
                        ))}
                      </ul>
                    </SummaryBlock>
                  ) : null}
                  <CitationList citations={data.citations.map((citation) => ({ ...citation, documentTitle: citation.documentTitle ?? 'This judgment' }))} />
                </CardContent>
              </Card>
              <p className="text-[10.5px] text-muted-foreground">
                Generated content is a research aid. Always verify the cited page before relying on it.
              </p>
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-3">
        <Button variant="ghost" size="sm" onClick={() => navigate('/analysis/compare')}>
          <GitCompareArrows /> Compare this judgment with others
        </Button>
      </div>
    </div>
  );
}

interface CompareResponse {
  comparison: {
    cases: Array<{
      documentId: string;
      title: string;
      facts: string;
      legalIssues: string[];
      arguments: string;
      reasoning: string;
      provisions: string[];
      decision: string;
    }>;
    similarities: string[];
    differences: string[];
    conflicts: string[];
    conclusion: string;
  };
  citations: CitationItem[];
  insufficientEvidence: boolean;
  generatedAt: string;
}

export function ComparePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const initial = params.get('documentId');
  const [selected, setSelected] = useState<string[]>(initial ? [initial] : []);
  const [focus, setFocus] = useState('');

  const compare = useMutation({
    mutationFn: () =>
      api<CompareResponse>('/analysis/compare', {
        method: 'POST',
        json: { documentIds: selected, focus: focus.trim() || undefined },
      }),
    onError: (err: Error) => notify.error(err),
  });

  return (
    <div>
      <PageHeader
        title="Judgment comparison"
        description="Compare two to four judgments side by side. Differences are drawn only from the text of the selected judgments."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Judgment Comparison' }]}
      />
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <div className="space-y-3">
          <SelectionCard
            documentId={selected}
            onChange={setSelected}
            multiple
            max={4}
            label="Judgments to compare"
            hint="Select 2 to 4 ready judgments to compare side by side."
          />
          <Card>
            <CardContent className="space-y-2">
              <label htmlFor="compare-focus" className="text-[12px] font-medium">
                Focus (optional)
              </label>
              <Textarea
                id="compare-focus"
                rows={3}
                value={focus}
                onChange={(event) => setFocus(event.target.value)}
                placeholder="e.g. standard for grant of anticipatory bail"
              />
              <Button className="w-full" onClick={() => compare.mutate()} loading={compare.isPending} disabled={selected.length < 2}>
                <GitCompareArrows /> Compare {selected.length || ''} judgments
              </Button>
            </CardContent>
          </Card>
          {compare.data ? (
            <Card>
              <CardContent className="space-y-1.5 text-[11.5px] text-muted-foreground">
                <p className="flex items-center justify-between">
                  Verified citations <Badge variant="success">{compare.data.citations.length}</Badge>
                </p>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-3">
          {compare.isPending ? (
            <Card>
              <CardContent className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                <Sparkles className="size-4 animate-pulse text-primary" /> Reviewing the selected judgments to prepare the comparison.
              </CardContent>
            </Card>
          ) : compare.data ? (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Side-by-side</CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[130px]">Aspect</TableHead>
                        {compare.data.comparison.cases.map((item) => (
                          <TableHead key={item.documentId}>{item.title}</TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[
                        ['Facts', 'facts'],
                        ['Issues', 'legalIssues'],
                        ['Arguments', 'arguments'],
                        ['Reasoning', 'reasoning'],
                        ['Provisions', 'provisions'],
                        ['Decision', 'decision'],
                      ].map(([label, key]) => (
                        <TableRow key={key}>
                          <TableCell className="align-top text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</TableCell>
                          {compare.data.comparison.cases.map((item) => {
                            const value = item[key as keyof typeof item];
                            return (
                              <TableCell key={`${item.documentId}-${key}`} className="min-w-[220px] align-top text-[12px] leading-relaxed">
                                {Array.isArray(value) ? (
                                  value.length ? (
                                    <ul className="list-disc space-y-1 pl-4">
                                      {value.map((entry) => (
                                        <li key={entry}>
                                          <AnswerMarkdown
                                            content={entry}
                                            citations={compare.data.citations}
                                            onCitationClick={(citation) => openCitation(navigate, citation)}
                                          />
                                        </li>
                                      ))}
                                    </ul>
                                  ) : (
                                    'Not recorded'
                                  )
                                ) : (
                                  <AnswerMarkdown
                                    content={String(value || 'Not recorded')}
                                    citations={compare.data.citations}
                                    onCitationClick={(citation) => openCitation(navigate, citation)}
                                  />
                                )}
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              <div className="grid gap-3 md:grid-cols-2">
                {[
                  { title: 'Similarities', items: compare.data.comparison.similarities, tone: 'success' as const },
                  { title: 'Differences', items: compare.data.comparison.differences, tone: 'info' as const },
                  { title: 'Conflicts', items: compare.data.comparison.conflicts, tone: 'warning' as const },
                ].map((section) => (
                  <Card key={section.title}>
                    <CardHeader className="flex-row items-center justify-between">
                      <CardTitle>{section.title}</CardTitle>
                      <Badge variant={section.tone === 'success' ? 'success' : section.tone === 'warning' ? 'warning' : 'outline'}>
                        {section.items.length}
                      </Badge>
                    </CardHeader>
                    <CardContent>
                      {section.items.length === 0 ? (
                        <p className="text-[12px] text-muted-foreground">None identified.</p>
                      ) : (
                        <ul className="list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed">
                          {section.items.map((item) => (
                            <li key={item}>
                              <AnswerMarkdown
                                content={item}
                                citations={compare.data.citations}
                                onCitationClick={(citation) => openCitation(navigate, citation)}
                              />
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                ))}
                <Card>
                  <CardHeader>
                    <CardTitle>Conclusion</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <AnswerMarkdown
                      content={compare.data.comparison.conclusion || 'Not recorded'}
                      citations={compare.data.citations}
                      onCitationClick={(citation) => openCitation(navigate, citation)}
                    />
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Verified sources</CardTitle>
                </CardHeader>
                <CardContent>
                  <CitationList citations={compare.data.citations} />
                </CardContent>
              </Card>
            </>
          ) : (
            <EmptyState
              title="Nothing compared yet"
              description="Select at least two judgments and run the comparison. Every point links back to the matching judgment page."
              icon={<GitCompareArrows className="size-5" />}
            />
          )}
        </div>
      </div>
    </div>
  );
}

interface EntityRow {
  id?: string;
  type: string;
  value: string;
  normalizedValue?: string | null;
  pageNumber: number | null;
  paragraphNumber: number | null;
  confidence: number | null;
}

interface EntitiesResponse {
  documentId: string;
  documentTitle: string;
  entities: EntityRow[];
  generated: boolean;
}

interface PrecedentRow {
  id: string;
  citedCaseName: string;
  relationshipType: string;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  linkedDocumentId: string;
  linkedDocumentTitle?: string | null;
}

interface PrecedentsResponse {
  documentId: string;
  documentTitle: string;
  relationships: PrecedentRow[];
  disclaimer?: string;
}

const ENTITY_CATEGORY_META: Record<string, { label: string; order: number }> = {
  COURT: { label: 'Courts', order: 1 },
  JUDGE: { label: 'Judges', order: 2 },
  PARTY: { label: 'Parties', order: 3 },
  ACT: { label: 'Acts & Statutes', order: 4 },
  STATUTE: { label: 'Statutes', order: 5 },
  SECTION: { label: 'Sections & Provisions', order: 6 },
  LEGAL_PROVISION: { label: 'Legal Concepts', order: 7 },
  CASE_REFERENCE: { label: 'Case References', order: 8 },
  OTHER: { label: 'Counsel & Other', order: 9 },
  DATE: { label: 'Key Dates', order: 10 },
};

function entityCategoryLabel(type: string) {
  return ENTITY_CATEGORY_META[type]?.label ?? type.replace(/_/g, ' ');
}

export function EntitiesPage() {
  const { documentId, setDocumentId } = useInitialDocument();
  const navigate = useNavigate();

  const entitiesQuery = useQuery({
    queryKey: ['analysis', 'entities', documentId],
    queryFn: () => api<EntitiesResponse>(`/analysis/entities/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const precedentsQuery = useQuery({
    queryKey: ['analysis', 'precedents', documentId],
    queryFn: () => api<PrecedentsResponse>(`/analysis/precedents/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const extractEntities = useMutation({
    mutationFn: () => api<EntitiesResponse>('/analysis/entities', { method: 'POST', json: { documentId } }),
    onSuccess: (result) => {
      entitiesQuery.refetch();
      if (result.entities.length > 0) notify.success(`${quantity(result.entities.length, 'entity', 'entities')} extracted`);
      else notify.info('No entities found', { description: 'This judgment does not name parties, courts, statutes or dates the extractor recognises.' });
    },
    onError: (err: Error) => notify.error(err),
  });

  const extractPrecedents = useMutation({
    mutationFn: () => api<PrecedentsResponse>('/analysis/precedents', { method: 'POST', json: { documentId } }),
    onSuccess: () => {
      precedentsQuery.refetch();
      notify.success('Case references extracted');
    },
    onError: (err: Error) => notify.error(err),
  });

  const grouped = useMemo(() => {
    const map = new Map<string, EntityRow[]>();
    for (const entity of entitiesQuery.data?.entities ?? []) {
      const list = map.get(entity.type) ?? [];
      list.push(entity);
      map.set(entity.type, list);
    }
    return Array.from(map.entries()).sort((a, b) => {
      const orderA = ENTITY_CATEGORY_META[a[0]]?.order ?? 99;
      const orderB = ENTITY_CATEGORY_META[b[0]]?.order ?? 99;
      return orderA !== orderB ? orderA - orderB : a[0].localeCompare(b[0]);
    });
  }, [entitiesQuery.data]);

  return (
    <div>
      <PageHeader
        title="Legal entities & precedents"
        description="Key names, provisions, and case references identified from the judgment text, linked to their source pages."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Legal Entities' }]}
      />
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <SelectionCard
          documentId={documentId ? [documentId] : []}
          onChange={(ids) => setDocumentId(ids[ids.length - 1] ?? null)}
          label="Choose a judgment"
          hint="Identifies names, statutes, and references and links each one to its page."
        />

        <div>
          {!documentId ? (
            <EmptyState title="Select a judgment" description="Choose a processed judgment to extract parties, judges, provisions and case references." icon={<Users className="size-5" />} />
          ) : entitiesQuery.isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-24 w-full" />
              ))}
            </div>
          ) : (
            <Tabs defaultValue="entities">
              <TabsList>
                <TabsTrigger value="entities">Entities</TabsTrigger>
                <TabsTrigger value="precedents">Case references</TabsTrigger>
              </TabsList>

              <TabsContent value="entities" className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-muted-foreground">
                    {entitiesQuery.data?.entities.length
                      ? `${quantity(entitiesQuery.data.entities.length, 'entity', 'entities')} found across ${grouped.length} ${grouped.length === 1 ? 'category' : 'categories'}`
                      : entitiesQuery.data?.generated
                        ? 'No matching legal entities found in this judgment'
                        : 'Preparing entities from the judgment text'}
                  </p>
                  <Button size="sm" variant="outline" onClick={() => extractEntities.mutate()} loading={extractEntities.isPending}>
                    <RefreshCw /> Refresh entities
                  </Button>
                </div>
                {entitiesQuery.isError ? (
                  <Alert variant="warning" title="Entities unavailable">
                    {errorText(entitiesQuery.error, 'Entities could not be loaded from the stored passages.')}
                  </Alert>
                ) : grouped.length === 0 ? (
                  <EmptyState
                    title="No entities found"
                    description="No courts, judges, parties, statutes, or dates matched in the stored passages. Try refreshing if this judgment was recently updated."
                    icon={<Users className="size-5" />}
                  />
                ) : (
                  grouped.map(([type, rows]) => (
                    <Card key={type}>
                      <CardHeader className="flex-row items-center justify-between">
                        <CardTitle>{entityCategoryLabel(type)}</CardTitle>
                        <Badge variant="outline">{rows.length}</Badge>
                      </CardHeader>
                      <CardContent className="p-0">
                        <ul className="divide-y divide-border">
                          {rows.map((entity, index) => (
                            <li key={`${entity.value}-${index}`} className="flex items-center justify-between gap-2 px-4 py-2">
                              <div className="min-w-0">
                                <p className="truncate text-[12.5px] font-medium text-foreground">{entity.value}</p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {entity.pageNumber ? (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                                    aria-label={`Open page ${entity.pageNumber}`}
                                    onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${entity.pageNumber}`)}
                                  >
                                    <span>Page {entity.pageNumber}</span>
                                    <ExternalLink className="size-3" />
                                  </Button>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </CardContent>
                    </Card>
                  ))
                )}
              </TabsContent>

              <TabsContent value="precedents" className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-muted-foreground">
                    {precedentsQuery.data?.relationships.length ?? 0} case reference(s) extracted
                  </p>
                  <Button size="sm" variant="outline" onClick={() => extractPrecedents.mutate()} loading={extractPrecedents.isPending}>
                    <Scale /> Extract case references
                  </Button>
                </div>
                {precedentsQuery.isError ? (
                  <Alert variant="warning" title="Precedent analysis unavailable">
                    {errorText(precedentsQuery.error, 'Case references could not be loaded from the stored passages.')}
                  </Alert>
                ) : (precedentsQuery.data?.relationships.length ?? 0) === 0 ? (
                  <EmptyState
                    title="No case references found"
                    description="Extraction lists cases mentioned in the judgment text and links them to judgments already in your library."
                    icon={<Landmark className="size-5" />}
                  />
                ) : (
                  <>
                    <div className="space-y-2">
                      {precedentsQuery.data?.relationships.map((item) => (
                        <Card key={item.id} className="p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium">{item.citedCaseName}</p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                {item.relationshipType}, Page {item.pageNumber ?? 'n/a'}
                                {item.linkedDocumentTitle ? `, in library: ${item.linkedDocumentTitle}` : ', not in your library'}
                              </p>
                            </div>
                            {item.linkedDocumentId ? (
                              <Button variant="outline" size="sm" asChild>
                                <Link to={`/judgments/${item.linkedDocumentId}`}>Open judgment</Link>
                              </Button>
                            ) : null}
                          </div>
                          {item.evidenceExcerpt ? (
                            <p className="mt-2 line-clamp-4 border-l-2 border-border pl-2 text-[11.5px] leading-relaxed text-muted-foreground">
                              {item.evidenceExcerpt}
                            </p>
                          ) : null}
                        </Card>
                      ))}
                    </div>
                    {precedentsQuery.data?.disclaimer ? (
                      <p className="text-[10.5px] text-muted-foreground">{precedentsQuery.data.disclaimer}</p>
                    ) : null}
                  </>
                )}
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}

interface TimelineEvent {
  id?: string;
  eventDate: string | null;
  dateText: string | null;
  description: string;
  pageNumber: number | null;
  sourceExcerpt?: string | null;
}

interface TimelineResponse {
  documentId: string;
  documentTitle: string;
  events: TimelineEvent[];
  generated: boolean;
}

export function TimelinePage() {
  const { documentId, setDocumentId } = useInitialDocument();
  const navigate = useNavigate();

  const timelineQuery = useQuery({
    queryKey: ['analysis', 'timeline', documentId],
    queryFn: () => api<TimelineResponse>(`/analysis/timeline/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const extract = useMutation({
    mutationFn: () => api<TimelineResponse>('/analysis/timeline', { method: 'POST', json: { documentId } }),
    onSuccess: () => {
      timelineQuery.refetch();
      notify.success('Timeline extracted');
    },
    onError: (err: Error) => notify.error(err),
  });

  return (
    <div>
      <PageHeader
        title="Legal timeline"
        description="Chronology of dates and events stated in the judgment, each linked to the page it appears on."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Legal Timeline' }]}
      />
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <SelectionCard
          documentId={documentId ? [documentId] : []}
          onChange={(ids) => setDocumentId(ids[ids.length - 1] ?? null)}
          label="Choose a judgment"
          hint="Dates are taken from the text; unclear dates remain as written."
        />

        <div>
          {!documentId ? (
            <EmptyState title="Select a judgment" description="Choose a processed judgment to build its chronology." icon={<Clock3 className="size-5" />} />
          ) : timelineQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle>{timelineQuery.data?.documentTitle ?? 'Judgment'}</CardTitle>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {timelineQuery.data?.events.length ?? 0} dated event(s)
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => extract.mutate()} loading={extract.isPending}>
                  {timelineQuery.data?.generated ? <RefreshCw /> : <ListChecks />} {timelineQuery.data?.generated ? 'Re-extract' : 'Extract timeline'}
                </Button>
              </CardHeader>
              <CardContent>
                {timelineQuery.isError ? (
                  <Alert variant="warning" title="Timeline unavailable">
                    {errorText(timelineQuery.error, 'The timeline could not be loaded from the stored passages.')}
                  </Alert>
                ) : (timelineQuery.data?.events.length ?? 0) === 0 ? (
                  <EmptyState
                    title="No dated events yet"
                    description="Extraction lists dates explicitly mentioned in the judgment. Run it to build the chronology."
                    icon={<Clock3 className="size-5" />}
                  />
                ) : (
                  <ol className="relative space-y-4 border-l border-border pl-5">
                    {timelineQuery.data?.events.map((event, index) => (
                      <li key={event.id ?? index} className="relative">
                        <span className="absolute -left-[25px] top-1 size-2.5 rounded-full border-2 border-card bg-primary" />
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                          {event.eventDate ? formatDate(event.eventDate) : event.dateText ?? 'Date unclear'}
                        </p>
                        <p className="mt-0.5 text-[12.5px] leading-relaxed">{event.description}</p>
                        <div className="mt-1 flex items-center gap-2">
                          {event.pageNumber ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${event.pageNumber}`)}
                              className="text-[10.5px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                            >
                              Page {event.pageNumber}
                            </button>
                          ) : null}
                          {event.dateText && event.eventDate ? (
                            <span className="text-[10.5px] text-muted-foreground">({event.dateText})</span>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      <p className="mt-3 flex items-center gap-1 text-[10.5px] text-muted-foreground">
        <Search className="size-3" /> Timeline entries are extracted from the judgment text, not inferred from external sources.
      </p>
    </div>
  );
}
