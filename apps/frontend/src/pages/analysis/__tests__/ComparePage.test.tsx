import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ComparePage } from '../AnalysisPages';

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
});
