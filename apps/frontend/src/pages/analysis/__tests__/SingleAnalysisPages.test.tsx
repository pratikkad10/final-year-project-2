import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { EntitiesPage, TimelinePage } from '../AnalysisPages';

const apiMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
  streamApi: vi.fn(),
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

function makeDoc(id: string, title: string, court: string) {
  return {
    id,
    title,
    originalFileName: `${title}.pdf`,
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
    metadata: {
      court,
      caseNumber: null,
      decisionDate: '2024-03-15T00:00:00.000Z',
      judges: [],
      petitioners: [],
      respondents: [],
      advocates: [],
      acts: [],
      sections: [],
      keywords: [],
      extractedAt: '2026-12-05T08:05:00.000Z',
    },
    case: null,
    tags: [],
    latestJob: null,
    chunkCount: 3,
    pageTextCount: 3,
  };
}

function renderWithRoute(initialEntry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/analysis/entities" element={<EntitiesPage />} />
          <Route path="/analysis/timeline" element={<TimelinePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.mockImplementation(async (path: string) => {
    if (path.startsWith('/documents?')) {
      return {
        items: [
          makeDoc(DOC_A, 'Aarav Mehta v. State of Maharashtra', 'Supreme Court of India'),
          makeDoc(DOC_B, 'Priya Nair v. Union Trading Company', 'High Court of Kerala'),
        ],
        pagination: { total: 2, page: 1, limit: 50, totalPages: 1, hasNext: false, hasPrev: false },
      };
    }
    if (path === `/analysis/entities/${DOC_A}`) {
      return {
        documentId: DOC_A,
        documentTitle: 'Aarav Mehta v. State of Maharashtra',
        entities: [
          { id: 'e1', type: 'COURT', value: 'Supreme Court of India', pageNumber: 1, paragraphNumber: 1, confidence: 0.99 },
          { id: 'e2', type: 'JUDGE', value: 'N. R. Kulkarni', pageNumber: 1, paragraphNumber: 2, confidence: 0.98 },
          { id: 'e3', type: 'SECTION', value: 'Section 438 CrPC', pageNumber: 2, paragraphNumber: 3, confidence: 0.97 },
        ],
        generated: true,
      };
    }
    if (path === `/analysis/entities/${DOC_B}`) {
      return {
        documentId: DOC_B,
        documentTitle: 'Priya Nair v. Union Trading Company',
        entities: [
          { id: 'e4', type: 'COURT', value: 'High Court of Kerala', pageNumber: 1, paragraphNumber: 1, confidence: 0.99 },
        ],
        generated: true,
      };
    }
    if (path.startsWith('/analysis/precedents/')) {
      return {
        documentId: DOC_A,
        documentTitle: 'Aarav Mehta v. State of Maharashtra',
        relationships: [],
      };
    }
    if (path === `/analysis/timeline/${DOC_A}`) {
      return {
        documentId: DOC_A,
        documentTitle: 'Aarav Mehta v. State of Maharashtra',
        events: [
          {
            id: 't1',
            eventDate: '2022-08-10T00:00:00.000Z',
            dateText: '10 August 2022',
            description: 'Appellant resigned from the board of directors.',
            pageNumber: 2,
            sourceExcerpt: 'The appellant tendered his resignation on 10 August 2022.',
          },
        ],
        generated: true,
      };
    }
    throw new Error(`Unhandled mock API path: ${path}`);
  });
});

describe('EntitiesPage and TimelinePage single-select dropdown UI', () => {
  it('uses a single-select dropdown on EntitiesPage and switches judgments in one click', async () => {
    const user = userEvent.setup();
    renderWithRoute('/analysis/entities');

    const combobox = await screen.findByRole('combobox', { name: 'Choose a judgment' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    await user.click(combobox);
    await user.click(await screen.findByRole('option', { name: /Aarav Mehta v\. State of Maharashtra/ }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(`/analysis/entities/${DOC_A}`);
    });
    expect(await screen.findByText('N. R. Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('Section 438 CrPC')).toBeInTheDocument();

    // Switching to another judgment does not require unchecking the previous one
    await user.click(screen.getByRole('combobox', { name: 'Choose a judgment' }));
    await user.click(await screen.findByRole('option', { name: /Priya Nair v\. Union Trading Company/ }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(`/analysis/entities/${DOC_B}`);
    });
    expect(await screen.findByText('High Court of Kerala')).toBeInTheDocument();
  });

  it('uses a single-select dropdown on TimelinePage and renders event excerpt and page citation', async () => {
    const user = userEvent.setup();
    renderWithRoute('/analysis/timeline');

    const combobox = await screen.findByRole('combobox', { name: 'Choose a judgment' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    await user.click(combobox);
    await user.click(await screen.findByRole('option', { name: /Aarav Mehta v\. State of Maharashtra/ }));

    expect(await screen.findByText('Appellant resigned from the board of directors.')).toBeInTheDocument();
    expect(screen.getByText('The appellant tendered his resignation on 10 August 2022.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Page 2/ })).toBeInTheDocument();
  });
});
