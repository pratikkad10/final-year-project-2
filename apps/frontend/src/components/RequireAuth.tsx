import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth, useIsAdmin } from '@/contexts/auth';
import { Spinner } from '@/components/ui/card';

export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Loading your workspace
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  if (!user.emailVerified) {
    return <Navigate to="/auth/verify-pending" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <Outlet />;
}

export function RequireAdmin({ children }: { children: React.ReactNode }) {
  const isAdmin = useIsAdmin();
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}
