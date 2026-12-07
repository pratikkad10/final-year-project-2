import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, FolderKanban, Scale, Trash2 } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/utils';
import type { ProjectSummary, SavedCitation } from '@/types/api';
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { SearchField } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';
import { openCitation } from '@/components/CitationList';

export function CitationsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [projectFilter, setProjectFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api<{ items: ProjectSummary[] }>('/research/projects'),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['citations', projectFilter],
    queryFn: () =>
      api<{ items: SavedCitation[] }>(
        `/research/citations${projectFilter !== 'all' ? `?projectId=${projectFilter}` : ''}`,
      ),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/research/citations/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Citation removed');
      void queryClient.invalidateQueries({ queryKey: ['citations'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const filteredCitations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter((citation) => {
      if (!q) return true;
      return (
        citation.documentTitle.toLowerCase().includes(q) ||
        (citation.court ?? '').toLowerCase().includes(q) ||
        (citation.caseNumber ?? '').toLowerCase().includes(q) ||
        citation.excerpt.toLowerCase().includes(q) ||
        (citation.note ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, SavedCitation[]>();
    for (const citation of filteredCitations) {
      const key = citation.projectName ?? 'Unfiled';
      const list = map.get(key) ?? [];
      list.push(citation);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [filteredCitations]);

  const copyCitation = async (citation: SavedCitation) => {
    const parts = [
      citation.documentTitle,
      citation.court ? `(${citation.court})` : null,
      citation.pageNumber ? `Page ${citation.pageNumber}` : null,
      citation.paragraphNumber ? `Paragraph ${citation.paragraphNumber}` : null,
    ].filter(Boolean);
    const formatted = `${parts.join(', ')}\n"${citation.excerpt}"`;
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedId(citation.id);
      notify.success('Citation copied to clipboard');
      window.setTimeout(() => setCopiedId((prev) => (prev === citation.id ? null : prev)), 2000);
    } catch {
      notify.error('Could not copy citation automatically');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Saved citations"
        description="Passages saved from search results and answers, each linked directly to its verified source page."
        breadcrumbs={[{ label: 'Research Workspace' }, { label: 'Saved Citations' }]}
        meta={
          data?.items ? (
            <Badge variant="outline" className="tabular-nums">
              {quantity(filteredCitations.length, 'citation')}
            </Badge>
          ) : null
        }
      />

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search citations by judgment, court, quote, or note..."
          containerClassName="flex-1"
          aria-label="Search saved citations"
        />
        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger className="w-full sm:w-[230px]" aria-label="Filter citations by project">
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
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {['sc-1', 'sc-2', 'sc-3', 'sc-4'].map((key) => (
            <Skeleton key={key} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <EmptyState
          title="No saved citations"
          description="Save a passage from search results or an assistant answer to keep it in your research workspace."
          icon={<Scale className="size-5" />}
          action={
            <Button size="sm" asChild>
              <Link to="/search">Search judgments</Link>
            </Button>
          }
        />
      ) : filteredCitations.length === 0 ? (
        <EmptyState
          title="No matching citations"
          description={`No saved citation matched "${search.trim()}".`}
          action={
            <Button variant="outline" size="sm" onClick={() => setSearch('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {grouped.map(([group, citations]) => (
            <section key={group} className="space-y-2.5">
              <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                <FolderKanban className="size-3.5" />
                <span>
                  {group} ({citations.length})
                </span>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                {citations.map((citation) => (
                  <Card key={citation.id} className="flex flex-col justify-between p-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() => openCitation(navigate, { ...citation, verified: true })}
                        >
                          <p className="truncate text-[13.5px] font-semibold text-foreground hover:text-primary">
                            {citation.documentTitle}
                          </p>
                          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                            {citation.court ? `${citation.court} · ` : ''}Page {citation.pageNumber ?? 'n/a'}
                            {citation.paragraphNumber ? ` · Paragraph ${citation.paragraphNumber}` : ''}
                          </p>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Copy citation"
                            onClick={() => void copyCitation(citation)}
                          >
                            {copiedId === citation.id ? <Check className="text-emerald-600" /> : <Copy />}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Open citation"
                            onClick={() => openCitation(navigate, { ...citation, verified: true })}
                          >
                            <ExternalLink />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Delete citation"
                            onClick={() => remove.mutate(citation.id)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </div>
                      <p className="mt-2.5 line-clamp-4 border-l-2 border-primary/35 pl-3 text-[12px] leading-relaxed text-muted-foreground">
                        {citation.excerpt}
                      </p>
                      {citation.note ? (
                        <p className="mt-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-[11.5px] italic text-muted-foreground">
                          Note: {citation.note}
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-border/70 pt-2.5">
                      <Badge variant="success" dot>
                        Verified passage
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">Saved {relativeTime(citation.createdAt)}</span>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
