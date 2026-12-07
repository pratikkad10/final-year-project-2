import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, GitCompareArrows, RefreshCw, ShieldCheck, Square } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, streamApi } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import type {
  CachedSummaryLookup,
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
import { ConfirmDialog } from '@/components/ui/overlays';
import { AnswerMarkdown } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';
import { SummaryHistorySection } from '@/components/analysis/SummaryHistorySection';
import { JudgmentSelectBar, useInitialDocument } from '@/components/analysis/JudgmentSelectBar';

function SummarySectionCard({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="min-w-0 scroll-mt-20 rounded-xl border border-border/80 bg-background/40 p-4"
    >
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">{title}</h3>
      <div className="break-words text-[13.5px] leading-relaxed text-foreground">{children}</div>
    </section>
  );
}

const OUTLINE_SECTIONS = [
  { id: 'sum-overview', label: 'Case Overview' },
  { id: 'sum-parties', label: 'Parties & Provisions' },
  { id: 'sum-facts', label: 'Background & Facts' },
  { id: 'sum-issues', label: 'Legal Issues' },
  { id: 'sum-arguments', label: 'Arguments' },
  { id: 'sum-reasoning', label: "Court's Reasoning" },
  { id: 'sum-decision', label: 'Final Decision' },
  { id: 'sum-observations', label: 'Important Observations' },
  { id: 'sum-citations', label: 'Citations' },
];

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
            if (previousSummaryRef.current) setSummaryData(previousSummaryRef.current);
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
    if (previousSummaryRef.current) setSummaryData(previousSummaryRef.current);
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
          description="Structured legal case brief covering facts, issues, arguments, reasoning, and holding with saved version history."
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
          hint="Select a judgment to review its brief, switch saved versions, or generate an updated summary."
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

        <div className="min-w-0 space-y-4">
          {streamError ? (
            <Alert variant="warning" title="Summary generation failed">
              {streamError}{' '}
              {documentId ? (
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={() => void runSummaryStream(documentId, Boolean(data))}
                >
                  Retry
                </button>
              ) : null}
            </Alert>
          ) : null}

          {!documentId ? (
            <EmptyState
              title="Select a judgment"
              description="Choose a processed judgment above or open any saved brief from the Summary history section below."
              icon={<BookOpen className="size-5" />}
            />
          ) : (cachedQuery.isLoading || streaming) && !data ? (
            <div className="space-y-3">
              <Card>
                <CardContent className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
                  <span className="flex items-center gap-2">
                    <Spinner className="size-4 text-primary" />
                    {stageMessage || 'Loading case summary...'}
                  </span>
                  {streaming ? (
                    <Button variant="outline" size="sm" onClick={stopStream}>
                      <Square /> Stop
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
              {['sum-sk-1', 'sum-sk-2', 'sum-sk-3'].map((key) => (
                <Skeleton key={key} className="h-28 w-full rounded-xl" />
              ))}
            </div>
          ) : data ? (
            <div className="grid gap-5 xl:grid-cols-[220px_minmax(0,1fr)]">
              <aside className="hidden xl:block">
                <div className="sticky top-20 rounded-xl border border-border bg-card p-3.5">
                  <p className="mb-2 px-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    Brief sections
                  </p>
                  <nav className="space-y-0.5" aria-label="Summary sections">
                    {OUTLINE_SECTIONS.map((sec) => (
                      <a
                        key={sec.id}
                        href={`#${sec.id}`}
                        className="block rounded-md px-2.5 py-1.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {sec.label}
                      </a>
                    ))}
                  </nav>
                </div>
              </aside>

              <div className="min-w-0 space-y-4">
                {streaming ? (
                  <Card className="border-primary/30 bg-accent/40">
                    <CardContent className="flex items-center gap-2 py-2.5 text-[12.5px] text-foreground">
                      <Spinner className="size-3.5 text-primary" /> {stageMessage || 'Updating case summary...'}
                    </CardContent>
                  </Card>
                ) : null}

                <Card>
                  <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>Case overview</CardTitle>
                        {previewingVersionId ? <Badge variant="primary">Viewing saved version</Badge> : null}
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                        {streaming ? 'Preparing summary...' : `Prepared ${formatDate(data.generatedAt)}`}
                      </p>
                    </div>
                    <Badge variant="outline">{data.legalIssues.length} issues</Badge>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div id="sum-overview" className="scroll-mt-20">
                      <AnswerMarkdown
                        content={data.caseOverview || (streaming ? 'Drafting overview...' : 'Not recorded')}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </div>

                    <div id="sum-parties" className="grid scroll-mt-20 gap-3 sm:grid-cols-2">
                      <SummarySectionCard title="Parties">
                        <AnswerMarkdown
                          content={data.parties || (streaming ? '...' : 'Not recorded')}
                          citations={data.citations}
                          onCitationClick={(citation) => openCitation(navigate, citation)}
                        />
                      </SummarySectionCard>
                      <SummarySectionCard title="Provisions">
                        <AnswerMarkdown
                          content={
                            data.provisions.length
                              ? data.provisions.join('; ')
                              : streaming
                                ? '...'
                                : 'None identified'
                          }
                          citations={data.citations}
                          onCitationClick={(citation) => openCitation(navigate, citation)}
                        />
                      </SummarySectionCard>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <SummarySectionCard id="sum-facts" title="Background & facts">
                        <AnswerMarkdown
                          content={data.facts || (streaming ? '...' : 'Not recorded')}
                          citations={data.citations}
                          onCitationClick={(citation) => openCitation(navigate, citation)}
                        />
                      </SummarySectionCard>
                      <SummarySectionCard id="sum-arguments" title="Arguments">
                        <AnswerMarkdown
                          content={data.arguments || (streaming ? '...' : 'Not recorded')}
                          citations={data.citations}
                          onCitationClick={(citation) => openCitation(navigate, citation)}
                        />
                      </SummarySectionCard>
                    </div>

                    <SummarySectionCard id="sum-issues" title="Legal issues">
                      {data.legalIssues.length ? (
                        <ul className="list-disc space-y-1.5 pl-4">
                          {data.legalIssues.map((issue, idx) => (
                            <li key={`${issue.slice(0, 24)}-${idx}`}>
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
                    </SummarySectionCard>

                    <SummarySectionCard id="sum-reasoning" title="Court's reasoning">
                      <AnswerMarkdown
                        content={data.reasoning || (streaming ? '...' : 'Not recorded')}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummarySectionCard>

                    <SummarySectionCard id="sum-decision" title="Final decision">
                      <AnswerMarkdown
                        content={data.decision || (streaming ? '...' : 'Not recorded')}
                        citations={data.citations}
                        onCitationClick={(citation) => openCitation(navigate, citation)}
                      />
                    </SummarySectionCard>

                    {data.observations.length ? (
                      <SummarySectionCard id="sum-observations" title="Important observations">
                        <ul className="list-disc space-y-1.5 pl-4">
                          {data.observations.map((observation, idx) => (
                            <li key={`${observation.slice(0, 24)}-${idx}`}>
                              <AnswerMarkdown
                                content={observation}
                                citations={data.citations}
                                onCitationClick={(citation) => openCitation(navigate, citation)}
                              />
                            </li>
                          ))}
                        </ul>
                      </SummarySectionCard>
                    ) : null}

                    {!streaming ? (
                      <div id="sum-citations" className="scroll-mt-20">
                        <CitationList
                          citations={data.citations.map((citation) => ({
                            ...citation,
                            documentTitle: citation.documentTitle ?? 'This judgment',
                          }))}
                        />
                      </div>
                    ) : null}
                  </CardContent>
                </Card>

                <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <ShieldCheck className="size-3.5 text-emerald-600" />
                  Generated content is a research aid. Always verify the cited page before relying on it.
                </p>
              </div>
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
