import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppLayout } from '../layout/AppLayout';

const logoutMock = vi.fn();

vi.mock('@/contexts/auth', () => ({
  useAuth: () => ({
    user: {
      id: 'u1',
      email: 'counsel@example.com',
      fullName: 'Adv. Counsel',
      role: 'USER',
      emailVerified: true,
    },
    logout: logoutMock,
  }),
  useIsAdmin: () => false,
}));

vi.mock('@/contexts/theme', () => ({
  useTheme: () => ({ theme: 'dark', toggle: vi.fn() }),
}));

vi.mock('@/lib/api', () => ({
  api: vi.fn().mockResolvedValue({ unread: 0 }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  logoutMock.mockResolvedValue(undefined);
});

describe('AppLayout sidebar footer', () => {
  it('removes the verified citations sidebar card and renders a working Log out button', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route index element={<div>Dashboard Content</div>} />
            </Route>
            <Route path="/auth/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.queryByText('Verified citations')).not.toBeInTheDocument();
    expect(screen.queryByText('Answers backed by your judgments')).not.toBeInTheDocument();
    expect(screen.getByText('Signed in as counsel@example.com')).toBeInTheDocument();

    const logoutButton = screen.getByRole('button', { name: 'Log out' });
    await user.click(logoutButton);

    await waitFor(() => {
      expect(logoutMock).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Login Page')).toBeInTheDocument();
  });
});
