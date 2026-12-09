import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from '../DashboardPage';
import { Sidebar } from '@/components/layout/Sidebar';
import { TooltipProvider } from '@/components/ui/overlays';
import type { DashboardData } from '@/types/api';

const apiMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

vi.mock('@/contexts/auth', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      email: 'pratik@example.com',
      fullName: 'pratik kadam',
      role: 'USER',
      status: 'ACTIVE',
      avatarUrl: null,
      emailVerified: true,
      emailVerifiedAt: '2026-12-08T08:00:00.000Z',
      createdAt: '2026-12-01T08:00:00.000Z',
      permissions: [],
      twoFactorEnabled: false,
      hasPassword: true,
      oauthProviders: ['GOOGLE'],
    },
    logout: vi.fn().mockResolvedValue(undefined),
  }),
  useIsAdmin: () => false,
}));

const BASE_DASHBOARD: DashboardData = {
  documents: {
    total: 8,
    processed: 6,
    processing: 2,
    failed: 0,
    ocrRequired: 0,
    archived: 0,
    pending: 0,
    byStatus: { PROCESSED: 6, PROCESSING: 2 },
  },
  research: { queries: 4, chatQuestions: 3, total: 7 },
  storage: { bytesUsed: 204800, documents: 8 },
  usage: { calls: 3 },
  recentDocuments: [
    {
      id: 'doc-1',
      title: 'Rohan Deshmukh v. State of Karnataka',
      status: 'PROCESSED',
      court: 'High Court of Karnataka',
      decisionDate: '2023-09-19T00:00:00.000Z',
      uploadedAt: '2026-12-07T09:00:00.000Z',
      pageCount: 14,
    },
  ],
  projects: [],
  recentActivity: [
    {
      id: 'act-1',
      action: 'documents.uploaded',
      category: 'document_uploaded',
      description: 'Uploaded "Rohan Deshmukh v. State of Karnataka"',
      href: '/judgments/doc-1',
      resourceType: 'document',
      resourceId: 'doc-1',
      createdAt: '2026-12-08T09:10:00.000Z',
    },
    {
      id: 'act-2',
      action: 'documents.processed',
      category: 'judgment_processed',
      description: 'Processed "Rohan Deshmukh v. State of Karnataka"',
      href: '/judgments/doc-1',
      resourceType: 'document',
      resourceId: 'doc-1',
      createdAt: '2026-12-08T09:12:00.000Z',
    },
    {
      id: 'act-3',
      action: 'assistant.question',
      category: 'question_asked',
      description: 'Asked "What standard applies to circumstantial evidence?"',
      href: '/assistant/sess-1',
      resourceType: 'chat_session',
      resourceId: 'sess-1',
      createdAt: '2026-12-08T09:20:00.000Z',
    },
    {
      id: 'act-4',
      action: 'search.performed',
      category: 'search_performed',
      description: 'Searched "anticipatory bail"',
      href: '/search?q=anticipatory%20bail',
      resourceType: 'search_query',
      resourceId: 'search-1',
      createdAt: '2026-12-08T09:25:00.000Z',
    },
  ],
  processingActivity: [],
  ai: { available: true, assistantReady: true, searchReady: true, demoMode: false },
  queue: { ok: true, waiting: 0, active: 0, failed: 0 },
  unreadNotifications: 0,
};

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>{ui}</TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DashboardPage & Sidebar', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-08T14:55:00'));
    apiMock.mockResolvedValue(BASE_DASHBOARD);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('renders human-friendly welcome, library metrics, recent activity, quick actions, recent documents, and projects empty state without Lucide icons', async () => {
    const { container } = renderWithQuery(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Good afternoon, Pratik.' })).toBeInTheDocument();
    });

    expect(
      screen.getByText('Your workspace is ready. Pick up where you left off or start something new.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload Document' })).toHaveAttribute('href', '/judgments/upload');
    expect(screen.getByRole('link', { name: 'Ask a Legal Question' })).toHaveAttribute('href', '/assistant/new');

    expect(screen.getByText('My Document Library')).toBeInTheDocument();
    expect(screen.getByText('Total Documents')).toBeInTheDocument();
    expect(screen.getByText('Ready to Use')).toBeInTheDocument();
    expect(screen.getByText('Processing')).toBeInTheDocument();

    expect(screen.getByText('Recent Activity')).toBeInTheDocument();
    expect(screen.getByText('Uploaded "Rohan Deshmukh v. State of Karnataka"')).toBeInTheDocument();
    expect(screen.getByText('Processed "Rohan Deshmukh v. State of Karnataka"')).toBeInTheDocument();
    expect(screen.getByText('Asked "What standard applies to circumstantial evidence?"')).toBeInTheDocument();
    expect(screen.getByText('Searched "anticipatory bail"')).toBeInTheDocument();

    expect(screen.getByText('Find a Judgment')).toBeInTheDocument();
    expect(screen.getByText('Compare Judgments')).toBeInTheDocument();
    expect(screen.getByText('Upload a Document')).toBeInTheDocument();

    expect(screen.getByText('Recent Documents')).toBeInTheDocument();
    expect(screen.getByText('Rohan Deshmukh v. State of Karnataka')).toBeInTheDocument();
    expect(screen.getByText('High Court of Karnataka')).toBeInTheDocument();
    expect(screen.getByText('Ready to use')).toBeInTheDocument();

    expect(screen.getByText('Keep your legal research organized.')).toBeInTheDocument();
    expect(
      screen.getByText('Create a project to collect judgments, questions, and important findings in one place.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create Your First Project' })).toHaveAttribute(
      'href',
      '/workspace/projects?new=1',
    );

    expect(container.querySelectorAll('svg.lucide')).toHaveLength(0);
  });

  it('renders the simplified sidebar groups without Lucide icons', () => {
    const { container } = renderWithQuery(<Sidebar />);

    expect(screen.getByText('HOME')).toBeInTheDocument();
    expect(screen.getByText('DOCUMENTS')).toBeInTheDocument();
    expect(screen.getByText('RESEARCH')).toBeInTheDocument();
    expect(screen.getByText('AI ASSISTANT')).toBeInTheDocument();
    expect(screen.getByText('WORKSPACE')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All Documents' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload Document' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Collections' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Search Judgments' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Research History' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New Conversation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chat History' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Research Projects' })).toBeInTheDocument();

    expect(screen.queryByText('Processing Status')).not.toBeInTheDocument();
    expect(screen.queryByText('Judgment Summary')).not.toBeInTheDocument();
    expect(container.querySelectorAll('svg')).toHaveLength(0);
  });
});
