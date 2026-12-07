import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  ChevronDown,
  Columns3,
  LogOut,
  Moon,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Shield,
  Sun,
  UserRound,
} from 'lucide-react';
import { api } from '@/lib/api';
import { cn, initials, relativeTime, titleCase } from '@/lib/utils';
import type { NotificationItem } from '@/types/api';
import { useAuth, useIsAdmin } from '@/contexts/auth';
import { useTheme } from '@/contexts/theme';
import { Button } from '@/components/ui/button';
import { SearchField } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@/components/ui/overlays';
import { TOP_SECTIONS } from './nav-config';

interface TopbarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenMobile: () => void;
  unreadCount: number;
}

/** Floating bento topbar with section-switcher pills, global pill search, theme toggle, notifications, and profile pill. */
export function Topbar({ collapsed, onToggleCollapse, onOpenMobile, unreadCount }: TopbarProps) {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const isAdmin = useIsAdmin();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const recentNotifications = useQuery({
    queryKey: ['notifications', 'preview'],
    queryFn: () => api<{ items: NotificationItem[] }>('/notifications?page=1&limit=5'),
    enabled: notifOpen,
    staleTime: 15_000,
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (isTyping) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
    setSearchQuery('');
    setMobileSearchOpen(false);
  };

  return (
    <header className="sticky top-3 z-20 mx-4 mt-3 flex h-14 items-center gap-2.5 rounded-2xl border border-border/80 bg-card/90 px-3 backdrop-blur-md shadow-[0_8px_28px_-16px_rgba(15,23,42,0.09)] dark:shadow-none lg:mx-7 lg:mt-4 lg:rounded-full lg:px-4">
      <Button
        variant="ghost"
        size="icon-pill"
        className="lg:hidden"
        onClick={onOpenMobile}
        aria-label="Open navigation"
      >
        <PanelLeft />
      </Button>

      <Tooltip label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} side="bottom">
        <Button
          variant="ghost"
          size="icon-pill"
          className="hidden text-muted-foreground hover:text-foreground lg:inline-flex"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Button>
      </Tooltip>

      <nav className="hidden items-center gap-0.5 rounded-full bg-muted/65 p-1 xl:flex" aria-label="Workspace sections">
        {TOP_SECTIONS.map((section) => {
          const active =
            section.matchPrefix === '/'
              ? location.pathname === '/'
              : location.pathname.startsWith(section.matchPrefix);
          return (
            <Link
              key={section.to}
              to={section.to}
              className={cn(
                'whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium transition-all duration-150',
                active
                  ? 'bg-primary text-primary-foreground shadow-[0_1px_4px_rgba(17,20,24,0.16)] dark:shadow-none'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {section.label}
            </Link>
          );
        })}
      </nav>

      <form onSubmit={submitSearch} className="hidden min-w-[160px] max-w-md flex-1 sm:block">
        <SearchField
          ref={searchInputRef}
          pill
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search judgments, sections, or phrases..."
          shortcutHint="/"
          className="h-9 text-[12.5px]"
          aria-label="Global legal search"
        />
      </form>

      <div className="ml-auto flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon-pill"
          className="sm:hidden"
          onClick={() => setMobileSearchOpen(true)}
          aria-label="Open search"
        >
          <Search />
        </Button>

        <Button variant="outline" size="pill-sm" className="hidden h-9 gap-1.5 md:inline-flex" asChild>
          <Link to="/judgments/upload">
            <Plus className="size-3.5" />
            <span>Upload</span>
          </Link>
        </Button>

        <Tooltip label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} side="bottom">
          <Button
            variant="ghost"
            size="icon-pill"
            className="border border-border/60 bg-muted/40 hover:bg-muted"
            onClick={toggle}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </Tooltip>

        <DropdownMenu open={notifOpen} onOpenChange={setNotifOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-pill"
              className="relative border border-border/60 bg-muted/40 hover:bg-muted"
              aria-label="Notifications"
            >
              <Bell />
              {unreadCount > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[9px] font-semibold text-[var(--color-brand-lime-foreground)] ring-2 ring-card">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              ) : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-80 p-0">
            <div className="flex items-center justify-between border-b border-border/70 px-3.5 py-2.5">
              <span className="text-[12.5px] font-semibold text-foreground">Notifications</span>
              {unreadCount > 0 ? (
                <span className="rounded-full bg-[var(--color-brand-lime)]/25 px-2 py-0.5 text-[10.5px] font-medium text-foreground">
                  {unreadCount} unread
                </span>
              ) : null}
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-border/70">
              {recentNotifications.isLoading ? (
                <p className="px-3.5 py-5 text-center text-[12px] text-muted-foreground">Loading updates...</p>
              ) : (recentNotifications.data?.items.length ?? 0) === 0 ? (
                <p className="px-3.5 py-6 text-center text-[12px] text-muted-foreground">No notifications yet.</p>
              ) : (
                recentNotifications.data?.items.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    className="flex flex-col items-start gap-0.5 rounded-none px-3.5 py-2.5"
                    onSelect={() => navigate(item.link || '/notifications')}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate text-[12px] font-medium text-foreground">{item.title}</span>
                      {!item.readAt ? <span className="size-1.5 shrink-0 rounded-full bg-[var(--color-brand-sky)]" /> : null}
                    </div>
                    <span className="line-clamp-2 text-[11px] font-normal text-muted-foreground">{item.body}</span>
                    <span className="text-[10px] font-normal text-subtle-foreground">
                      {relativeTime(item.createdAt)}
                    </span>
                  </DropdownMenuItem>
                ))
              )}
            </div>
            <div className="border-t border-border/70 p-1.5">
              <DropdownMenuItem
                className="justify-center text-[12px] font-medium text-[var(--color-link)]"
                onSelect={() => navigate('/notifications')}
              >
                View all notifications
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ml-0.5 flex items-center gap-2 rounded-full border border-border/80 bg-card py-1 pl-1 pr-2.5 transition-colors hover:bg-muted/70"
              aria-label="Account menu"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                {initials(user?.fullName ?? 'U')}
              </span>
              <span className="hidden max-w-[120px] truncate text-[12.5px] font-medium text-foreground sm:block">
                {user?.fullName}
              </span>
              <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56">
            <DropdownMenuLabel>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate normal-case text-[12px] font-semibold text-foreground">{user?.fullName}</span>
                <span className="rounded-full border border-border bg-muted/70 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {titleCase(user?.role ?? '')}
                </span>
              </div>
              {user?.email ? (
                <p className="mt-0.5 truncate normal-case text-[11px] font-normal text-muted-foreground">{user.email}</p>
              ) : null}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate('/settings')}>
              <UserRound /> Profile & settings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/notifications')}>
              <Bell /> Notifications
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/workspace/projects')}>
              <Columns3 /> Research workspace
            </DropdownMenuItem>
            {isAdmin ? (
              <DropdownMenuItem onSelect={() => navigate('/admin')}>
                <Shield /> Admin panel
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              destructive
              onSelect={() => {
                void logout().then(() => navigate('/auth/login'));
              }}
            >
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Dialog open={mobileSearchOpen} onOpenChange={setMobileSearchOpen}>
        <DialogContent className="top-20 translate-y-0">
          <DialogHeader title="Search judgments" description="Search across all judgments, sections, and passages." />
          <form onSubmit={submitSearch} className="flex gap-2">
            <SearchField
              autoFocus
              pill
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Ask a question or enter keywords"
              containerClassName="flex-1"
              aria-label="Mobile legal search"
            />
            <Button type="submit" size="pill">
              Search
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </header>
  );
}
