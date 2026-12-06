import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Alert, Badge, StatusBadge } from '../ui/card';
import { NotificationsPage } from '@/pages/NotificationsPage';

const apiMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Badge and StatusBadge styling and labels', () => {
  it('renders monochrome architectural badges cleanly and hides PROCESSED Ready clutter by default', () => {
    const { container } = render(
      <div>
        <Badge variant="success" dot>
          Completed
        </Badge>
        <StatusBadge status="PROCESSED" />
        <StatusBadge status="PROCESSING" />
      </div>,
    );

    const completed = screen.getByText('Completed');
    expect(completed.className).toContain('rounded');
    expect(completed.className).not.toContain('rounded-full');
    expect(completed.className).not.toContain('bg-emerald-');

    expect(screen.queryByText('Ready')).not.toBeInTheDocument();
    const preparing = screen.getByText('Preparing');
    expect(preparing.className).toContain('rounded');
    expect(preparing.className).not.toContain('bg-emerald-');
    expect(container.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(2);
  });

  it('renders Alerts as neutral left-accented callouts rather than saturated box slabs', () => {
    render(
      <Alert variant="warning" title="No relevant judgment evidence found">
        Outside judgment scope.
      </Alert>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.className).toContain('border-l-amber-500');
    expect(alert.className).not.toContain('bg-amber-950');
  });

  it('renders human-readable notification labels on NotificationsPage instead of raw uppercase enums', async () => {
    apiMock.mockResolvedValue({
      items: [
        {
          id: 'n1',
          type: 'SUCCESS',
          title: 'Document processed',
          body: 'Judgment is ready for research.',
          link: '/judgments/doc-1',
          readAt: null,
          createdAt: '2026-12-05T10:00:00.000Z',
        },
        {
          id: 'n2',
          type: 'WARNING',
          title: 'Scanned PDF detected',
          body: 'Upload text PDF.',
          link: null,
          readAt: '2026-12-05T11:00:00.000Z',
          createdAt: '2026-12-05T09:00:00.000Z',
        },
      ],
      pagination: { total: 2, page: 1, limit: 30, totalPages: 1, hasNext: false, hasPrev: false },
      unread: 1,
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <NotificationsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Completed')).toBeInTheDocument();
    expect(screen.getByText('Attention')).toBeInTheDocument();
    expect(screen.queryByText('SUCCESS')).not.toBeInTheDocument();
    expect(screen.queryByText('WARNING')).not.toBeInTheDocument();
  });
});
