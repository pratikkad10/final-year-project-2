import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Button, Card, CardContent } from '@/components/ui/card';
import { DocumentSelect } from '@/components/DocumentPicker';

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
    <Card className="mb-5">
      <CardContent className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
              Selected judgment
            </p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>
          </div>
          {documentId ? (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[12px]" asChild>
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
  );
}
