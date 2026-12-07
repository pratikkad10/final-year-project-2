import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/auth';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { TooltipProvider } from '@/components/ui/overlays';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

const SIDEBAR_STORAGE_KEY = 'lra-sidebar-collapsed';

function readInitialCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function AppLayout() {
  const { user } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);

  const { data: unread } = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        /* ignore storage restrictions */
      }
      return next;
    });
  };

  const unreadCount = unread?.unread ?? 0;

  return (
    <TooltipProvider>
      <div className="min-h-screen overflow-x-clip bg-background">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden border-r border-border/80 bg-card transition-[width] duration-200 lg:block',
          collapsed ? 'w-[68px]' : 'w-[248px]',
        )}
      >
        <Sidebar collapsed={collapsed} unreadNotifications={unreadCount} />
      </aside>

      <Drawer open={mobileOpen} onOpenChange={setMobileOpen}>
        <DrawerContent side="left" className="w-[268px] max-w-[82vw] p-0">
          <Sidebar unreadNotifications={unreadCount} onNavigate={() => setMobileOpen(false)} />
        </DrawerContent>
      </Drawer>

      <div className={cn('min-w-0 transition-[padding] duration-200', collapsed ? 'lg:pl-[68px]' : 'lg:pl-[248px]')}>
        <Topbar
          collapsed={collapsed}
          onToggleCollapse={toggleCollapse}
          onOpenMobile={() => setMobileOpen(true)}
          unreadCount={unreadCount}
        />

        {user && !user.emailVerified ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-100 lg:px-8">
            <AlertCircle className="size-4 shrink-0" />
            <span>Your email address is not verified yet.</span>
            <Link to="/settings" className="font-medium underline underline-offset-2">
              Resend verification email
            </Link>
          </div>
        ) : null}

        <main className="mx-auto w-full min-w-0 max-w-[1440px] px-4 py-5 lg:px-8 lg:py-7">
          <Outlet />
        </main>
      </div>
      </div>
    </TooltipProvider>
  );
}
