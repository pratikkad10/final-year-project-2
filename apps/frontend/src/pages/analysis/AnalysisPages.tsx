import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpDown,
  BookOpen,
  Calendar,
  ChevronDown,
  Clock3,
  Columns3,
  ExternalLink,
  GitCompareArrows,
  History,
  Landmark,
  ListChecks,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Square,
  Users,
  X,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { cn, formatDate, formatDateTime, formatTimelineDate, titleCase } from '@/lib/utils';
import type {
  CachedSummaryLookup,
  ComparisonHistoryItem,
  ComparisonPayload,
  ComparisonResponse,
  DocumentSummary,
  ManualComparisonResponse,
  Paginated,
  SummaryHistoryItem,
  SummaryPayload,
  SummaryResponse,
  SummaryVersionItem,
  SummaryVersionsResponse,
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
import { Input } from '@/components/ui/input';
import { ConfirmDialog, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DocumentSelect } from '@/components/DocumentPicker';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';
import { CompareControlsPanel } from '@/components/analysis/CompareControlsPanel';
import { ComparisonHistorySection } from '@/components/analysis/ComparisonHistorySection';
import { ManualComparisonMatrix } from '@/components/analysis/ManualComparisonMatrix';
import { SummaryHistorySection } from '@/components/analysis/SummaryHistorySection';

function useInitialDocument() {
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

function JudgmentSelectBar({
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
    <Card className="mb-4">
      <CardContent className="space-y-2.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Selected judgment</p>
            <p className="text-[11.5px] text-muted-foreground">{hint}</p>
          </div>
          {documentId ? (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-[11.5px]" asChild>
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

function SummaryBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-md border border-border p-3">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="break-words whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground">{children}</div>
    </div>
  );
}

export function SummaryPage() {
  const { documentId, setDocumentId } = useInitialDocument();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [summaryData, setSummaryData] = useState<SummaryResponse | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [stageMessage, setStageMessage] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [previewingVersionId, setPreviewingVersionId] = useState<string | null>(null);
  const [deleteVersionTarget, setDeleteVersionTarget] = useState<SummaryVersionItem | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const previousSummaryRef = useRef<SummaryResponse | null>(null);
  const autoTriggeredDocRef = useRef<string | null>(null);

  const cachedQuery = useQuery({
    queryKey: ['analysis', 'summary-cache', documentId],
    queryFn: () => api<CachedSummaryLookup>(`/analysis/summary/${documentId}?cacheOnly=true`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const versionsQuery = useQuery({
    queryKey: ['analysis', 'summary-versions', documentId],
    queryFn: () => api<SummaryVersionsResponse>(`/analysis/summaries/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const librarySummariesQuery = useQuery({
    queryKey: ['analysis', 'summaries', historyPage, historySearch],
    queryFn: () => {
      const q = historySearch.trim();
      const searchPart = q ? `&query=${encodeURIComponent(q)}` : '';
      return api<Paginated<SummaryHistoryItem>>(`/analysis/summaries?page=${historyPage}&limit=10${searchPart}`);
    },
  });

  const runSummaryStream = useCallback(
    async (docId: string, refresh: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);
      setStreamError(null);
      setPreviewingVersionId(null);
      setStageMessage(refresh ? 'Updating case summary...' : 'Preparing case summary...');
      if (!refresh) {
        previousSummaryRef.current = null;
        setSummaryData(null);
      } else {
        previousSummaryRef.current = summaryData;
      }

      await streamApi(
        '/analysis/summary/stream',
        { documentId: docId, refresh },
        {
          onStage: ({ message }) => {
            if (!controller.signal.aborted && message) setStageMessage(message);
          },
          onPartial: (payload) => {
            if (controller.signal.aborted || !payload.summary) return;
            const partial = payload.summary as SummaryPayload;
            setSummaryData((prev) => ({
              ...partial,
              citations: prev?.citations ?? [],
              insufficientEvidence: false,
              generatedAt: prev?.generatedAt ?? new Date().toISOString(),
            }));
          },
          onDone: (payload) => {
            if (controller.signal.aborted) return;
            const completed = payload as unknown as SummaryResponse;
            setSummaryData(completed);
            previousSummaryRef.current = completed;
            setStreaming(false);
            setStageMessage('');
            void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-cache', docId] });
            void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-versions', docId] });
            void queryClient.invalidateQueries({ queryKey: ['analysis', 'summaries'] });
            void queryClient.invalidateQueries({ queryKey: ['document', docId] });
            if (refresh) notify.success('New summary version saved to history');
          },
          onError: (message) => {
            if (controller.signal.aborted) return;
            if (previousSummaryRef.current) {
              setSummaryData(previousSummaryRef.current);
            }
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
    [queryClient, summaryData],
  );

  useEffect(() => {
    abortRef.current?.abort();
    setStreaming(false);
    setStageMessage('');
    setStreamError(null);
    setPreviewingVersionId(null);
    autoTriggeredDocRef.current = null;
    previousSummaryRef.current = null;
    setSummaryData(null);
    return () => {
      abortRef.current?.abort();
    };
  }, [documentId]);

  useEffect(() => {
    if (!documentId || streaming || previewingVersionId) return;
    if (cachedQuery.isLoading || !cachedQuery.data) return;

    if (cachedQuery.data.exists && cachedQuery.data.summary) {
      setSummaryData(cachedQuery.data.summary);
      previousSummaryRef.current = cachedQuery.data.summary;
      return;
    }

    if (!cachedQuery.data.exists && autoTriggeredDocRef.current !== documentId) {
      autoTriggeredDocRef.current = documentId;
      void runSummaryStream(documentId, false);
    }
  }, [documentId, cachedQuery.isLoading, cachedQuery.data, streaming, previewingVersionId, runSummaryStream]);

  const stopStream = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setStageMessage('');
    if (previousSummaryRef.current) {
      setSummaryData(previousSummaryRef.current);
    }
  };

  const activateVersionMutation = useMutation({
    mutationFn: (ver: SummaryVersionItem) =>
      api<SummaryResponse>(`/analysis/summaries/${documentId}/versions/${ver.id}/activate`, { method: 'POST' }),
    onSuccess: (activated) => {
      setPreviewingVersionId(null);
      setSummaryData(activated);
      previousSummaryRef.current = activated;
      notify.success(`Restored version ${activated.version} as active`);
      if (documentId) {
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-cache', documentId] });
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-versions', documentId] });
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summaries'] });
        void queryClient.invalidateQueries({ queryKey: ['document', documentId] });
      }
    },
    onError: (err: Error) => notify.error(err),
  });

  const deleteVersionMutation = useMutation({
    mutationFn: (ver: SummaryVersionItem) =>
      api<{ deleted: boolean }>(`/analysis/summaries/${documentId}/versions/${ver.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Summary version deleted');
      setDeleteVersionTarget(null);
      setPreviewingVersionId(null);
      if (documentId) {
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-cache', documentId] });
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summary-versions', documentId] });
        void queryClient.invalidateQueries({ queryKey: ['analysis', 'summaries'] });
        void queryClient.invalidateQueries({ queryKey: ['document', documentId] });
      }
    },
    onError: (err: Error) => notify.error(err),
  });

  const data = summaryData;

  return (
    <div className="space-y-6">
      <div>
        <PageHeader
          title="Judgment summary"
          description="Structured case summaries covering facts, legal issues, reasoning, and decisions, with earlier versions preserved."
          breadcrumbs={[{ label: 'Analysis' }, { label: 'Judgment Summary' }]}
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate(documentId ? `/analysis/compare?documentId=${documentId}` : '/analysis/compare')}
            >
              <GitCompareArrows /> Compare with others
            </Button>
          }
        />

        <JudgmentSelectBar
          documentId={documentId}
          onChange={setDocumentId}
          fallbackTitle={versionsQuery.data?.documentTitle}
          hint="Select a judgment to review its summary, switch saved versions, or prepare an updated summary."
          actions={
            documentId && (data || streaming || cachedQuery.isLoading) ? (
              <>
                {data ? (
                  <Badge variant={data.citations.length ? 'success' : 'warning'} dot>
                    {data.citations.length} verified citations
                  </Badge>
                ) : null}
                {(data?.versionCount ?? 1) > 1 && data?.version ? (
                  <Badge variant="outline">Version {data.version}</Badge>
                ) : null}
                {streaming ? (
                  <Button variant="outline" size="sm" onClick={stopStream}>
                    <Square /> Stop
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => void runSummaryStream(documentId, true)}>
                    <RefreshCw /> Refresh summary
                  </Button>
                )}
              </>
            ) : undefined
          }
        />

        <div className="min-w-0 space-y-3">
          {streamError ? (
            <Alert variant="warning" title="Summary generation failed">
              {streamError}{' '}
              {documentId ? (
                <button type="button" className="underline" onClick={() => void runSummaryStream(documentId, Boolean(data))}>
                  Retry
                </button>
              ) : null}
            </Alert>
          ) : null}

          {!documentId ? (
            <EmptyState
              title="Select a judgment"
              description="Choose a processed judgment above or open any saved summary from the Summary history section below."
              icon={<BookOpen className="size-5" />}
            />
          ) : (cachedQuery.isLoading || streaming) && !data ? (
            <div className="space-y-3">
              <Card>
                <CardContent className="flex items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
                  <span className="flex items-center gap-2">
                    <Spinner className="size-4 text-primary" />{' '}
                    {stageMessage || 'Loading case summary...'}
                  </span>
                  {streaming ? (
                    <Button variant="outline" size="sm" onClick={stopStream}>
                      <Square /> Stop
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
              {Array.from({ length: 4 }).map((_, index) => (
                <Skeleton key={index} className="h-24 w-full" />
              ))}
            </div>
          ) : data ? (
            <div className="space-y-3">
              {streaming ? (
                <Card className="border-primary/30 bg-primary/5">
                  <CardContent className="flex items-center gap-2 py-2.5 text-[12px] text-foreground">
                    <Spinner className="size-3.5 text-primary" /> {stageMessage || 'Updating case summary...'}
                  </CardContent>
                </Card>
              ) : null}
              <Card>
                <CardHeader className="flex-row items-center justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle>Case overview</CardTitle>
                      {previewingVersionId ? <Badge variant="primary">Viewing saved version</Badge> : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {streaming ? 'Preparing summary...' : `Prepared ${formatDate(data.generatedAt)}`}
                    </p>
                  </div>
                  <Badge variant="outline">{data.legalIssues.length} issues</Badge>
                </CardHeader>
                <CardContent className="space-y-3">
                  <AnswerMarkdown
                    content={data.caseOverview || (streaming ? 'Drafting overview...' : 'Not recorded')}
                    citations={data.citations}
                    onCitationClick={(citation) => openCitation(navigate, citation)}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SummaryBlock title="Parties">
                      <AnswerMarkdown
                        content={data.parties || (streaming ? '...' : 'Not recorded')}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                    <SummaryBlock title="Provisions">
                      <AnswerMarkdown
                        content={data.provisions.length ? data.provisions.join('; ') : streaming ? '...' : 'None identified'}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                    <SummaryBlock title="Facts">
                      <AnswerMarkdown
                        content={data.facts || (streaming ? '...' : 'Not recorded')}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                    <SummaryBlock title="Arguments">
                      <AnswerMarkdown
                        content={data.arguments || (streaming ? '...' : 'Not recorded')}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummaryBlock>
                  </div>
                  <SummaryBlock title="Legal issues">
                    {data.legalIssues.length ? (
                      <ul className="list-disc space-y-1 pl-4">
                        {data.legalIssues.map((issue, idx) => (
                          <li key={`${idx}-${issue.slice(0, 24)}`}>
                            <AnswerMarkdown
                              content={issue}
                              citations={data.citations}
                              onCitationClick={(citation) => openCitation(navigate, citation)}
                            />
                          </li>
                        ))}
                      </ul>
                    ) : streaming ? (
                      '...'
                    ) : (
                      'None identified'
                    )}
                  </SummaryBlock>
                  <SummaryBlock title="Reasoning">
                    <AnswerMarkdown
                      content={data.reasoning || (streaming ? '...' : 'Not recorded')}
                      citations={data.citations}
                      onCitationClick={(citation) => openCitation(navigate, citation)}
                    />
                  </SummaryBlock>
                  <SummaryBlock title="Decision">
                    <AnswerMarkdown
                      content={data.decision || (streaming ? '...' : 'Not recorded')}
                      citations={data.citations}
                      onCitationClick={(citation) => openCitation(navigate, citation)}
                    />
                  </SummaryBlock>
                  {data.observations.length ? (
                    <SummaryBlock title="Observations">
                      <ul className="list-disc space-y-1 pl-4">
                        {data.observations.map((observation, idx) => (
                          <li key={`${idx}-${observation.slice(0, 24)}`}>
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
                  {!streaming ? (
                    <CitationList
                      citations={data.citations.map((citation) => ({
                        ...citation,
                        documentTitle: citation.documentTitle ?? 'This judgment',
                      }))}
                    />
                  ) : null}
                </CardContent>
              </Card>
              <p className="text-[10.5px] text-muted-foreground">
                Generated content is a research aid. Always verify the cited page before relying on it.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <section aria-label="Summary history section">
        <SummaryHistorySection
          selectedDocumentId={documentId}
          selectedDocumentTitle={versionsQuery.data?.documentTitle}
          versions={versionsQuery.data?.versions ?? []}
          versionsLoading={versionsQuery.isLoading}
          previewingVersionId={previewingVersionId}
          libraryData={librarySummariesQuery.data}
          libraryLoading={librarySummariesQuery.isLoading}
          search={historySearch}
          onSearchChange={(val) => {
            setHistorySearch(val);
            setHistoryPage(1);
          }}
          onPageChange={setHistoryPage}
          disabled={streaming || activateVersionMutation.isPending || deleteVersionMutation.isPending}
          onSelectDocument={(id) => {
            setPreviewingVersionId(null);
            setDocumentId(id);
          }}
          onPreviewVersion={(ver) => {
            setPreviewingVersionId(ver.id);
            setSummaryData({
              ...ver.summary,
              citations: ver.citations,
              cached: true,
              version: ver.version,
              versionId: ver.id,
              provider: ver.provider,
              model: ver.model,
              generatedAt: ver.createdAt,
            });
          }}
          onActivateVersion={(ver) => activateVersionMutation.mutate(ver)}
          onDeleteVersion={(ver) => setDeleteVersionTarget(ver)}
        />
      </section>

      <ConfirmDialog
        open={Boolean(deleteVersionTarget)}
        onOpenChange={(open) => !open && setDeleteVersionTarget(null)}
        title="Delete summary version?"
        description={
          deleteVersionTarget
            ? `Version ${deleteVersionTarget.version} will be permanently removed from this judgment's summary history.`
            : 'This summary version will be deleted.'
        }
        confirmLabel="Delete version"
        destructive
        loading={deleteVersionMutation.isPending}
        onConfirm={() => {
          if (deleteVersionTarget) deleteVersionMutation.mutate(deleteVersionTarget);
        }}
      />
    </div>
  );
}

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

export function ComparePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const initialDocId = params.get('documentId');
  const documentIdsParam = params.get('documentIds');
  const comparisonIdParam = params.get('comparisonId');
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
      api<Paginated<DocumentSummary>>(
        '/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=COMPARISON',
      ),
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
      api<Paginated<DocumentSummary>>(
        '/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=LIBRARY&status=PROCESSED',
      ),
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
    if (newlyReady.length === 0 && !pendingUploadIds.some((id) => terminalFailureIds.has(id))) {
      return;
    }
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
        { documentIds: targetIds, focus: targetFocus.trim() || undefined, refresh },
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
            if (previousCompareRef.current) {
              setCompareData(previousCompareRef.current);
            }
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
    [selected, focus, streaming, compareData, params, setParams, queryClient],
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
        json: { documentIds },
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
    if (previousCompareRef.current) {
      setCompareData(previousCompareRef.current);
    }
  };

  const totalSavedCount = historyListQuery.data?.pagination.total ?? 0;
  const activeComparisonId = compareData?.id ?? comparisonIdParam;
  const missingSourceCount =
    compareData?.documentIds && compareData?.availableDocumentIds
      ? Math.max(0, compareData.documentIds.length - compareData.availableDocumentIds.length)
      : 0;

  return (
    <div>
      <PageHeader
        title="Judgment comparison"
        description="Upload judgments here for independent comparison, or compare cases from your library side by side."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Judgment Comparison' }]}
        actions={
          compareData || manualData || comparisonIdParam || selected.length > 0 ? (
            <>
              {compareData || manualData || comparisonIdParam ? (
                <Button variant="outline" size="sm" onClick={scrollToHistory} disabled={streaming}>
                  <History /> History{totalSavedCount > 0 ? ` (${totalSavedCount})` : ''}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={startNewComparison} disabled={streaming || manualLoading}>
                <Plus /> New comparison
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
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

        <div ref={resultSectionRef} className="min-w-0 space-y-3">
          {streaming ? (
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="flex items-center gap-2 py-2.5 text-[12.5px] text-foreground">
                <Spinner className="size-4 text-primary" /> {stageMessage || 'Preparing detailed comparison...'}
              </CardContent>
            </Card>
          ) : null}

          {manualError ? (
            <Alert variant="danger" title="Manual comparison failed">
              {manualError}{' '}
              <button type="button" className="underline" onClick={() => void runManualCompare()}>
                Retry
              </button>
            </Alert>
          ) : null}

          {streamError ? (
            <Alert variant="danger" title="Comparison failed">
              {streamError}{' '}
              <button type="button" className="underline" onClick={() => void runCompare(undefined, undefined, Boolean(compareData))}>
                Retry
              </button>
            </Alert>
          ) : null}

          {manualLoading && !manualData ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-64 w-full" />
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
              onOpenSavedAi={(id) => {
                const next = new URLSearchParams(params);
                next.delete('mode');
                next.delete('documentIds');
                next.set('comparisonId', id);
                setParams(next);
              }}
            />
          ) : comparisonIdParam && detailQuery.isLoading && !compareData ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-64 w-full" />
              <div className="grid gap-3 md:grid-cols-2">
                <Skeleton className="h-40 w-full" />
                <Skeleton className="h-40 w-full" />
              </div>
            </div>
          ) : comparisonIdParam && detailQuery.isError && !compareData ? (
            <Alert variant="warning" title="Saved comparison unavailable">
              {errorText(detailQuery.error, 'This comparison could not be loaded.')}{' '}
              <button type="button" className="underline" onClick={showAllHistory}>
                View comparison history
              </button>
            </Alert>
          ) : compareData ? (
            <>
              {!streaming ? (
                <Card>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-foreground">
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
                      <p className="text-[11px] text-muted-foreground">
                        Saved {formatDateTime(compareData.generatedAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(compareData.availableDocumentIds?.length ?? selected.length) >= 2 ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void runManualCompare(compareData.availableDocumentIds ?? selected)}
                        >
                          <Columns3 /> Side-by-side view
                        </Button>
                      ) : null}
                      <Button variant="outline" size="sm" onClick={showAllHistory}>
                        <History /> History
                      </Button>
                      {(compareData.availableDocumentIds?.length ?? selected.length) >= 2 &&
                      (compareData.availableDocumentIds?.length ?? selected.length) <= 4 ? (
                        <Button
                          variant="outline"
                          size="sm"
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
                  {/* Mobile stacked comparison cards */}
                  <div className="divide-y divide-border md:hidden">
                    {[
                      ['Facts', 'facts'],
                      ['Issues', 'legalIssues'],
                      ['Arguments', 'arguments'],
                      ['Reasoning', 'reasoning'],
                      ['Provisions', 'provisions'],
                      ['Decision', 'decision'],
                    ].map(([label, key]) => (
                      <div key={`mobile-${key}`} className="space-y-2.5 p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
                        <div className="space-y-2.5">
                          {compareData.comparison.cases.map((item) => {
                            const value = item[key as keyof typeof item];
                            return (
                              <div key={`mobile-${item.documentId}-${key}`} className="rounded-md border border-border bg-muted/30 p-2.5 text-[12px] leading-relaxed">
                                <p className="mb-1 text-[11px] font-semibold text-foreground">{item.title}</p>
                                {Array.isArray(value) ? (
                                  value.length ? (
                                    <ul className="list-disc space-y-1 pl-4">
                                      {value.map((entry, idx) => (
                                        <li key={`mobile-${item.documentId}-${key}-${idx}`}>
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

                  {/* Desktop & tablet side-by-side table */}
                  <div className="hidden overflow-x-auto md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[104px]">Aspect</TableHead>
                          {compareData.comparison.cases.map((item) => (
                            <TableHead key={item.documentId} className="min-w-[190px] max-w-[300px] whitespace-normal">
                              {item.title}
                            </TableHead>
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
                            {compareData.comparison.cases.map((item) => {
                              const value = item[key as keyof typeof item];
                              return (
                                <TableCell key={`${item.documentId}-${key}`} className="min-w-[190px] break-words align-top text-[12px] leading-relaxed">
                                  {Array.isArray(value) ? (
                                    value.length ? (
                                      <ul className="list-disc space-y-1 pl-4">
                                        {value.map((entry, idx) => (
                                          <li key={`${item.documentId}-${key}-${idx}`}>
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

              <div className="grid gap-3 md:grid-cols-2">
                {[
                  { title: 'Similarities', items: compareData.comparison.similarities, tone: 'success' as const },
                  { title: 'Differences', items: compareData.comparison.differences, tone: 'info' as const },
                  { title: 'Conflicts', items: compareData.comparison.conflicts, tone: 'warning' as const },
                ].map((section) => (
                  <Card key={section.title}>
                    <CardHeader className="flex-row items-center justify-between">
                      <CardTitle>{section.title}</CardTitle>
                      <Badge variant="outline">{section.items.length}</Badge>
                    </CardHeader>
                    <CardContent>
                      {section.items.length === 0 ? (
                        <p className="text-[12px] text-muted-foreground">
                          {streaming ? 'Waiting for comparison points...' : 'None identified.'}
                        </p>
                      ) : (
                        <ul className="list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed">
                          {section.items.map((item, idx) => (
                            <li key={`${section.title}-${idx}`}>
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
                      <p className="text-[12px] text-muted-foreground">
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
                      <Button size="sm" onClick={() => void runManualCompare()} loading={manualLoading} disabled={streaming}>
                        <Columns3 /> Compare {selected.length} side by side
                      </Button>
                      {selected.length <= 4 ? (
                        <Button size="sm" variant="outline" onClick={() => void runCompare(undefined, undefined, false)} disabled={streaming || manualLoading}>
                          <GitCompareArrows /> Detailed comparison
                        </Button>
                      ) : null}
                    </>
                  ) : quickCompareDocs.length >= 2 ? (
                    <Button
                      size="sm"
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
      return <Landmark className="size-3.5 text-primary" />;
    case 'JUDGE':
    case 'PARTY':
    case 'OTHER':
      return <Users className="size-3.5 text-primary" />;
    case 'ACT':
    case 'STATUTE':
    case 'SECTION':
    case 'LEGAL_PROVISION':
      return <BookOpen className="size-3.5 text-primary" />;
    case 'DATE':
      return <Calendar className="size-3.5 text-primary" />;
    default:
      return <Scale className="size-3.5 text-primary" />;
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
    <div>
      <PageHeader
        title="Legal entities & precedents"
        description="Key names, provisions, and case references identified from the judgment text, linked to their source pages."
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
              {quantity(totalEntities, 'entity', 'entities')} • {grouped.length} {grouped.length === 1 ? 'category' : 'categories'}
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
        <div className="grid gap-3 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-36 w-full" />
          ))}
        </div>
      ) : (
        <Tabs defaultValue="entities" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
          </div>

          <TabsContent value="entities" className="space-y-3">
            <Card>
              <CardContent className="space-y-3 p-3.5">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative min-w-0 flex-1 sm:max-w-sm">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={entityFilter}
                      onChange={(event) => setEntityFilter(event.target.value)}
                      placeholder="Filter entities by name, act, or section..."
                      className="h-8 pl-8 text-[12.5px]"
                      aria-label="Filter extracted entities"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] text-muted-foreground">
                      {totalEntities
                        ? `${quantity(totalEntities, 'entity', 'entities')} across ${grouped.length} ${grouped.length === 1 ? 'category' : 'categories'}`
                        : entitiesQuery.data?.generated
                          ? 'No matching legal entities found'
                          : 'Preparing entities'}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => extractEntities.mutate()} loading={extractEntities.isPending}>
                      <RefreshCw /> Refresh entities
                    </Button>
                  </div>
                </div>

                {grouped.length > 1 ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('ALL')}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                        selectedCategory === 'ALL'
                          ? 'border-primary/40 bg-primary/10 text-primary'
                          : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground',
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
                          'rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors',
                          selectedCategory === type
                            ? 'border-primary/40 bg-primary/10 text-primary'
                            : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground',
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
              <div className="grid gap-3 md:grid-cols-2">
                {filteredGroups.map(([type, rows]) => (
                  <Card key={type} className="overflow-hidden">
                    <CardHeader className="flex-row items-center justify-between gap-2 border-b border-border/60 bg-muted/20 py-3">
                      <div className="flex items-center gap-2">
                        <span className="flex size-6 items-center justify-center rounded-md bg-primary/10">
                          {entityCategoryIcon(type)}
                        </span>
                        <CardTitle>{entityCategoryLabel(type)}</CardTitle>
                      </div>
                      <Badge variant="outline">{rows.length}</Badge>
                    </CardHeader>
                    <CardContent className="p-0">
                      <ul className="divide-y divide-border">
                        {rows.map((entity, index) => (
                          <li key={`${entity.value}-${index}`} className="flex items-start justify-between gap-3 px-4 py-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="break-words text-[12.5px] font-medium leading-snug text-foreground">{entity.value}</p>
                              {entity.normalizedValue && entity.normalizedValue.trim() !== entity.value.trim() ? (
                                <p className="mt-0.5 text-[11px] text-muted-foreground">{entity.normalizedValue}</p>
                              ) : null}
                            </div>
                            {entity.pageNumber ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 shrink-0 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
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

          <TabsContent value="precedents" className="space-y-3">
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                <p className="text-[12px] text-muted-foreground">
                  {quantity(totalPrecedents, 'case reference')} extracted from this judgment
                </p>
                <Button size="sm" variant="outline" onClick={() => extractPrecedents.mutate()} loading={extractPrecedents.isPending}>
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
                <div className="grid gap-3 md:grid-cols-2">
                  {precedentsQuery.data?.relationships.map((item) => (
                    <Card key={item.id} className="flex flex-col justify-between gap-3 p-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 break-words text-[13px] font-semibold leading-snug text-foreground">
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
                          <p className="text-[11.5px] text-primary">Matched judgment: {item.linkedDocumentTitle}</p>
                        ) : null}
                        {item.evidenceExcerpt ? (
                          <p className="line-clamp-4 rounded-r border-l-2 border-primary/30 bg-muted/25 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
                            {item.evidenceExcerpt}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                        {item.pageNumber ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-[11px]"
                            onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${item.pageNumber}`)}
                          >
                            Page {item.pageNumber} <ExternalLink className="size-3" />
                          </Button>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Page n/a</span>
                        )}
                        {item.linkedDocumentId ? (
                          <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" asChild>
                            <Link to={`/judgments/${item.linkedDocumentId}`}>Open judgment</Link>
                          </Button>
                        ) : null}
                      </div>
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
  const queryClient = useQueryClient();
  const [eventFilter, setEventFilter] = useState('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [expandedContextKey, setExpandedContextKey] = useState<string | null>(null);

  useEffect(() => {
    setEventFilter('');
    setExpandedContextKey(null);
  }, [documentId]);

  const timelineQuery = useQuery({
    queryKey: ['analysis', 'timeline', documentId],
    queryFn: () => api<TimelineResponse>(`/analysis/timeline/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const extract = useMutation({
    mutationFn: () => api<TimelineResponse>('/analysis/timeline', { method: 'POST', json: { documentId } }),
    onSuccess: (data) => {
      queryClient.setQueryData(['analysis', 'timeline', documentId], data);
      notify.success('Timeline updated');
    },
    onError: (err: Error) => notify.error(err),
  });

  const events = timelineQuery.data?.events ?? [];
  const filteredEvents = useMemo(() => {
    const q = eventFilter.trim().toLowerCase();
    const list = q
      ? events.filter(
          (event) =>
            event.description.toLowerCase().includes(q) ||
            (event.dateText && event.dateText.toLowerCase().includes(q)) ||
            formatTimelineDate(event.eventDate, event.dateText).toLowerCase().includes(q),
        )
      : events;
    return sortOrder === 'asc' ? list : [...list].reverse();
  }, [events, eventFilter, sortOrder]);

  const dateSpan = useMemo(() => {
    const dated = events.filter((e) => e.eventDate);
    if (dated.length === 0) return null;
    const first = formatTimelineDate(dated[0]!.eventDate, dated[0]!.dateText);
    const last = formatTimelineDate(dated[dated.length - 1]!.eventDate, dated[dated.length - 1]!.dateText);
    return first === last ? first : `${first} – ${last}`;
  }, [events]);

  const isBuilding = timelineQuery.isLoading || extract.isPending;

  return (
    <div>
      <PageHeader
        title="Legal timeline"
        description="Chronology of dates and events stated in the judgment, each linked to the page it appears on."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Legal Timeline' }]}
      />

      <JudgmentSelectBar
        documentId={documentId}
        onChange={setDocumentId}
        fallbackTitle={timelineQuery.data?.documentTitle}
        hint="Select a single processed judgment from the dropdown to inspect or rebuild its chronological event timeline."
        actions={
          documentId ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => extract.mutate()}
              loading={extract.isPending}
              disabled={timelineQuery.isLoading}
            >
              {timelineQuery.data?.generated ? <RefreshCw /> : <ListChecks />}{' '}
              {timelineQuery.data?.generated ? 'Refresh timeline' : 'Build timeline'}
            </Button>
          ) : undefined
        }
      />

      {!documentId ? (
        <EmptyState
          title="Select a judgment"
          description="Choose a single processed judgment from the dropdown above to build its chronological event timeline."
          icon={<Clock3 className="size-5" />}
        />
      ) : isBuilding && !timelineQuery.data ? (
        <Card>
          <CardContent className="space-y-4 py-6">
            <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
              <Spinner />
              <span>Extracting chronological events and dates from judgment passages...</span>
            </div>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex-col items-stretch justify-between gap-3 border-b border-border/60 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <CardTitle className="truncate">{timelineQuery.data?.documentTitle ?? 'Judgment'}</CardTitle>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                {quantity(events.length, 'dated event')} recorded
                {dateSpan ? ` • ${dateSpan}` : ''}
              </p>
            </div>
            {events.length > 1 ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={eventFilter}
                    onChange={(event) => setEventFilter(event.target.value)}
                    placeholder="Filter events or dates..."
                    className="h-8 pl-8 pr-7 text-[12px]"
                    aria-label="Filter timeline events"
                  />
                  {eventFilter ? (
                    <button
                      type="button"
                      onClick={() => setEventFilter('')}
                      aria-label="Clear filter"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-[11.5px]"
                  onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                >
                  <ArrowUpDown className="size-3.5" />
                  {sortOrder === 'asc' ? 'Oldest first' : 'Newest first'}
                </Button>
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="pt-5">
            {timelineQuery.isError ? (
              <Alert variant="warning" title="Timeline unavailable">
                {errorText(timelineQuery.error, 'The timeline could not be loaded from the stored passages.')}
              </Alert>
            ) : events.length === 0 ? (
              timelineQuery.data?.generated ? (
                <EmptyState
                  title="No dated events found"
                  description="No explicit calendar dates or dated milestones were identified in the judgment text. Click Refresh timeline above to check again."
                  icon={<Clock3 className="size-5" />}
                />
              ) : (
                <EmptyState
                  title="No dated events yet"
                  description="Build a chronological list of key dates mentioned in this judgment. Click Build timeline above to start."
                  icon={<Clock3 className="size-5" />}
                />
              )
            ) : filteredEvents.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-xs text-muted-foreground">No timeline events matched “{eventFilter}”.</p>
                <Button variant="ghost" size="sm" className="mt-2 h-7 text-xs" onClick={() => setEventFilter('')}>
                  Clear filter
                </Button>
              </div>
            ) : (
              <ol className="relative ml-2 space-y-3.5 border-l border-border pl-6">
                {filteredEvents.map((event, index) => {
                  const rowKey = event.id ?? `${event.eventDate ?? event.dateText ?? 'ev'}-${index}`;
                  const displayDate = formatTimelineDate(event.eventDate, event.dateText);
                  const contextOpen = expandedContextKey === rowKey;
                  return (
                    <li key={rowKey} className="relative">
                      <span className="absolute -left-[29px] top-4 size-2.5 rounded-full border-2 border-card bg-primary" />
                      <div className="rounded-lg border border-border bg-muted/20 p-3.5 transition-colors hover:border-border/80 hover:bg-muted/30">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                              <Calendar className="size-3.5 text-primary" />
                              {displayDate}
                            </span>
                            {!event.eventDate && event.dateText ? (
                              <span className="text-[11px] text-muted-foreground">({event.dateText})</span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {event.sourceExcerpt ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                                onClick={() => setExpandedContextKey(contextOpen ? null : rowKey)}
                              >
                                Source
                                <ChevronDown className={cn('size-3 transition-transform', contextOpen && 'rotate-180')} />
                              </Button>
                            ) : null}
                            {event.pageNumber ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 gap-1 px-2 text-[11px]"
                                onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${event.pageNumber}`)}
                              >
                                Page {event.pageNumber} <ExternalLink className="size-3" />
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <p className="mt-1.5 break-words text-[13px] leading-relaxed text-foreground">{event.description}</p>
                        {event.sourceExcerpt && contextOpen ? (
                          <p className="mt-2.5 rounded-r border-l-2 border-primary/40 bg-card/70 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                            {event.sourceExcerpt}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardContent>
        </Card>
      )}
      <p className="mt-3 flex items-center gap-1 text-[10.5px] text-muted-foreground">
        <Search className="size-3" /> Timeline entries are extracted from the judgment text, not inferred from external sources.
      </p>
    </div>
  );
}
