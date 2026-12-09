import { useCallback } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, Card, CardContent } from '@/components/ui/card';
import { DocumentSelect } from '@/components/DocumentPicker';

const ANALYSIS_TOOLS = [
  { label: 'Summary', path: '/analysis/summary' },
  { label: 'Compare', path: '/analysis/compare' },
  { label: 'Entities', path: '/analysis/entities' },
  { label: 'Timeline', path: '/analysis/timeline' },
];

export function AnalysisSubNav({ documentId }: { documentId?: string | null }) {
  const location = useLocation();
  return (
    <nav className="mb-4 flex flex-wrap items-center gap-1.5" aria-label="Analysis tools">
      {ANALYSIS_TOOLS.map((tool) => {
        const active = location.pathname === tool.path;
        const to = documentId ? `${tool.path}?documentId=${encodeURIComponent(documentId)}` : tool.path;
        return (
          <Link
            key={tool.path}
            to={to}
            className={cn(
              'rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              active
                ? 'border-border bg-muted text-foreground'
                : 'border-border/70 bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground',
            )}
          >
            {tool.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function useInitialDocument() {
  const [params, setParams] = useSearchParams();
  const documentId = params.get('documentId');
  const setDocumentId = useCallback(
    (nextId: string | null) => {
      const next = new URLSearchParams(params);
      if (nextId) next.set('documentId', nextId);
      else next.delete('documentId');
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  return { documentId, setDocumentId };
}

export function JudgmentSelectBar({
  documentId,
  onChange,
  fallbackTitle,
  hint,
  actions,
}: {
  documentId: string | null;
  onChange: (id: string | null) => void;
  fallbackTitle?: string;
  hint: string;
  actions?: React.ReactNode;
}) {
  return (
    <>
      <AnalysisSubNav documentId={documentId} />
      <Card className="mb-5">
      <CardContent className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
              Selected judgment
            </p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>
          </div>
          {documentId ? (
            <Button variant="ghost" size="pill-sm" className="h-7 px-2.5 text-[12px]" asChild>
              <Link to={`/judgments/${documentId}?tab=document`}>
                Open PDF <ExternalLink className="size-3" />
              </Link>
            </Button>
          ) : null}
        </div>
        <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
          <DocumentSelect
            value={documentId}
            onChange={onChange}
            fallbackTitle={fallbackTitle}
            placeholder="Select a processed judgment..."
            className="min-w-0 flex-1"
          />
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      </CardContent>
    </Card>
    </>
  );
}
