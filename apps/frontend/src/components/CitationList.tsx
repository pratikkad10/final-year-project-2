import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookmarkPlus, ExternalLink, ShieldCheck } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { truncate } from '@/lib/utils';
import type { CitationItem, ProjectSummary } from '@/types/api';
import { Badge } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';

export function openCitation(navigate: ReturnType<typeof useNavigate>, citation: CitationItem) {
  const params = new URLSearchParams();
  if (citation.pageNumber) params.set('page', String(citation.pageNumber));
  if (citation.excerpt) params.set('highlight', citation.excerpt.slice(0, 280));
  params.set('tab', 'document');
  navigate(`/judgments/${citation.documentId}?${params.toString()}`);
}

export function CitationList({ citations }: { citations: CitationItem[] }) {
  const navigate = useNavigate();
  const [saveTarget, setSaveTarget] = useState<CitationItem | null>(null);

  if (citations.length === 0) return null;

  return (
    <div className="mt-4 border-t border-border/80 pt-3.5">
      <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
        <ShieldCheck className="size-3.5 text-emerald-600" />
        Verified sources ({citations.length})
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {citations.map((citation, index) => {
          const rank = citation.rank ?? index + 1;
          return (
            <div
              key={`${citation.chunkId ?? citation.documentId}-${rank}`}
              className="rounded-xl border border-border bg-card p-3 transition-colors hover:border-primary/35"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openCitation(navigate, citation)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground hover:text-primary">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-accent text-[10.5px] font-semibold text-accent-foreground">
                      {rank}
                    </span>
                    <span className="truncate">{citation.documentTitle ?? 'Judgment'}</span>
                  </p>
                  <p className="mt-1 text-[11.5px] text-muted-foreground">
                    {citation.court ? `${citation.court} · ` : ''}
                    {citation.pageNumber ? `Page ${citation.pageNumber}` : 'Page not available'}
                    {citation.paragraphNumber ? ` · Paragraph ${citation.paragraphNumber}` : ''}
                  </p>
                </button>
                <div className="flex shrink-0 gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Save citation"
                    onClick={() => setSaveTarget(citation)}
                  >
                    <BookmarkPlus />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Open source page"
                    onClick={() => openCitation(navigate, citation)}
                  >
                    <ExternalLink />
                  </Button>
                </div>
              </div>
              <p className="mt-2 line-clamp-3 border-l-2 border-primary/35 pl-2.5 text-[12px] leading-relaxed text-muted-foreground">
                {truncate(citation.excerpt, 240)}
              </p>
              {citation.verified ? (
                <Badge variant="success" dot className="mt-2">
                  Verified passage
                </Badge>
              ) : null}
            </div>
          );
        })}
      </div>
      {saveTarget ? <SaveCitationDialog citation={saveTarget} onClose={() => setSaveTarget(null)} /> : null}
    </div>
  );
}

export function SaveCitationDialog({ citation, onClose }: { citation: CitationItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState<string>('none');
  const [note, setNote] = useState('');

  const { data: projects } = useQuery({
    queryKey: ['projects'],
    queryFn: () => api<{ items: ProjectSummary[] }>('/research/projects'),
  });

  const mutation = useMutation({
    mutationFn: () =>
      api('/research/citations', {
        method: 'POST',
        json: {
          chunkId: citation.chunkId,
          note: note.trim() || undefined,
          projectId: projectId !== 'none' ? projectId : undefined,
        },
      }),
    onSuccess: () => {
      notify.success('Citation saved to your research workspace');
      void queryClient.invalidateQueries({ queryKey: ['citations'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      onClose();
    },
    onError: (error: Error) => notify.error(error),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader
          title="Save verified citation"
          description="Saves this exact quote and page reference directly from your judgment."
        />
        <div className="rounded-md border border-border bg-muted/40 p-3">
          <p className="text-[12px] font-medium">{citation.documentTitle ?? 'Judgment'}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Page {citation.pageNumber ?? 'n/a'}
            {citation.paragraphNumber ? `, Paragraph ${citation.paragraphNumber}` : ''}
          </p>
          <p className="mt-1 line-clamp-3 text-[11.5px] text-muted-foreground">{truncate(citation.excerpt, 240)}</p>
        </div>
        <div className="mt-4 space-y-3">
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Research project</p>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger>
                <SelectValue placeholder="No project" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No project</SelectItem>
                {(projects?.items ?? []).map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="citation-note" className="text-[13px] font-medium">
              Note (optional)
            </label>
            <Textarea
              id="citation-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Note why this passage supports your argument"
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending} disabled={!citation.chunkId}>
            Save citation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
