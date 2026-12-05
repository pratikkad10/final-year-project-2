import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RequireAuth } from '../RequireAuth';
import { VerifyEmailPage, VerifyPendingPage } from '@/pages/auth/AuthPages';

const useAuthMock = vi.fn();
const apiMock = vi.fn();

vi.mock('@/contexts/auth', () => ({
  useAuth: () => useAuthMock(),
  useIsAdmin: () => false,
}));

vi.mock('@/lib/api', () => ({
  api: (...args: unknown[]) => apiMock(...args),
  refreshSession: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Email verification gate and routes', () => {
  it('redirects unverified signed-in users away from the dashboard to /auth/verify-pending', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'u1', email: 'unverified@example.com', fullName: 'Unverified User', emailVerified: false, role: 'USER' },
      loading: false,
      refreshUser: vi.fn(),
      logout: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route index element={<div>Protected Dashboard</div>} />
          </Route>
          <Route path="/auth/verify-pending" element={<VerifyPendingPage />} />
          <Route path="/auth/login" element={<div>Login Screen</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Protected Dashboard')).not.toBeInTheDocument();
    expect(screen.getByText('Verify your email address')).toBeInTheDocument();
    expect(screen.getByText('unverified@example.com')).toBeInTheDocument();
  });

  it('allows verified users into the dashboard', () => {
    useAuthMock.mockReturnValue({
      user: { id: 'u1', email: 'verified@example.com', fullName: 'Verified User', emailVerified: true, role: 'USER' },
      loading: false,
      refreshUser: vi.fn(),
      logout: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route index element={<div>Protected Dashboard</div>} />
          </Route>
          <Route path="/auth/verify-pending" element={<VerifyPendingPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Protected Dashboard')).toBeInTheDocument();
  });

  it('verifies tokens cleanly on both /verify-email and /auth/verify-email routes', async () => {
    const refreshUser = vi.fn().mockResolvedValue(undefined);
    useAuthMock.mockReturnValue({
      user: { id: 'u1', email: 'counsel@example.com', fullName: 'Counsel', emailVerified: false, role: 'USER' },
      loading: false,
      refreshUser,
      logout: vi.fn(),
    });
    apiMock.mockResolvedValue({ email: 'counsel@example.com', alreadyVerified: false });

    render(
      <MemoryRouter initialEntries={['/verify-email?token=sample-token-123']}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/auth/verify-email', {
        method: 'POST',
        json: { token: 'sample-token-123' },
        auth: false,
      });
    });
    expect(await screen.findByText('Email verified')).toBeInTheDocument();
    expect(refreshUser).toHaveBeenCalled();
  });
});
