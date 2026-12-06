import { useEffect, useRef, useState } from 'react';
import { Columns3, GitCompareArrows, Square, X } from 'lucide-react';
import type { DocumentSummary } from '@/types/api';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { DocumentPicker } from '@/components/DocumentPicker';
import { ComparisonUploadPanel } from '@/components/analysis/ComparisonUploadPanel';

interface CompareControlsPanelProps {
  selected: string[];
  onChange: (ids: string[]) => void;
  readyDocuments: DocumentSummary[];
  comparisonDocuments: DocumentSummary[];
  libraryDocuments: DocumentSummary[];
  comparisonLoading: boolean;
  focus: string;
  onFocusChange: (value: string) => void;
  streaming: boolean;
  manualLoading: boolean;
  onRunManual: () => void;
  onRunAi: () => void;
  onStopAi: () => void;
  onUploadedComparisonDocs: (documentIds: string[]) => void;
  onRetryDoc: (id: string) => void;
  onCancelDoc: (id: string) => void;
  onDeleteDoc: (doc: DocumentSummary) => void;
  retryingId?: string | null;
  cancellingId?: string | null;
  deletingId?: string | null;
}

export function CompareControlsPanel({
  selected,
  onChange,
  readyDocuments,
  comparisonDocuments,
  libraryDocuments,
  comparisonLoading,
  focus,
  onFocusChange,
  streaming,
  manualLoading,
  onRunManual,
  onRunAi,
  onStopAi,
  onUploadedComparisonDocs,
  onRetryDoc,
  onCancelDoc,
  onDeleteDoc,
  retryingId,
  cancellingId,
  deletingId,
}: CompareControlsPanelProps) {
  const [sourceTab, setSourceTab] = useState<'comparison' | 'library'>('comparison');
  const didInitTabRef = useRef(false);
  const titleById = new Map(readyDocuments.map((doc) => [doc.id, doc.title]));
  const busy = streaming || manualLoading;
  const canManual = selected.length >= 2 && !busy;
  const canAi = selected.length >= 2 && selected.length <= 4 && !busy;

  useEffect(() => {
    if (didInitTabRef.current || selected.length === 0) return;
    const comparisonIds = new Set(comparisonDocuments.map((doc) => doc.id));
    const libraryIds = new Set(libraryDocuments.map((doc) => doc.id));
    const hasSelectedComparison = selected.some((id) => comparisonIds.has(id));
    const hasSelectedLibrary = selected.some((id) => libraryIds.has(id));
    if (hasSelectedComparison || hasSelectedLibrary) {
      didInitTabRef.current = true;
      if (!hasSelectedComparison && hasSelectedLibrary) {
        setSourceTab('library');
      }
    }
  }, [selected, comparisonDocuments, libraryDocuments]);

  const activePoolReady =
    sourceTab === 'comparison'
      ? comparisonDocuments.filter(
          (doc) => doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt)),
        )
      : libraryDocuments;
  const maxReadyIds = activePoolReady.slice(0, 10).map((doc) => doc.id);

  return (
    <Card>
      <CardHeader className="space-y-2 pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Judgments to compare</CardTitle>
          <Badge variant={selected.length >= 2 ? 'primary' : 'outline'}>
            {selected.length}/10 selected
          </Badge>
        </div>
        <p className="text-[11.5px] text-muted-foreground">
          Upload judgments here to compare independently, or include cases from your Judgment Library.
        </p>

        <div className="grid gap-2 pt-1">
          <Button
            type="button"
            onClick={onRunManual}
            loading={manualLoading}
            disabled={!canManual}
            aria-label="Compare side by side"
          >
            <Columns3 /> Compare side by side {selected.length >= 2 ? `(${selected.length})` : ''}
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={onRunAi}
              loading={streaming}
              disabled={!canAi}
              aria-label="Detailed comparison"
            >
              <GitCompareArrows /> Detailed comparison
            </Button>
            {streaming ? (
              <Button type="button" variant="outline" onClick={onStopAi} aria-label="Stop comparison">
                <Square /> Stop
              </Button>
            ) : null}
          </div>
          {selected.length > 4 ? (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              Detailed comparison covers up to 4 judgments; side-by-side view compares all {selected.length}.
            </p>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-3 border-t border-border/70 pt-3">
        <div className="space-y-1">
          <label htmlFor="compare-focus" className="text-[11.5px] font-medium text-muted-foreground">
            Focus (optional)
          </label>
          <Input
            id="compare-focus"
            value={focus}
            onChange={(event) => onFocusChange(event.target.value)}
            placeholder="e.g. standard for anticipatory bail"
            className="h-8 text-[12px]"
          />
        </div>

        {selected.length > 0 ? (
          <div className="flex flex-wrap gap-1.5" aria-label="Selected judgments">
            {selected.map((id) => (
              <span
                key={`chip-${id}`}
                className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-muted/50 px-2 py-0.5 text-[11px]"
              >
                <span className="max-w-[190px] truncate">{titleById.get(id) ?? 'Selected judgment'}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onChange(selected.filter((item) => item !== id))}
                  aria-label={`Remove ${titleById.get(id) ?? id}`}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <Tabs value={sourceTab} onValueChange={(value) => setSourceTab(value as 'comparison' | 'library')}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="comparison">
              Comparison uploads ({comparisonDocuments.length})
            </TabsTrigger>
            <TabsTrigger value="library">
              From library ({libraryDocuments.length})
            </TabsTrigger>
          </TabsList>

          {activePoolReady.length >= 2 || selected.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {activePoolReady.length >= 2 ? (
                <button
                  type="button"
                  className="font-medium text-primary hover:underline disabled:opacity-50"
                  disabled={busy || maxReadyIds.every((id) => selected.includes(id))}
                  onClick={() => onChange(Array.from(new Set([...selected, ...maxReadyIds])).slice(0, 10))}
                >
                  Select all ({maxReadyIds.length})
                </button>
              ) : (
                <span />
              )}
              {selected.length > 0 ? (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                  disabled={busy}
                  onClick={() => onChange([])}
                >
                  Clear selection
                </button>
              ) : null}
            </div>
          ) : null}

          <TabsContent value="comparison" className="mt-2">
            <ComparisonUploadPanel
              documents={comparisonDocuments}
              isLoading={comparisonLoading}
              selected={selected}
              onChange={onChange}
              max={10}
              disabled={busy}
              onUploaded={onUploadedComparisonDocs}
              onRetryDoc={onRetryDoc}
              onCancelDoc={onCancelDoc}
              onDeleteDoc={onDeleteDoc}
              retryingId={retryingId}
              cancellingId={cancellingId}
              deletingId={deletingId}
            />
          </TabsContent>

          <TabsContent value="library" className="mt-2">
            <DocumentPicker
              selected={selected}
              onChange={onChange}
              max={10}
              scope="LIBRARY"
              listMaxHeightClass="max-h-48"
            />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
