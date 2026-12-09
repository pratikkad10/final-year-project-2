import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  GitCompareArrows,
  MessageSquare,
  RefreshCw,
  Scale,
  Tag as TagIcon,
} from 'lucide-react';
import { quantity, notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { formatDate, relativeTime } from '@/lib/utils';
import type { ProjectMatterIntelligence } from '@/types/api';
import { Alert, Badge, Button, Card, CardHeader, CardTitle, EmptyState, Skeleton } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';

export function ProjectMatterTabs({
  projectId,
  documentIds,
  canEdit,
  intelligence,
  isLoading,
  onRefreshed,
}: {
  projectId: string;
  documentIds: string[];
  canEdit: boolean;
  intelligence: ProjectMatterIntelligence | undefined;
  isLoading: boolean;
  onRefreshed: (next: ProjectMatterIntelligence) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [precedentFilter, setPrecedentFilter] = useState<'ALL' | 'NEGATIVE' | 'INTERNAL'>('ALL');
  const [entityFilter, setEntityFilter] = useState<'ALL' | 'STATUTES' | 'BENCH' | 'PARTIES'>('ALL');

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      const next = await api<ProjectMatterIntelligence>(`/research/projects/${projectId}/intelligence/refresh`, {
        method: 'POST',
      });
      onRefreshed(next);
      notify.success('Project intelligence updated across attached judgments');
    } catch (err) {
      notify.error(err, 'Could not analyze project judgments');
    } finally {
      setRefreshing(false);
    }
  };

  const filteredPrecedents = useMemo(() => {
    const items = intelligence?.precedents ?? [];
    if (precedentFilter === 'NEGATIVE') {
      return items.filter((p) => p.relationshipType === 'DISTINGUISHES' || p.relationshipType === 'OVERRULES');
    }
    if (precedentFilter === 'INTERNAL') {
      return items.filter((p) => p.withinProject);
    }
    return items;
  }, [intelligence?.precedents, precedentFilter]);

  const filteredEntities = useMemo(() => {
    const items = intelligence?.entities ?? [];
    if (entityFilter === 'STATUTES') {
      return items.filter((e) => ['ACT', 'SECTION', 'LEGAL_PROVISION', 'STATUTE'].includes(e.type));
    }
    if (entityFilter === 'BENCH') {
      return items.filter((e) => ['JUDGE', 'COURT'].includes(e.type));
    }
    if (entityFilter === 'PARTIES') {
      return items.filter((e) => e.type === 'PARTY');
    }
    return items;
  }, [intelligence?.entities, entityFilter]);

  const docsQueryParam = documentIds.slice(0, 50).join(',');
  const compareDocsParam = documentIds.slice(0, 4).join(',');

  if (isLoading) {
    return <Skeleton className="h-44 w-full rounded-2xl" />;
  }

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Scale className="size-4 text-[var(--color-brand-sky)]" /> Unified Matter Intelligence
          </CardTitle>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            Consolidated precedents, chronology, statutes, comparisons, and project discussions across attached judgments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && documentIds.length > 0 ? (
            <>
              <Button size="pill-sm" variant="outline" asChild>
                <Link to={`/assistant/new?projectId=${projectId}&documentIds=${docsQueryParam}`}>
                  <MessageSquare /> Ask AI in project
                </Link>
              </Button>
              {documentIds.length >= 2 ? (
                <Button size="pill-sm" variant="outline" asChild>
                  <Link to={`/analysis/compare?projectId=${projectId}&documentIds=${compareDocsParam}`}>
                    <GitCompareArrows /> Compare cases
                  </Link>
                </Button>
              ) : null}
              <Button size="pill-sm" onClick={() => void handleRefreshAll()} loading={refreshing}>
                <RefreshCw /> Analyze judgments
              </Button>
            </>
          ) : null}
        </div>
      </CardHeader>

      <div className="p-5 pt-2">
        {intelligence && intelligence.unextractedDocumentIds.length > 0 && canEdit ? (
          <div className="mb-4">
            <Alert variant="info" title="Unanalyzed judgments in this project">
              {quantity(intelligence.unextractedDocumentIds.length, 'judgment')} have not been scanned for timeline dates,
              statutes, and precedent citations yet. Click “Analyze judgments” above to populate the unified ledger.
            </Alert>
          </div>
        ) : null}

        <Tabs defaultValue="precedents" className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="precedents">
              Precedents ({intelligence?.precedents.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="timeline">
              Timeline ({intelligence?.timeline.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="entities">
              Statutes & Entities ({intelligence?.entities.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="discussions">
              Chats & Comparisons ({(intelligence?.chatSessions.length ?? 0) + (intelligence?.comparisons.length ?? 0)})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="precedents" className="space-y-3">
            {(intelligence?.conflictsCount ?? 0) > 0 ? (
              <Alert variant="warning" title="Distinguishing or adverse treatment detected">
                {quantity(intelligence?.conflictsCount ?? 0, 'precedent reference')} mark cases as distinguished or overruled inside this matter.
              </Alert>
            ) : null}

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['ALL', 'All references'],
                  ['NEGATIVE', `Distinguished / Overruled (${intelligence?.conflictsCount ?? 0})`],
                  ['INTERNAL', `Cross-links in project (${intelligence?.internalLinkCount ?? 0})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPrecedentFilter(key)}
                  className={
                    precedentFilter === key
                      ? 'rounded-full bg-primary px-3 py-1 text-[11.5px] font-medium text-primary-foreground'
                      : 'rounded-full bg-muted px-3 py-1 text-[11.5px] text-muted-foreground hover:text-foreground'
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredPrecedents.length === 0 ? (
              <EmptyState
                title="No precedent links matching filter"
                description="Analyze attached judgments to extract how cases cite, rely on, distinguish, or overrule one another."
              />
            ) : (
              <div className="divide-y divide-border/75 rounded-2xl border border-border/80">
                {filteredPrecedents.slice(0, 50).map((rel) => {
                  const adverse = rel.relationshipType === 'DISTINGUISHES' || rel.relationshipType === 'OVERRULES';
                  return (
                    <div key={rel.id} className="space-y-1.5 p-3.5 text-[12.5px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium text-foreground">
                          {rel.sourceDocumentTitle} <span className="text-muted-foreground">→</span>{' '}
                          {rel.linkedDocumentTitle ?? rel.citedCaseName}
                        </p>
                        <div className="flex items-center gap-1.5">
                          {adverse ? (
                            <Badge variant="danger" dot>
                              <AlertTriangle className="size-3" /> {rel.relationshipType}
                            </Badge>
                          ) : (
                            <Badge variant="outline">{rel.relationshipType}</Badge>
                          )}
                          {rel.pageNumber ? (
                            <span className="text-[11px] text-muted-foreground">Page {rel.pageNumber}</span>
                          ) : null}
                        </div>
                      </div>
                      {rel.evidenceExcerpt ? (
                        <p className="line-clamp-2 border-l-2 border-border pl-2.5 text-[11.5px] text-muted-foreground">
                          {rel.evidenceExcerpt}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="timeline" className="space-y-3">
            {(intelligence?.timeline.length ?? 0) === 0 ? (
              <EmptyState
                title="No chronological events yet"
                description="Click Analyze judgments above to merge key dates across all cases into one master timeline."
                icon={<Calendar className="size-5" />}
              />
            ) : (
              <ol className="space-y-2.5">
                {intelligence?.timeline.map((ev) => (
                  <li key={ev.id} className="rounded-2xl border border-border/80 bg-muted/30 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <span className="font-semibold text-foreground">
                        {ev.dateText || (ev.eventDate ? formatDate(ev.eventDate) : 'Date unrecorded')}
                      </span>
                      <span className="text-muted-foreground">
                        {ev.documentTitle} {ev.pageNumber ? `· Page ${ev.pageNumber}` : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-foreground/90">{ev.description}</p>
                  </li>
                ))}
              </ol>
            )}
          </TabsContent>

          <TabsContent value="entities" className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['ALL', 'All'],
                  ['STATUTES', 'Acts & Sections'],
                  ['BENCH', 'Judges & Courts'],
                  ['PARTIES', 'Parties'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setEntityFilter(key)}
                  className={
                    entityFilter === key
                      ? 'rounded-full bg-primary px-3 py-1 text-[11.5px] font-medium text-primary-foreground'
                      : 'rounded-full bg-muted px-3 py-1 text-[11.5px] text-muted-foreground hover:text-foreground'
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {filteredEntities.length === 0 ? (
              <EmptyState
                title="No consolidated entities yet"
                description="Run judgment analysis to index statutory provisions, judges, and parties across your matter."
                icon={<TagIcon className="size-5" />}
              />
            ) : (
              <div className="grid gap-2.5 md:grid-cols-2">
                {filteredEntities.slice(0, 60).map((ent) => (
                  <div key={ent.key} className="rounded-2xl border border-border/80 bg-muted/30 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 break-words text-[12.5px] font-semibold text-foreground">{ent.value}</p>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {ent.type.replace(/_/g, ' ')}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {quantity(ent.documents.length, 'judgment')} · {quantity(ent.count, 'mention')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="discussions" className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[12.5px] font-semibold text-foreground">Project AI Discussions</p>
                {canEdit && documentIds.length > 0 ? (
                  <Link
                    to={`/assistant/new?projectId=${projectId}&documentIds=${docsQueryParam}`}
                    className="text-[11.5px] font-medium text-[var(--color-link)] hover:underline"
                  >
                    + New chat
                  </Link>
                ) : null}
              </div>
              {(intelligence?.chatSessions.length ?? 0) === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-3 text-[12px] text-muted-foreground">
                  No assistant conversations linked to this project yet.
                </p>
              ) : (
                <ul className="space-y-2">
                  {intelligence?.chatSessions.map((chat) => (
                    <li key={chat.id}>
                      <Link
                        to={`/assistant/${chat.id}`}
                        className="block rounded-xl border border-border/75 bg-muted/35 p-3 transition-colors hover:border-border hover:bg-muted/65"
                      >
                        <p className="truncate text-[12.5px] font-semibold text-foreground">{chat.title}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {quantity(chat.messageCount, 'message')} · Updated {relativeTime(chat.updatedAt)}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[12.5px] font-semibold text-foreground">Linked Comparisons</p>
                {canEdit && documentIds.length >= 2 ? (
                  <Link
                    to={`/analysis/compare?projectId=${projectId}&documentIds=${compareDocsParam}`}
                    className="text-[11.5px] font-medium text-[var(--color-link)] hover:underline"
                  >
                    + New comparison
                  </Link>
                ) : null}
              </div>
              {(intelligence?.comparisons.length ?? 0) === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-3 text-[12px] text-muted-foreground">
                  No side-by-side comparisons linked to this project yet.
                </p>
              ) : (
                <ul className="space-y-2">
                  {intelligence?.comparisons.map((comp) => (
                    <li key={comp.id}>
                      <Link
                        to={`/analysis/compare?comparisonId=${comp.id}&projectId=${projectId}`}
                        className="block rounded-xl border border-border/75 bg-muted/35 p-3 transition-colors hover:border-border hover:bg-muted/65"
                      >
                        <p className="truncate text-[12.5px] font-semibold text-foreground">{comp.title}</p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          <BookOpen className="mr-1 inline size-3" />
                          {comp.similarityCount} similarities · {comp.differenceCount} differences · {comp.conflictCount} conflicts
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </Card>
  );
}
