import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ComparePage, SummaryPage } from '../AnalysisPages';

const apiMock = vi.fn();
const streamApiMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
  streamApi: (...args: unknown[]) => streamApiMock(...args),
}));

vi.mock('@/lib/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
  quantity: (count: number, singular: string, plural = `${singular}s`) =>
    `${count} ${count === 1 ? singular : plural}`,
}));

const DOC_A = 'aaaa1111-1111-4111-8111-111111111111';
const DOC_B = 'bbbb2222-2222-4222-8222-222222222222';
const COMP_1 = 'cccc3333-3333-4333-8333-333333333333';

const HISTORY_ITEM = {
  id: COMP_1,
  title: 'Aarav Mehta v. State vs Priya Nair v. Union',
  focus: 'anticipatory bail',
  documentIds: [DOC_A, DOC_B],
  documentTitles: ['Aarav Mehta v. State', 'Priya Nair v. Union'],
  caseCount: 2,
  similarityCount: 1,
  differenceCount: 1,
  conflictCount: 0,
  citationCount: 2,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
};

const COMP_DETAIL = {
  id: COMP_1,
  title: HISTORY_ITEM.title,
  focus: HISTORY_ITEM.focus,
  documentIds: [DOC_A, DOC_B],
  documentTitles: HISTORY_ITEM.documentTitles,
  availableDocumentIds: [DOC_A, DOC_B],
  comparison: {
    cases: [
      {
        documentId: DOC_A,
        title: 'Aarav Mehta v. State',
        facts: 'Facts from Aarav Mehta [1]',
        legalIssues: ['Anticipatory bail'],
        arguments: 'Doc A arguments',
        reasoning: 'Doc A reasoning',
        provisions: ['Section 438 CrPC'],
        decision: 'Allowed',
      },
      {
        documentId: DOC_B,
        title: 'Priya Nair v. Union',
        facts: 'Facts from Priya Nair [2]',
        legalIssues: ['Commercial bail dispute'],
        arguments: 'Doc B arguments',
        reasoning: 'Doc B reasoning',
        provisions: ['Section 420 IPC'],
        decision: 'Dismissed',
      },
    ],
    similarities: ['Both cases assess documentary cooperation.'],
    differences: ['Relief was granted in Aarav Mehta only.'],
    conflicts: [],
    conclusion: 'Stage of investigation proved decisive.',
  },
  citations: [
    {
      chunkId: 'chunk-1',
      documentId: DOC_A,
      documentTitle: 'Aarav Mehta v. State',
      pageNumber: 2,
      paragraphNumber: 4,
      excerpt: 'Cooperation established.',
      verified: true,
      rank: 1,
    },
    {
      chunkId: 'chunk-2',
      documentId: DOC_B,
      documentTitle: 'Priya Nair v. Union',
      pageNumber: 3,
      paragraphNumber: 1,
      excerpt: 'Custodial interrogation sought.',
      verified: true,
      rank: 2,
    },
  ],
  insufficientEvidence: false,
  generatedAt: '2026-12-05T10:00:00.000Z',
};

