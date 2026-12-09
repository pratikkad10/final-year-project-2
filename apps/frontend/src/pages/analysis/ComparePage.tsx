import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Columns3, GitCompareArrows, History, Plus, RefreshCw } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime } from '@/lib/utils';
import type {
  ComparisonHistoryItem,
  ComparisonPayload,
  ComparisonResponse,
  DocumentSummary,
  ManualComparisonResponse,
  Paginated,
  SummaryResponse,
} from '@/types/api';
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
  Spinner,
} from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/overlays';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';
import { CompareControlsPanel } from '@/components/analysis/CompareControlsPanel';
import { ComparisonHistorySection } from '@/components/analysis/ComparisonHistorySection';
import { AnalysisSubNav } from '@/components/analysis/JudgmentSelectBar';
import { ManualComparisonMatrix } from '@/components/analysis/ManualComparisonMatrix';

function parseDocumentIdsParam(raw: string | null, fallbackDocId: string | null): string[] {
  if (raw) {
    const parsed = Array.from(
      new Set(
        raw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ).slice(0, 10);
    if (parsed.length > 0) return parsed;
  }
  return fallbackDocId ? [fallbackDocId] : [];
}

const COMPARE_ROWS: Array<[string, keyof ComparisonPayload['cases'][number]]> = [
  ['Facts', 'facts'],
  ['Issues', 'legalIssues'],
  ['Arguments', 'arguments'],
  ['Reasoning', 'reasoning'],
  ['Provisions', 'provisions'],
  ['Decision', 'decision'],
];

export function ComparePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const initialDocId = params.get('documentId');
  const documentIdsParam = params.get('documentIds');
  const comparisonIdParam = params.get('comparisonId');
  const projectIdParam = params.get('projectId');
  const modeParam = params.get('mode');

  const [selected, setSelected] = useState<string[]>(() => parseDocumentIdsParam(documentIdsParam, initialDocId));
  const [focus, setFocus] = useState('');
  const [compareData, setCompareData] = useState<ComparisonResponse | null>(null);
  const [manualData, setManualData] = useState<ManualComparisonResponse | null>(null);
  const [manualLoading, setManualLoading] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [generatingSummaryIds, setGeneratingSummaryIds] = useState<string[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [stageMessage, setStageMessage] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState<ComparisonHistoryItem | null>(null);
  const [deleteComparisonDocTarget, setDeleteComparisonDocTarget] = useState<DocumentSummary | null>(null);
  const [pendingUploadIds, setPendingUploadIds] = useState<string[]>([]);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const resultSectionRef = useRef<HTMLDivElement | null>(null);
  const historySectionRef = useRef<HTMLElement | null>(null);
  const previousCompareRef = useRef<ComparisonResponse | null>(null);
  const autoLaunchRef = useRef<string | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const comparisonDocsQuery = useQuery({
    queryKey: ['documents', 'comparison'],
    queryFn: () =>
      api<Paginated<DocumentSummary>>('/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=COMPARISON'),
    refetchInterval: (query) => {
      const items = (query.state.data as Paginated<DocumentSummary> | undefined)?.items ?? [];
      return items.some((doc) => ['QUEUED', 'PROCESSING', 'PENDING', 'UPLOADED'].includes(doc.status))
        ? 3000
        : false;
    },
  });

  const readyDocsQuery = useQuery({
    queryKey: ['documents', 'picker', '', true, 'LIBRARY'],
    queryFn: () =>
      api<Paginated<DocumentSummary>>('/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=LIBRARY&status=PROCESSED'),
  });

  const comparisonDocs = useMemo(() => comparisonDocsQuery.data?.items ?? [], [comparisonDocsQuery.data]);
  const libraryDocs = useMemo(() => readyDocsQuery.data?.items ?? [], [readyDocsQuery.data]);
  const readyComparisonDocs = useMemo(
    () =>
      comparisonDocs.filter(
        (doc) => doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt)),
      ),
    [comparisonDocs],
  );
  const readyDocs = useMemo(() => {
    const byId = new Map<string, DocumentSummary>();
    for (const doc of readyComparisonDocs) byId.set(doc.id, doc);
    for (const doc of libraryDocs) {
      if (!byId.has(doc.id)) byId.set(doc.id, doc);
    }
    return Array.from(byId.values());
  }, [readyComparisonDocs, libraryDocs]);
  const quickCompareDocs = readyComparisonDocs.length >= 2 ? readyComparisonDocs : readyDocs;

  useEffect(() => {
    if (pendingUploadIds.length === 0 || comparisonDocs.length === 0) return;
    const readyIds = new Set(readyComparisonDocs.map((doc) => doc.id));
    const newlyReady = pendingUploadIds.filter((id) => readyIds.has(id));
    const terminalFailureIds = new Set(
      comparisonDocs
        .filter((doc) => doc.status === 'FAILED' || doc.status === 'OCR_REQUIRED')
        .map((doc) => doc.id),
    );
    if (newlyReady.length === 0 && !pendingUploadIds.some((id) => terminalFailureIds.has(id))) return;
    if (newlyReady.length > 0) {
      setSelected((prev) => Array.from(new Set([...prev, ...newlyReady])).slice(0, 10));
    }
    setPendingUploadIds((prev) => prev.filter((id) => !readyIds.has(id) && !terminalFailureIds.has(id)));
  }, [pendingUploadIds, comparisonDocs, readyComparisonDocs]);

  const handleUploadedComparisonDocs = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      setPendingUploadIds((prev) => Array.from(new Set([...prev, ...ids])));
      void queryClient.invalidateQueries({ queryKey: ['documents', 'comparison'] });
    },
    [queryClient],
  );

  const retryDocMutation = useMutation({
    mutationFn: (id: string) => api(`/documents/${id}/retry`, { method: 'POST' }),
    onSuccess: (_data, id) => {
      setPendingUploadIds((prev) => Array.from(new Set([...prev, id])));
      notify.success('Retrying preparation');
      void queryClient.invalidateQueries({ queryKey: ['documents', 'comparison'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const cancelDocMutation = useMutation({
    mutationFn: (id: string) => api(`/documents/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      notify.success('Preparation cancelled');
      void queryClient.invalidateQueries({ queryKey: ['documents', 'comparison'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const deleteDocMutation = useMutation({
    mutationFn: (id: string) => api(`/documents/${id}?permanent=true`, { method: 'DELETE' }),
    onSuccess: (_data, deletedId) => {
      setDeleteComparisonDocTarget(null);
      setSelected((prev) => prev.filter((item) => item !== deletedId));
      setPendingUploadIds((prev) => prev.filter((item) => item !== deletedId));
      notify.success('Comparison PDF removed');
      void queryClient.invalidateQueries({ queryKey: ['documents', 'comparison'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const historyListQuery = useQuery({
    queryKey: ['analysis', 'comparisons', 'list', historyPage, historySearch],
    queryFn: () => {
      const trimmed = historySearch.trim();
      const queryPart = trimmed ? `&query=${encodeURIComponent(trimmed)}` : '';
      return api<Paginated<ComparisonHistoryItem>>(`/analysis/comparisons?page=${historyPage}&limit=10${queryPart}`);
    },
  });

  const detailQuery = useQuery({
    queryKey: ['analysis', 'comparison', comparisonIdParam],
    queryFn: () => api<ComparisonResponse>(`/analysis/comparisons/${comparisonIdParam}`),
    enabled: Boolean(comparisonIdParam) && !streaming && !streamError && compareData?.id !== comparisonIdParam,
    retry: false,
  });

  useEffect(() => {
    if (!comparisonIdParam) {
      if (!streaming && compareData?.id) {
        setCompareData(null);
        setStreamError(null);
      }
      return;
    }
    if (detailQuery.data && !streaming) {
      setManualData(null);
      setManualError(null);
      setCompareData(detailQuery.data);
      setSelected(detailQuery.data.availableDocumentIds ?? detailQuery.data.documentIds ?? []);
      setFocus(detailQuery.data.focus ?? '');
      setStreamError(null);
    }
  }, [comparisonIdParam, detailQuery.data, streaming, compareData?.id]);

  const scrollToResult = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      window.setTimeout(() => {
        const el = resultSectionRef.current;
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    }
  };

  const runManualCompare = useCallback(
    async (overrideIds?: string[]) => {
      const targetIds = Array.from(new Set(overrideIds ?? selected)).slice(0, 10);
      if (targetIds.length < 2 || streaming || manualLoading) return;

      setManualLoading(true);
      setManualError(null);
      setStreamError(null);
      setSelected(targetIds);

      const next = new URLSearchParams(params);
      next.delete('comparisonId');
      next.delete('documentId');
      next.set('mode', 'manual');
      next.set('documentIds', targetIds.join(','));
      setParams(next, { replace: true });
      scrollToResult();

      try {
        const result = await api<ManualComparisonResponse>('/analysis/compare/manual', {
          method: 'POST',
          json: { documentIds: targetIds },
        });
        setCompareData(null);
        previousCompareRef.current = null;
        setManualData(result);
      } catch (err) {
        const message = errorText(err, 'Could not load manual side-by-side comparison.');
        setManualError(message);
        notify.error(message);
      } finally {
        setManualLoading(false);
      }
    },
    [selected, streaming, manualLoading, params, setParams],
  );

  const runCompare = useCallback(
    async (overrideIds?: string[], overrideFocus?: string | null, refresh = false) => {
      const targetIds = overrideIds ?? selected;
      const targetFocus = overrideFocus !== undefined ? overrideFocus ?? '' : focus;
      if (targetIds.length < 2 || targetIds.length > 4 || streaming) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      previousCompareRef.current = compareData;
      setStreaming(true);
      setStreamError(null);
      setManualError(null);
      setStageMessage(
        refresh
          ? `Refreshing comparison across ${targetIds.length} judgments...`
          : `Loading comparison for ${targetIds.length} judgments...`,
      );
      if (!refresh) {
        setCompareData(null);
        const next = new URLSearchParams(params);
        next.delete('comparisonId');
        next.delete('mode');
        next.delete('documentIds');
        setParams(next, { replace: true });
      }
      scrollToResult();

      await streamApi(
        '/analysis/compare/stream',
        {
          documentIds: targetIds,
          focus: targetFocus.trim() || undefined,
          refresh,
          ...(projectIdParam ? { projectId: projectIdParam } : {}),
        },
        {
          onStage: ({ message }) => {
            if (!controller.signal.aborted && message) setStageMessage(message);
          },
          onPartial: (payload) => {
            if (controller.signal.aborted || !payload.comparison) return;
            setManualData(null);
            setCompareData({
              comparison: payload.comparison as ComparisonPayload,
              citations: [],
              insufficientEvidence: false,
              generatedAt: new Date().toISOString(),
            });
          },
          onDone: (payload) => {
            if (controller.signal.aborted) return;
            const completed = payload as unknown as ComparisonResponse;
            setManualData(null);
            setCompareData(completed);
            previousCompareRef.current = completed;
            setStreaming(false);
            setStageMessage('');
            if (completed.id) {
              queryClient.setQueryData(['analysis', 'comparison', completed.id], completed);
              const next = new URLSearchParams(params);
              next.delete('documentId');
              next.delete('documentIds');
              next.delete('mode');
              next.set('comparisonId', completed.id);
              setParams(next, { replace: true });
            }
            if (refresh) notify.success('New comparison version saved to history');
            void queryClient.invalidateQueries({ queryKey: ['analysis', 'comparisons'] });
          },
          onError: (message) => {
            if (controller.signal.aborted) return;
            if (previousCompareRef.current) setCompareData(previousCompareRef.current);
            setStreamError(message);
            setStreaming(false);
            setStageMessage('');
            notify.error(message);
          },
        },
        controller.signal,
      );
      if (!controller.signal.aborted) setStreaming(false);
    },
    [selected, focus, streaming, compareData, params, setParams, queryClient, projectIdParam],
  );

  useEffect(() => {
    if (comparisonIdParam || streaming || manualLoading) return;
    const urlIds = parseDocumentIdsParam(documentIdsParam, null);
    if (urlIds.length < 2) return;

    if (modeParam === 'manual') {
      const key = `manual:${urlIds.join(',')}`;
      if (autoLaunchRef.current !== key && !manualData) {
        autoLaunchRef.current = key;
        void runManualCompare(urlIds);
      }
    } else if (modeParam === 'ai' && urlIds.length <= 4) {
      const key = `ai:${urlIds.join(',')}`;
      if (autoLaunchRef.current !== key && !compareData) {
        autoLaunchRef.current = key;
        void runCompare(urlIds, focus, false);
      }
    }
  }, [comparisonIdParam, modeParam, documentIdsParam, streaming, manualLoading, manualData, compareData, focus, runManualCompare, runCompare]);

  const openHistoryItem = (item: ComparisonHistoryItem) => {
    if (streaming || manualLoading) return;
    setStreamError(null);
    setManualError(null);
    setManualData(null);
    const next = new URLSearchParams(params);
    next.delete('documentId');
    next.delete('documentIds');
    next.delete('mode');
    next.set('comparisonId', item.id);
    setParams(next);
    scrollToResult();
  };

  const showAllHistory = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setStageMessage('');
    setStreamError(null);
    setManualError(null);
    setManualData(null);
    previousCompareRef.current = null;
    setCompareData(null);
    const next = new URLSearchParams(params);
    next.delete('comparisonId');
    next.delete('mode');
    next.delete('documentIds');
    setParams(next);
  };

  const scrollToHistory = () => {
    const el = historySectionRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      showAllHistory();
    }
  };

  const startNewComparison = () => {
    abortRef.current?.abort();
    autoLaunchRef.current = null;
    setStreaming(false);
    setStageMessage('');
    setStreamError(null);
    setManualError(null);
    setManualData(null);
    previousCompareRef.current = null;
    setCompareData(null);
    setSelected([]);
    setFocus('');
    setParams(new URLSearchParams());
  };

  const handleGenerateMissingSummaries = async (docIds: string[]) => {
    if (docIds.length === 0 || generatingSummaryIds.length > 0) return;
    setGeneratingSummaryIds(docIds);
    let generatedCount = 0;
    try {
      for (const docId of docIds) {
        await api<SummaryResponse>('/analysis/summary', {
          method: 'POST',
          json: { documentId: docId, refresh: false },
        });
        generatedCount += 1;
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-cache', docId] });
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-versions', docId] });
        void queryClient.invalidateQueries({ queryKey: ['document', docId] });
      }
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'summaries'] });
      if (generatedCount > 0) {
        notify.success(`Prepared ${generatedCount} missing ${generatedCount === 1 ? 'summary' : 'summaries'}`);
        await runManualCompare(manualData?.documentIds ?? selected);
      }
    } catch (err) {
      notify.error(errorText(err, 'Could not generate missing judgment summary'));
    } finally {
      setGeneratingSummaryIds([]);
    }
  };

  const saveSnapshotMutation = useMutation({
    mutationFn: (documentIds: string[]) =>
      api<ComparisonResponse>('/analysis/compare/manual/save', {
        method: 'POST',
        json: {
          documentIds,
          ...(projectIdParam ? { projectId: projectIdParam } : {}),
        },
      }),
    onSuccess: () => {
      notify.success('Manual comparison snapshot saved to history');
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'comparisons'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const deleteComparisonMutation = useMutation({
    mutationFn: (id: string) => api(`/analysis/comparisons/${id}`, { method: 'DELETE' }),
    onSuccess: (_data, deletedId) => {
      notify.success('Comparison deleted');
      setDeleteTarget(null);
      if (comparisonIdParam === deletedId || compareData?.id === deletedId) {
        setCompareData(null);
        const next = new URLSearchParams(params);
        next.delete('comparisonId');
        setParams(next, { replace: true });
      }
      queryClient.removeQueries({ queryKey: ['analysis', 'comparison', deletedId] });
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'comparisons'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const clearHistoryMutation = useMutation({
    mutationFn: () => api<{ deleted: number }>('/analysis/comparisons', { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Comparison history cleared');
      setClearConfirmOpen(false);
      setCompareData(null);
      setHistoryPage(1);
      if (comparisonIdParam) {
        const next = new URLSearchParams(params);
        next.delete('comparisonId');
        setParams(next, { replace: true });
      }
      queryClient.removeQueries({ queryKey: ['analysis', 'comparison'] });
      void queryClient.invalidateQueries({ queryKey: ['analysis', 'comparisons'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const stopCompare = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setStageMessage('');
    if (previousCompareRef.current) setCompareData(previousCompareRef.current);
  };

  const totalSavedCount = historyListQuery.data?.pagination.total ?? 0;
  const activeComparisonId = compareData?.id ?? comparisonIdParam;
  const missingSourceCount =
    compareData?.documentIds && compareData?.availableDocumentIds
      ? Math.max(0, compareData.documentIds.length - compareData.availableDocumentIds.length)
      : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Judgment comparison"
        description="Upload judgments here for independent comparison, or compare library cases side by side and inspect similarities, differences, and conflicts."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Judgment Comparison' }]}
        actions={
          compareData || manualData || comparisonIdParam || selected.length > 0 ? (
            <>
              {compareData || manualData || comparisonIdParam ? (
                <Button variant="outline" size="pill-sm" onClick={scrollToHistory} disabled={streaming}>
                  <History /> History{totalSavedCount > 0 ? ` (${totalSavedCount})` : ''}
                </Button>
              ) : null}
              <Button variant="outline" size="pill-sm" onClick={startNewComparison} disabled={streaming || manualLoading}>
                <Plus /> New comparison
              </Button>
            </>
          ) : undefined
        }
      />

      <AnalysisSubNav documentId={selected[0] ?? null} />

      <div className="grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <CompareControlsPanel
            selected={selected}
            onChange={setSelected}
            readyDocuments={readyDocs}
            comparisonDocuments={comparisonDocs}
            libraryDocuments={libraryDocs}
            comparisonLoading={comparisonDocsQuery.isLoading}
            focus={focus}
            onFocusChange={setFocus}
            streaming={streaming}
            manualLoading={manualLoading}
            onRunManual={() => void runManualCompare()}
            onRunAi={() => void runCompare(undefined, undefined, false)}
            onStopAi={stopCompare}
            onUploadedComparisonDocs={handleUploadedComparisonDocs}
            onRetryDoc={(id) => retryDocMutation.mutate(id)}
            onCancelDoc={(id) => cancelDocMutation.mutate(id)}
            onDeleteDoc={(doc) => setDeleteComparisonDocTarget(doc)}
            retryingId={retryDocMutation.isPending ? retryDocMutation.variables : null}
            cancellingId={cancelDocMutation.isPending ? cancelDocMutation.variables : null}
            deletingId={deleteDocMutation.isPending ? deleteDocMutation.variables : null}
          />
        </div>

        <div ref={resultSectionRef} className="min-w-0 space-y-4">
          {streaming ? (
            <Card className="border-border/80 bg-muted/50">
              <CardContent className="flex items-center gap-2.5 py-3 text-[13px] text-foreground">
                <Spinner className="size-4 text-[var(--color-brand-sky)]" /> {stageMessage || 'Preparing detailed comparison...'}
              </CardContent>
            </Card>
          ) : null}

          {manualError ? (
            <Alert variant="danger" title="Manual comparison failed">
              {manualError}{' '}
              <button type="button" className="font-medium underline" onClick={() => void runManualCompare()}>
                Retry
              </button>
            </Alert>
          ) : null}

          {streamError ? (
            <Alert variant="danger" title="Comparison failed">
              {streamError}{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => void runCompare(undefined, undefined, Boolean(compareData))}
              >
                Retry
              </button>
            </Alert>
          ) : null}

          {manualLoading && !manualData ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-64 w-full rounded-xl" />
            </div>
          ) : manualData ? (
            <ManualComparisonMatrix
              data={manualData}
              generatingDocIds={generatingSummaryIds}
              savingSnapshot={saveSnapshotMutation.isPending}
              aiBusy={streaming}
              onGenerateMissing={(docIds) => void handleGenerateMissingSummaries(docIds)}
              onSaveSnapshot={() => saveSnapshotMutation.mutate(manualData.documentIds)}
              onRunAi={() => void runCompare(manualData.documentIds, focus, false)}
              onOpenSavedAi={(compId) => {
                const next = new URLSearchParams(params);
                next.delete('mode');
                next.delete('documentIds');
                next.set('comparisonId', compId);
                setParams(next);
              }}
            />
          ) : comparisonIdParam && detailQuery.isLoading && !compareData ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-64 w-full rounded-xl" />
              <div className="grid gap-3 md:grid-cols-2">
                <Skeleton className="h-40 w-full rounded-xl" />
                <Skeleton className="h-40 w-full rounded-xl" />
              </div>
            </div>
          ) : comparisonIdParam && detailQuery.isError && !compareData ? (
            <Alert variant="warning" title="Saved comparison unavailable">
              {errorText(detailQuery.error, 'This comparison could not be loaded.')}{' '}
              <button type="button" className="font-medium underline" onClick={showAllHistory}>
                View comparison history
              </button>
            </Alert>
          ) : compareData ? (
            <>
              {!streaming ? (
                <Card>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-foreground">
                          {compareData.title ?? `${compareData.comparison.cases.length} judgments compared`}
                        </span>
                        {compareData.provider === 'manual' ? <Badge variant="outline">Side-by-side</Badge> : null}
                        {(compareData.version ?? 1) > 1 ? <Badge variant="outline">Version {compareData.version}</Badge> : null}
                        {compareData.focus ? <Badge variant="outline">Focus: {compareData.focus}</Badge> : null}
                        {missingSourceCount > 0 ? (
                          <Badge variant="warning" dot>
                            {missingSourceCount} source judgment{missingSourceCount === 1 ? '' : 's'} removed from library
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-[11.5px] text-muted-foreground">Saved {formatDateTime(compareData.generatedAt)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(compareData.availableDocumentIds?.length ?? selected.length) >= 2 ? (
                        <Button
                          variant="outline"
                          size="pill-sm"
                          onClick={() => void runManualCompare(compareData.availableDocumentIds ?? selected)}
                        >
                          <Columns3 /> Side-by-side view
                        </Button>
                      ) : null}
                      <Button variant="outline" size="pill-sm" onClick={showAllHistory}>
                        <History /> History
                      </Button>
                      {(compareData.availableDocumentIds?.length ?? selected.length) >= 2 &&
                      (compareData.availableDocumentIds?.length ?? selected.length) <= 4 ? (
                        <Button
                          variant="outline"
                          size="pill-sm"
                          onClick={() =>
                            void runCompare(
                              compareData.availableDocumentIds ?? selected,
                              compareData.focus ?? focus,
                              true,
                            )
                          }
                        >
                          <RefreshCw /> Refresh comparison
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ) : null}

              <Card className="overflow-hidden">
                <CardHeader>
                  <CardTitle>Side-by-side</CardTitle>
                </CardHeader>
                <CardContent className="p-0 sm:p-5 sm:pt-4">
                  <div className="divide-y divide-border md:hidden">
                    {COMPARE_ROWS.map(([label, key]) => (
                      <div key={`mobile-${String(key)}`} className="space-y-2.5 p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
                        <div className="space-y-2.5">
                          {compareData.comparison.cases.map((item) => {
                            const value = item[key];
                            return (
                              <div
                                key={`mobile-${item.documentId}-${String(key)}`}
                                className="rounded-2xl border border-border/75 bg-muted/35 p-3.5 text-[12.5px] leading-relaxed"
                              >
                                <p className="mb-1 text-[11.5px] font-semibold text-foreground">{item.title}</p>
                                {Array.isArray(value) ? (
                                  value.length ? (
                                    <ul className="list-disc space-y-1 pl-4">
                                      {value.map((entry, idx) => (
                                        <li key={`mobile-${item.documentId}-${String(key)}-${idx}`}>
                                          <AnswerMarkdown
                                            content={entry}
                                            citations={compareData.citations}
                                            onCitationClick={(citation) => openCitation(navigate, citation)}
                                          />
                                        </li>
                                      ))}
                                    </ul>
                                  ) : streaming ? (
                                    <span className="italic text-muted-foreground">Analyzing...</span>
                                  ) : (
                                    'Not recorded'
                                  )
                                ) : value ? (
                                  <AnswerMarkdown
                                    content={String(value)}
                                    citations={compareData.citations}
                                    onCitationClick={(citation) => openCitation(navigate, citation)}
                                  />
                                ) : streaming ? (
                                  <span className="italic text-muted-foreground">Analyzing...</span>
                                ) : (
                                  'Not recorded'
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden overflow-x-auto md:block">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="w-[116px]">Aspect</TableHead>
                          {compareData.comparison.cases.map((item) => (
                            <TableHead key={item.documentId} className="min-w-[200px] max-w-[320px] whitespace-normal">
                              {item.title}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {COMPARE_ROWS.map(([label, key]) => (
                          <TableRow key={String(key)}>
                            <TableCell className="align-top text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              {label}
                            </TableCell>
                            {compareData.comparison.cases.map((item) => {
                              const value = item[key];
                              return (
                                <TableCell
                                  key={`${item.documentId}-${String(key)}`}
                                  className="min-w-[200px] break-words align-top text-[12.5px] leading-relaxed"
                                >
                                  {Array.isArray(value) ? (
                                    value.length ? (
                                      <ul className="list-disc space-y-1 pl-4">
                                        {value.map((entry, idx) => (
                                          <li key={`${item.documentId}-${String(key)}-${idx}`}>
                                            <AnswerMarkdown
                                              content={entry}
                                              citations={compareData.citations}
                                              onCitationClick={(citation) => openCitation(navigate, citation)}
                                            />
                                          </li>
                                        ))}
                                      </ul>
                                    ) : streaming ? (
                                      <span className="italic text-muted-foreground">Analyzing...</span>
                                    ) : (
                                      'Not recorded'
                                    )
                                  ) : value ? (
                                    <AnswerMarkdown
                                      content={String(value)}
                                      citations={compareData.citations}
                                      onCitationClick={(citation) => openCitation(navigate, citation)}
                                    />
                                  ) : streaming ? (
                                    <span className="italic text-muted-foreground">Analyzing...</span>
                                  ) : (
                                    'Not recorded'
                                  )}
                                </TableCell>
                              );
                            })}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                {[
                  { title: 'Similarities', items: compareData.comparison.similarities },
                  { title: 'Differences', items: compareData.comparison.differences },
                  { title: 'Conflicts', items: compareData.comparison.conflicts },
                ].map((section) => (
                  <Card key={section.title}>
                    <CardHeader className="flex-row items-center justify-between">
                      <CardTitle>{section.title}</CardTitle>
                      <Badge variant="outline">{section.items.length}</Badge>
                    </CardHeader>
                    <CardContent>
                      {section.items.length === 0 ? (
                        <p className="text-[12.5px] text-muted-foreground">
                          {streaming ? 'Waiting for comparison points...' : 'None identified.'}
                        </p>
                      ) : (
                        <ul className="list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed">
                          {section.items.map((item, idx) => (
                            <li key={`${section.title}-${item.slice(0, 20)}-${idx}`}>
                              <AnswerMarkdown
                                content={item}
                                citations={compareData.citations}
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
                    {compareData.comparison.conclusion ? (
                      <AnswerMarkdown
                        content={compareData.comparison.conclusion}
                        citations={compareData.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    ) : (
                      <p className="text-[12.5px] text-muted-foreground">
                        {streaming ? 'Drafting conclusion...' : 'Not recorded'}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </div>

              {!streaming ? (
                <Card>
                  <CardHeader>
                    <CardTitle>Verified sources</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CitationList citations={compareData.citations} />
                  </CardContent>
                </Card>
              ) : null}
            </>
          ) : (
            <EmptyState
              title={selected.length >= 2 ? 'Compare selected judgments' : 'Select judgments to compare'}
              description={
                selected.length >= 2
                  ? 'View key facts, issues, provisions, and holdings side by side, or create a detailed comparison of similarities and differences.'
                  : 'Choose two or more judgments on the left, or open all available judgments in a side-by-side comparison.'
              }
              icon={<Columns3 className="size-5" />}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {selected.length >= 2 ? (
                    <>
                      <Button size="pill-sm" onClick={() => void runManualCompare()} loading={manualLoading} disabled={streaming}>
                        <Columns3 /> Compare {selected.length} side by side
                      </Button>
                      {selected.length <= 4 ? (
                        <Button
                          size="pill-sm"
                          variant="outline"
                          onClick={() => void runCompare(undefined, undefined, false)}
                          disabled={streaming || manualLoading}
                        >
                          <GitCompareArrows /> Detailed comparison
                        </Button>
                      ) : null}
                    </>
                  ) : quickCompareDocs.length >= 2 ? (
                    <Button
                      size="pill-sm"
                      onClick={() => void runManualCompare(quickCompareDocs.slice(0, 10).map((doc) => doc.id))}
                      loading={manualLoading}
                      disabled={streaming}
                    >
                      <Columns3 /> Compare all {Math.min(quickCompareDocs.length, 10)} side by side
                    </Button>
                  ) : null}
                </div>
              }
            />
          )}

          <section ref={historySectionRef} aria-label="Comparison history section">
            <ComparisonHistorySection
              data={historyListQuery.data}
              isLoading={historyListQuery.isLoading}
              search={historySearch}
              onSearchChange={(val) => {
                setHistorySearch(val);
                setHistoryPage(1);
              }}
              onPageChange={setHistoryPage}
              activeComparisonId={activeComparisonId}
              disabled={streaming || manualLoading || deleteComparisonMutation.isPending}
              onOpen={openHistoryItem}
              onRecompare={(item) => void runCompare(item.documentIds, item.focus ?? '', true)}
              onDelete={setDeleteTarget}
              onClearAll={() => setClearConfirmOpen(true)}
              isClearing={clearHistoryMutation.isPending}
            />
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteComparisonDocTarget)}
        onOpenChange={(open) => !open && setDeleteComparisonDocTarget(null)}
        title="Remove comparison PDF?"
        description={
          deleteComparisonDocTarget
            ? `"${deleteComparisonDocTarget.title}" will be permanently removed from your comparison uploads. Any saved comparisons in History remain accessible.`
            : 'This comparison PDF will be permanently removed.'
        }
        confirmLabel="Remove PDF"
        destructive
        loading={deleteDocMutation.isPending}
        onConfirm={() => {
          if (deleteComparisonDocTarget) deleteDocMutation.mutate(deleteComparisonDocTarget.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete comparison from history?"
        description={
          deleteTarget
            ? `"${deleteTarget.title}" will be permanently removed from your comparison history.`
            : 'This comparison will be removed from your history.'
        }
        confirmLabel="Delete comparison"
        destructive
        loading={deleteComparisonMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteComparisonMutation.mutate(deleteTarget.id);
        }}
      />

      <ConfirmDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title="Clear all comparison history?"
        description="All saved judgment comparisons on your account will be permanently deleted. Your uploaded judgments are not affected."
        confirmLabel="Clear history"
        destructive
        loading={clearHistoryMutation.isPending}
        onConfirm={() => clearHistoryMutation.mutate()}
      />
    </div>
  );
}
