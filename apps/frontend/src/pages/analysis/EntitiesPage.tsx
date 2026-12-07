import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BookOpen, Calendar, ExternalLink, Landmark, RefreshCw, Scale, Search, Users } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { cn, titleCase } from '@/lib/utils';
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
import { SearchField } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { JudgmentSelectBar, useInitialDocument } from '@/components/analysis/JudgmentSelectBar';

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

function entityCategoryIcon(type: string) {
  switch (type) {
    case 'COURT':
      return <Landmark className="size-3.5 text-[var(--color-brand-sky)]" />;
    case 'JUDGE':
    case 'PARTY':
    case 'OTHER':
      return <Users className="size-3.5 text-[var(--color-brand-sky)]" />;
    case 'ACT':
    case 'STATUTE':
    case 'SECTION':
    case 'LEGAL_PROVISION':
      return <BookOpen className="size-3.5 text-[var(--color-brand-sky)]" />;
    case 'DATE':
      return <Calendar className="size-3.5 text-[var(--color-brand-sky)]" />;
    default:
      return <Scale className="size-3.5 text-[var(--color-brand-sky)]" />;
  }
}

export function EntitiesPage() {
  const { documentId, setDocumentId } = useInitialDocument();
  const navigate = useNavigate();
  const [entityFilter, setEntityFilter] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  useEffect(() => {
    setEntityFilter('');
    setSelectedCategory('ALL');
  }, [documentId]);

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
      void entitiesQuery.refetch();
      if (result.entities.length > 0) {
        notify.success(`${quantity(result.entities.length, 'entity', 'entities')} extracted`);
      } else {
        notify.info('No entities found', {
          description: 'This judgment does not name parties, courts, statutes or dates the extractor recognises.',
        });
      }
    },
    onError: (err: Error) => notify.error(err),
  });

  const extractPrecedents = useMutation({
    mutationFn: () => api<PrecedentsResponse>('/analysis/precedents', { method: 'POST', json: { documentId } }),
    onSuccess: () => {
      void precedentsQuery.refetch();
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

  const filteredGroups = useMemo(() => {
    const q = entityFilter.trim().toLowerCase();
    return grouped
      .filter(([type]) => selectedCategory === 'ALL' || type === selectedCategory)
      .map(([type, rows]) => {
        if (!q) return [type, rows] as [string, EntityRow[]];
        const matched = rows.filter(
          (row) =>
            row.value.toLowerCase().includes(q) ||
            (row.normalizedValue && row.normalizedValue.toLowerCase().includes(q)),
        );
        return [type, matched] as [string, EntityRow[]];
      })
      .filter(([, rows]) => rows.length > 0);
  }, [grouped, selectedCategory, entityFilter]);

  const totalEntities = entitiesQuery.data?.entities.length ?? 0;
  const totalPrecedents = precedentsQuery.data?.relationships.length ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Legal entities & precedents"
        description="Key parties, judges, courts, statutory provisions, and cited precedents extracted from judgment text."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Legal Entities' }]}
      />

      <JudgmentSelectBar
        documentId={documentId}
        onChange={setDocumentId}
        fallbackTitle={entitiesQuery.data?.documentTitle ?? precedentsQuery.data?.documentTitle}
        hint="Choose one processed judgment to inspect its extracted parties, courts, provisions, and cited precedents."
        actions={
          documentId && entitiesQuery.data ? (
            <Badge variant="outline">
              {quantity(totalEntities, 'entity', 'entities')} · {grouped.length}{' '}
              {grouped.length === 1 ? 'category' : 'categories'}
            </Badge>
          ) : undefined
        }
      />

      {!documentId ? (
        <EmptyState
          title="Select a judgment"
          description="Use the dropdown above to choose a single processed judgment and inspect its parties, judges, statutes, dates, and case references."
          icon={<Users className="size-5" />}
        />
      ) : entitiesQuery.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {['en-1', 'en-2', 'en-3', 'en-4'].map((key) => (
            <Skeleton key={key} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <Tabs defaultValue="entities" className="space-y-4">
          <TabsList>
            <TabsTrigger value="entities" className="flex items-center gap-1.5">
              Entities
              <span className="text-[11px] tabular-nums text-muted-foreground">({totalEntities})</span>
            </TabsTrigger>
            <TabsTrigger value="precedents" className="flex items-center gap-1.5">
              Case references
              <span className="text-[11px] tabular-nums text-muted-foreground">({totalPrecedents})</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="entities" className="space-y-4">
            <Card>
              <CardContent className="space-y-3 p-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <SearchField
                    pill
                    value={entityFilter}
                    onChange={setEntityFilter}
                    placeholder="Filter entities by name, act, or section..."
                    containerClassName="min-w-0 flex-1 sm:max-w-sm"
                    className="h-9 text-[12.5px]"
                    aria-label="Filter extracted entities"
                  />
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[12px] text-muted-foreground">
                      {totalEntities
                        ? `${quantity(totalEntities, 'entity', 'entities')} across ${grouped.length} ${grouped.length === 1 ? 'category' : 'categories'}`
                        : entitiesQuery.data?.generated
                          ? 'No matching legal entities found'
                          : 'Preparing entities'}
                    </span>
                    <Button
                      size="pill-sm"
                      variant="outline"
                      onClick={() => extractEntities.mutate()}
                      loading={extractEntities.isPending}
                    >
                      <RefreshCw /> Refresh entities
                    </Button>
                  </div>
                </div>

                {grouped.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('ALL')}
                      className={cn(
                        'rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors',
                        selectedCategory === 'ALL'
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border/80 bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      All ({totalEntities})
                    </button>
                    {grouped.map(([type, rows]) => (
                      <button
                        key={`pill-${type}`}
                        type="button"
                        onClick={() => setSelectedCategory(type)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-[11.5px] font-medium transition-colors',
                          selectedCategory === type
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border/80 bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {entityCategoryLabel(type)} ({rows.length})
                      </button>
                    ))}
                  </div>
                ) : null}
              </CardContent>
            </Card>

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
            ) : filteredGroups.length === 0 ? (
              <EmptyState
                title="No matching entities"
                description="Clear the filter or switch categories to see all extracted entities."
                icon={<Search className="size-5" />}
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredGroups.map(([type, rows]) => (
                  <Card key={type} className="overflow-hidden">
                    <CardHeader className="flex-row items-center justify-between gap-2 bg-muted/35 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="flex size-8 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60">
                          {entityCategoryIcon(type)}
                        </span>
                        <CardTitle>{entityCategoryLabel(type)}</CardTitle>
                      </div>
                      <Badge variant="outline">{rows.length}</Badge>
                    </CardHeader>
                    <CardContent className="p-0">
                      <ul className="divide-y divide-border/70">
                        {rows.map((entity, index) => (
                          <li
                            key={entity.id ?? `${type}-${entity.value}-${entity.pageNumber ?? index}`}
                            className="flex items-start justify-between gap-3 px-5 py-3"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-[13px] font-medium leading-snug text-foreground">
                                {entity.value}
                              </p>
                              {entity.normalizedValue && entity.normalizedValue.trim() !== entity.value.trim() ? (
                                <p className="mt-0.5 text-[11.5px] text-muted-foreground">{entity.normalizedValue}</p>
                              ) : null}
                            </div>
                            {entity.pageNumber ? (
                              <Button
                                variant="outline"
                                size="pill-sm"
                                className="h-7 shrink-0 gap-1 px-2.5 text-[11.5px] text-muted-foreground hover:text-foreground"
                                aria-label={`Open page ${entity.pageNumber}`}
                                onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${entity.pageNumber}`)}
                              >
                                <span>Page {entity.pageNumber}</span>
                                <ExternalLink className="size-3" />
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="precedents" className="space-y-4">
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4">
                <p className="text-[12.5px] text-muted-foreground">
                  {quantity(totalPrecedents, 'case reference')} extracted from this judgment
                </p>
                <Button
                  size="pill-sm"
                  variant="outline"
                  onClick={() => extractPrecedents.mutate()}
                  loading={extractPrecedents.isPending}
                >
                  <Scale /> Extract case references
                </Button>
              </CardContent>
            </Card>

            {precedentsQuery.isError ? (
              <Alert variant="warning" title="Precedent analysis unavailable">
                {errorText(precedentsQuery.error, 'Case references could not be loaded from the stored passages.')}
              </Alert>
            ) : totalPrecedents === 0 ? (
              <EmptyState
                title="No case references found"
                description="Extraction lists cases mentioned in the judgment text and links them to judgments already in your library."
                icon={<Landmark className="size-5" />}
              />
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2">
                  {precedentsQuery.data?.relationships.map((item) => (
                    <Card key={item.id} className="flex flex-col justify-between gap-3 p-5">
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 break-words text-[13.5px] font-semibold leading-snug text-foreground">
                            {item.citedCaseName}
                          </p>
                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            <Badge variant="outline">{titleCase(item.relationshipType)}</Badge>
                            <Badge variant={item.linkedDocumentId ? 'success' : 'outline'} dot={Boolean(item.linkedDocumentId)}>
                              {item.linkedDocumentId ? 'In library' : 'External citation'}
                            </Badge>
                          </div>
                        </div>
                        {item.linkedDocumentTitle ? (
                          <p className="text-[12px] font-medium text-[var(--color-link)]">Matched judgment: {item.linkedDocumentTitle}</p>
                        ) : null}
                        {item.evidenceExcerpt ? (
                          <p className="line-clamp-4 rounded-r-xl border-l-2 border-[var(--color-brand-sky)]/50 bg-muted/35 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
                            {item.evidenceExcerpt}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                        {item.pageNumber ? (
                          <Button
                            variant="outline"
                            size="pill-sm"
                            className="h-7 gap-1 px-2.5 text-[11.5px]"
                            onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${item.pageNumber}`)}
                          >
                            Page {item.pageNumber} <ExternalLink className="size-3" />
                          </Button>
                        ) : (
                          <span className="text-[11.5px] text-muted-foreground">Page n/a</span>
                        )}
                        {item.linkedDocumentId ? (
                          <Button variant="outline" size="pill-sm" className="h-7 px-2.5 text-[11.5px]" asChild>
                            <Link to={`/judgments/${item.linkedDocumentId}`}>Open judgment</Link>
                          </Button>
                        ) : null}
                      </div>
                    </Card>
                  ))}
                </div>
                {precedentsQuery.data?.disclaimer ? (
                  <p className="text-[11px] text-muted-foreground">{precedentsQuery.data.disclaimer}</p>
                ) : null}
              </>
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