function renderCompare(initialEntry = '/analysis/compare') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/analysis/compare" element={<ComparePage />} />
          <Route path="/analysis/summary" element={<SummaryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
    if (path.startsWith('/documents?')) {
      return {
        items: [
          {
            id: DOC_A,
            title: 'Aarav Mehta v. State',
            originalFileName: 'aarav.pdf',
            fileSize: 1024,
            mimeType: 'application/pdf',
            pageCount: 3,
            status: 'PROCESSED',
            processingError: null,
            summary: null,
            keyIssues: [],
            decision: null,
            uploadedAt: '2026-12-05T08:00:00.000Z',
            processedAt: '2026-12-05T08:05:00.000Z',
            archivedAt: null,
            duplicateOfId: null,
            metadata: null,
            case: null,
            tags: [],
            latestJob: null,
            chunkCount: 3,
            pageTextCount: 3,
          },
          {
            id: DOC_B,
            title: 'Priya Nair v. Union',
            originalFileName: 'priya.pdf',
            fileSize: 1024,
            mimeType: 'application/pdf',
            pageCount: 3,
            status: 'PROCESSED',
            processingError: null,
            summary: null,
            keyIssues: [],
            decision: null,
            uploadedAt: '2026-12-05T08:00:00.000Z',
            processedAt: '2026-12-05T08:05:00.000Z',
            archivedAt: null,
            duplicateOfId: null,
            metadata: null,
            case: null,
            tags: [],
            latestJob: null,
            chunkCount: 3,
            pageTextCount: 3,
          },
        ],
        pagination: { total: 2, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false },
      };
    }
    if (path.startsWith('/analysis/comparisons?')) {
      return {
        items: [HISTORY_ITEM],
        pagination: { total: 1, page: 1, limit: 10, totalPages: 1, hasNext: false, hasPrev: false },
      };
    }
    if (path === `/analysis/comparisons/${COMP_1}` && !options?.method) {
      return COMP_DETAIL;
    }
    if (path === `/analysis/comparisons/${COMP_1}` && options?.method === 'DELETE') {
      return undefined;
    }
    if (path.startsWith('/analysis/summaries?')) {
      return {
        items: [
          {
            id: 'sum-1',
            documentId: DOC_A,
            documentTitle: 'Aarav Mehta v. State',
            court: 'Supreme Court of India',
            caseNumber: 'CrlA 1/2026',
            decisionDate: null,
            version: 2,
            versionCount: 2,
            overviewPreview: 'Bail appeal overview.',
            decisionPreview: 'Allowed.',
            issueCount: 1,
            citationCount: 1,
            provider: 'openrouter',
            model: 'test-model',
            totalTokens: 120,
            createdAt: '2026-12-05T10:00:00.000Z',
          },
        ],
        pagination: { total: 1, page: 1, limit: 10, totalPages: 1, hasNext: false, hasPrev: false },
      };
    }
    if (path === `/analysis/summary/${DOC_A}?cacheOnly=true`) {
      return {
        exists: true,
        summary: {
          caseOverview: 'Cached DB overview.',
          parties: 'Aarav Mehta v. State',
          facts: 'Cooperated cleanly.',
          legalIssues: ['Anticipatory bail'],
          arguments: 'Defense argued parity.',
          provisions: ['Section 438 CrPC'],
          reasoning: 'Documents seized.',
          decision: 'Allowed',
          observations: [],
          citations: [],
          insufficientEvidence: false,
          generatedAt: '2026-12-05T10:00:00.000Z',
          cached: true,
          version: 2,
          versionCount: 2,
          provider: 'openrouter',
          model: 'test-model',
        },
      };
    }
    if (path === `/analysis/summaries/${DOC_A}`) {
      return {
        documentId: DOC_A,
        documentTitle: 'Aarav Mehta v. State',
        versions: [
          {
            id: 'ver-2',
            version: 2,
            isActive: true,
            summary: {
              caseOverview: 'Cached DB overview.',
              parties: 'Aarav Mehta v. State',
              facts: 'Cooperated cleanly.',
              legalIssues: ['Anticipatory bail'],
              arguments: 'Defense argued parity.',
              provisions: ['Section 438 CrPC'],
              reasoning: 'Documents seized.',
              decision: 'Allowed',
              observations: [],
              citations: [],
              insufficientEvidence: false,
              generatedAt: '2026-12-05T10:00:00.000Z',
            },
            citations: [],
            provider: 'openrouter',
            model: 'test-model',
            totalTokens: 120,
            createdAt: '2026-12-05T10:00:00.000Z',
          },
        ],
      };
    }
    if (path === '/analysis/compare/manual' && options?.method === 'POST') {
      return {
        mode: 'manual',
        documentIds: [DOC_A, DOC_B],
        documentTitles: ['Aarav Mehta v. State', 'Priya Nair v. Union'],
        missingSummaryDocumentIds: [],
        savedAiComparisonId: COMP_1,
        cases: [
          {
            documentId: DOC_A,
            title: 'Aarav Mehta v. State',
            pageCount: 3,
            court: 'Supreme Court of India',
            caseNumber: 'CrlA 1/2026',
            decisionDate: '2026-01-10T00:00:00.000Z',
            judges: ['Justice A. Sharma'],
            parties: 'Aarav Mehta v. State',
            acts: ['Code of Criminal Procedure, 1973'],
            sections: ['Section 438 CrPC'],
            keywords: ['bail'],
            hasSummary: true,
            summaryVersion: 2,
            summaryProvider: 'openrouter',
            summaryModel: 'test-model',
            caseOverview: 'Anticipatory bail granted.',
            facts: 'Facts from Aarav Mehta',
            legalIssues: ['Anticipatory bail'],
            arguments: 'Doc A arguments',
            provisions: ['Section 438 CrPC'],
            reasoning: 'Doc A reasoning',
            decision: 'Allowed',
            observations: [],
            citations: [],
            entityCount: 4,
            timelineCount: 2,
          },
          {
            documentId: DOC_B,
            title: 'Priya Nair v. Union',
            pageCount: 3,
            court: 'High Court of Kerala',
            caseNumber: 'WP 2/2026',
            decisionDate: '2026-02-12T00:00:00.000Z',
            judges: ['Justice B. Menon'],
            parties: 'Priya Nair v. Union',
            acts: ['Code of Criminal Procedure, 1973'],
            sections: ['Section 438 CrPC'],
            keywords: ['bail'],
            hasSummary: true,
            summaryVersion: 1,
            summaryProvider: 'openrouter',
            summaryModel: 'test-model',
            caseOverview: 'Commercial dispute overview.',
            facts: 'Facts from Priya Nair',
            legalIssues: ['Commercial bail dispute'],
            arguments: 'Doc B arguments',
            provisions: ['Section 438 CrPC'],
            reasoning: 'Doc B reasoning',
            decision: 'Dismissed',
            observations: [],
            citations: [],
            entityCount: 2,
            timelineCount: 1,
          },
        ],
        overlaps: {
          sharedProvisions: [
            {
              label: 'Section 438 CrPC',
              documentIds: [DOC_A, DOC_B],
              documentTitles: ['Aarav Mehta v. State', 'Priya Nair v. Union'],
            },
          ],
          sharedJudges: [],
          sharedKeywords: [],
        },
        generatedAt: '2026-12-06T09:00:00.000Z',
      };
    }
    throw new Error(`Unhandled api mock path: ${path}`);
  });
});

