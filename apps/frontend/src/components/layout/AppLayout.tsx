import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  ChevronRight,
  Columns3,
  FolderKanban,
  History,
  LayoutDashboard,
  Library,
  LogOut,
  type LucideIcon,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Scale,
  Search,
  Settings,
  Shield,
  StickyNote,
  Sun,
  Tags,
  Upload,
  UserRound,
  X,
  GitCompareArrows,
  Users,
  Clock3,
  ListChecks,
} from 'lucide-react';
import { api } from '@/lib/api';
import { cn, initials, titleCase } from '@/lib/utils';
import { useAuth, useIsAdmin } from '@/contexts/auth';
import { useTheme } from '@/contexts/theme';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/overlays';

interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
  adminOnly?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  { label: 'Overview', items: [{ label: 'Dashboard', to: '/', icon: LayoutDashboard, end: true }] },
  {
    label: 'Judgment Library',
    items: [
      { label: 'All Judgments', to: '/judgments', icon: Library, end: true },
      { label: 'Upload Judgment', to: '/judgments/upload', icon: Upload },
      { label: 'Collections', to: '/judgments/collections', icon: FolderKanban },
      { label: 'Processing Status', to: '/judgments/processing', icon: ListChecks },
    ],
  },
  {
    label: 'Legal Research',
    items: [
      { label: 'Smart Search', to: '/search', icon: Search, end: true },
      { label: 'Advanced Search', to: '/search/advanced', icon: Tags },
      { label: 'Research History', to: '/search/history', icon: History },
    ],
  },
  {
    label: 'Research Assistant',
    items: [
      { label: 'New Conversation', to: '/assistant/new', icon: Plus },
      { label: 'Chat History', to: '/assistant', icon: MessageSquare, end: true },
    ],
  },
  {
    label: 'Analysis',
    items: [
      { label: 'Judgment Summary', to: '/analysis/summary', icon: BookOpen },
      { label: 'Judgment Comparison', to: '/analysis/compare', icon: GitCompareArrows },
      { label: 'Legal Entities', to: '/analysis/entities', icon: Users },
      { label: 'Legal Timeline', to: '/analysis/timeline', icon: Clock3 },
    ],
  },
  {
    label: 'Research Workspace',
    items: [
      { label: 'Projects', to: '/workspace/projects', icon: Columns3, end: true },
      { label: 'Saved Citations', to: '/workspace/citations', icon: Scale },
      { label: 'Research Notes', to: '/workspace/notes', icon: StickyNote },
    ],
  },
  {
    label: 'Account',
    items: [
      { label: 'Notifications', to: '/notifications', icon: Bell },
      { label: 'Settings', to: '/settings', icon: Settings },
      { label: 'Admin Panel', to: '/admin', icon: Shield, adminOnly: true },
    ],
  },
];

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const isAdmin = useIsAdmin();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Scale className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold leading-tight">Legal Research</p>
          <p className="truncate text-[10px] uppercase tracking-wider text-muted-foreground">India | Judgments</p>
        </div>
      </div>
      <nav className="scrollbar-thin flex-1 overflow-y-auto px-2 py-3" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => !item.adminOnly || isAdmin);
          if (items.length === 0) return null;
          return (
            <div key={group.label} className="mb-4">
              <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        cn(
                          'group flex items-center gap-2 rounded px-2 py-[7px] text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
                          isActive && 'bg-accent font-medium text-accent-foreground hover:bg-accent hover:text-accent-foreground',
                        )
                      }
                    >
                      <item.icon className="size-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
      <div className="space-y-2 border-t border-border p-3">
        {user ? (
          <p className="truncate px-1 text-[10.5px] text-muted-foreground" title={user.email}>
            Signed in as {user.email}
          </p>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start gap-2 text-muted-foreground hover:border-destructive/40 hover:text-destructive"
          onClick={() => {
            onNavigate?.();
            void logout().then(() => navigate('/auth/login'));
          }}
        >
          <LogOut className="size-4 shrink-0" />
          <span>Log out</span>
        </Button>
      </div>
    </div>
  );
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const isAdmin = useIsAdmin();

  const { data: unread } = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api<{ unread: number }>('/notifications/unread-count'),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
    setSearchQuery('');
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-background">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[236px] border-r border-border bg-card lg:block">
        <SidebarContent />
      </aside>

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent className="left-0 top-0 h-full max-h-full w-[260px] max-w-[80vw] translate-x-0 translate-y-0 rounded-none border-y-0 border-l-0 p-0 sm:w-[280px]">
          <div className="h-full">
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="absolute right-2 top-3 rounded p-1 text-muted-foreground hover:bg-muted"
            aria-label="Close navigation"
          >
            <X className="size-4" />
          </button>
        </DialogContent>
      </Dialog>

      <div className="min-w-0 lg:pl-[236px]">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-background/90 px-3 backdrop-blur lg:px-6">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <PanelLeft />
          </Button>

          <form onSubmit={submitSearch} className="relative hidden max-w-sm flex-1 sm:block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search judgments, provisions, or phrases"
              className="h-8 w-full rounded-md border border-border bg-card pl-8 pr-3 text-[13px] placeholder:text-muted-foreground focus-visible:border-primary"
              aria-label="Global legal search"
            />
          </form>

          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" onClick={toggle} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
              {theme === 'dark' ? <Sun /> : <Moon />}
            </Button>
            <Button variant="ghost" size="icon-sm" className="relative" onClick={() => navigate('/notifications')} aria-label="Notifications">
              <Bell />
              {unread && unread.unread > 0 ? (
                <span className="absolute right-1 top-1 flex size-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-white">
                  {unread.unread > 9 ? '9+' : unread.unread}
                </span>
              ) : null}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="ml-1 flex items-center gap-2 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-2 hover:bg-muted"
                >
                  <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                    {initials(user?.fullName ?? 'U')}
                  </span>
                  <span className="hidden max-w-[130px] truncate text-[12px] font-medium sm:block">{user?.fullName}</span>
                  <ChevronRight className="hidden size-3 rotate-90 text-muted-foreground sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>
                  {user?.fullName}
                  <span className="ml-2 rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {titleCase(user?.role ?? '')}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate('/settings')}>
                  <UserRound /> Profile & settings
                </DropdownMenuItem>
                {isAdmin ? (
                  <DropdownMenuItem onSelect={() => navigate('/admin')}>
                    <Shield /> Admin panel
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => navigate('/workspace/projects')}>
                  <Columns3 /> Research workspace
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  destructive
                  onSelect={() => {
                    void logout().then(() => navigate('/auth/login'));
                  }}
                >
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {!user?.emailVerified ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12px] text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
            <MoreHorizontal className="size-4" />
            <span>Your email address is not verified yet.</span>
            <Link to="/settings" className="font-medium underline underline-offset-2">
              Resend verification email
            </Link>
          </div>
        ) : null}

        <main className="mx-auto w-full min-w-0 max-w-[1440px] px-4 py-5 lg:px-7 lg:py-7">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