describe('ComparePage comparison history', () => {
  it('displays saved comparisons on load and opens a saved comparison when clicked', async () => {
    const user = userEvent.setup();
    renderCompare();

    expect(await screen.findByRole('button', { name: 'Open' }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getAllByText('Aarav Mehta v. State vs Priya Nair v. Union').length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole('button', { name: 'Open' }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(`/analysis/comparisons/${COMP_1}`);
    });
    expect(await screen.findByText('Side-by-side', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByDisplayValue('anticipatory bail')).toBeInTheDocument();
    expect(screen.getByText('Both cases assess documentary cooperation.')).toBeInTheDocument();
  });

  it('restores a saved comparison directly when loaded with ?comparisonId in the URL', async () => {
    renderCompare(`/analysis/compare?comparisonId=${COMP_1}`);

    expect(await screen.findByText('Side-by-side', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText('Stage of investigation proved decisive.')).toBeInTheDocument();
  });

  it('confirms and deletes a saved comparison from history', async () => {
    const user = userEvent.setup();
    renderCompare();

    const deleteButtons = await screen.findAllByRole(
      'button',
      { name: `Delete comparison ${HISTORY_ITEM.title}` },
      { timeout: 4000 },
    );
    await user.click(deleteButtons[0]!);

    expect(await screen.findByText('Delete comparison from history?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete comparison' }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(`/analysis/comparisons/${COMP_1}`, { method: 'DELETE' });
    });
  });

  it('keeps Comparison History visible when viewing a comparison, preserves it if Re-compare fails, and sends refresh=true', async () => {
    const user = userEvent.setup();
    streamApiMock.mockImplementation(async (_path: string, _body: unknown, handlers: { onError?: (msg: string) => void }) => {
      handlers.onError?.('Model error');
    });

    renderCompare(`/analysis/compare?comparisonId=${COMP_1}`);

    expect(await screen.findByText('Side-by-side', undefined, { timeout: 4000 })).toBeInTheDocument();
    // Persistent Comparison History section stays visible below active comparison
    expect(screen.getAllByText('Comparison history').length).toBeGreaterThanOrEqual(1);

    const recompareButtons = screen.getAllByRole('button', { name: /Refresh comparison|Refresh/i });
    await user.click(recompareButtons[0]!);

    await waitFor(() => {
      expect(streamApiMock).toHaveBeenCalledWith(
        '/analysis/compare/stream',
        expect.objectContaining({ documentIds: [DOC_A, DOC_B], refresh: true }),
        expect.any(Object),
        expect.any(AbortSignal),
      );
    });

    // Existing saved comparison must remain displayed even when refresh fails
    expect(screen.getByText('Side-by-side')).toBeInTheDocument();
    expect(screen.getByText('Comparison failed')).toBeInTheDocument();
  });

  it('displays clean side-by-side controls without Ready/Live/token jargon and loads manual matrix', async () => {
    const user = userEvent.setup();
    renderCompare();

    expect(await screen.findByRole('button', { name: 'Compare side by side' }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Detailed comparison' })).toBeInTheDocument();
    expect(screen.queryByText('Ready')).not.toBeInTheDocument();
    expect(screen.queryByText('Live')).not.toBeInTheDocument();

    const quickButton = await screen.findByRole('button', { name: /Compare all 2 side by side/i });
    await user.click(quickButton);

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/analysis/compare/manual', {
        method: 'POST',
        json: { documentIds: [DOC_A, DOC_B] },
      });
    });
    expect(streamApiMock).not.toHaveBeenCalled();
    expect(await screen.findByText('Side-by-side comparison')).toBeInTheDocument();
    expect(screen.queryByText('0 AI tokens')).not.toBeInTheDocument();
    expect(screen.queryByText('From database')).not.toBeInTheDocument();
    expect(screen.getByText('Section 438 CrPC (2/2)')).toBeInTheDocument();
  });

  it('keeps independent Comparison uploads separate from From library judgments', async () => {
    const user = userEvent.setup();
    apiMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/documents?') && path.includes('scope=COMPARISON')) {
        return {
          items: [
            {
              id: DOC_A,
              title: 'Rohan Deshmukh v. State of Karnataka',
              originalFileName: 'rohan.pdf',
              fileSize: 1024,
              mimeType: 'application/pdf',
              pageCount: 3,
              status: 'PROCESSED',
              scope: 'COMPARISON',
              processingError: null,
              summary: null,
              keyIssues: [],
              decision: null,
              uploadedAt: '2026-12-05T08:00:00.000Z',
              processedAt: '2026-12-05T08:05:00.000Z',
              archivedAt: null,
              duplicateOfId: null,
              metadata: null,
              case: null,
              tags: [],
              latestJob: null,
              chunkCount: 3,
              pageTextCount: 3,
            },
          ],
          pagination: { total: 1, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false },
        };
      }
      if (path.startsWith('/documents?') && path.includes('scope=LIBRARY')) {
        return {
          items: [
            {
              id: DOC_B,
              title: 'State v. Independent Library Matter',
              originalFileName: 'library.pdf',
              fileSize: 1024,
              mimeType: 'application/pdf',
              pageCount: 4,
              status: 'PROCESSED',
              scope: 'LIBRARY',
              processingError: null,
              summary: null,
              keyIssues: [],
              decision: null,
              uploadedAt: '2026-12-05T08:00:00.000Z',
              processedAt: '2026-12-05T08:05:00.000Z',
              archivedAt: null,
              duplicateOfId: null,
              metadata: null,
              case: null,
              tags: [],
              latestJob: null,
              chunkCount: 4,
              pageTextCount: 4,
            },
          ],
          pagination: { total: 1, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false },
        };
      }
      if (path.startsWith('/analysis/comparisons?')) {
        return {
          items: [],
          pagination: { total: 0, page: 1, limit: 10, totalPages: 0, hasNext: false, hasPrev: false },
        };
      }
      throw new Error(`Unhandled api mock path: ${path}`);
    });

    renderCompare();

    expect(await screen.findByRole('button', { name: 'Upload PDFs for comparison' }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Comparison uploads (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'From library (1)' })).toBeInTheDocument();
    expect(screen.getByText('Rohan Deshmukh v. State of Karnataka')).toBeInTheDocument();
    expect(screen.queryByText('State v. Independent Library Matter')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'From library (1)' }));
    expect(await screen.findByText('State v. Independent Library Matter')).toBeInTheDocument();
    expect(screen.queryByText('Rohan Deshmukh v. State of Karnataka')).not.toBeInTheDocument();
  });
});

describe('SummaryPage cached DB load, history, and non-vanishing regeneration', () => {
  it('loads cached summary cleanly without technical badges and preserves it on refresh failure', async () => {
    const user = userEvent.setup();
    streamApiMock.mockImplementation(async (_path: string, _body: unknown, handlers: { onError?: (msg: string) => void }) => {
      handlers.onError?.('Temporary AI outage');
    });

    renderCompare(`/analysis/summary?documentId=${DOC_A}`);

    expect((await screen.findAllByText('Cached DB overview.', undefined, { timeout: 4000 })).length).toBeGreaterThanOrEqual(1);
    expect(streamApiMock).not.toHaveBeenCalled();
    expect(screen.getByText('Previous versions')).toBeInTheDocument();
    expect(screen.getByText('Summary history')).toBeInTheDocument();
    expect(screen.getAllByText('Version 2').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('From database')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Refresh summary/i }));
    await waitFor(() => {
      expect(streamApiMock).toHaveBeenCalledWith(
        '/analysis/summary/stream',
        { documentId: DOC_A, refresh: true },
        expect.any(Object),
        expect.any(AbortSignal),
      );
    });
    expect(screen.getAllByText('Cached DB overview.').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Summary generation failed')).toBeInTheDocument();
  });
});
