import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
import { initials, relativeTime, titleCase } from '@/lib/utils';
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

interface TopbarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenMobile: () => void;
  unreadCount: number;
}

/** Minimal workspace topbar with global legal search, theme toggle, notification popover, and profile menu. */
export function Topbar({ collapsed, onToggleCollapse, onOpenMobile, unreadCount }: TopbarProps) {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const isAdmin = useIsAdmin();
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
    <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border/80 bg-card/90 px-3 backdrop-blur-md lg:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="lg:hidden"
        onClick={onOpenMobile}
        aria-label="Open navigation"
      >
        <PanelLeft />
      </Button>

      <Tooltip label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          className="hidden text-muted-foreground hover:text-foreground lg:inline-flex"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </Button>
      </Tooltip>

      <form onSubmit={submitSearch} className="hidden max-w-md flex-1 sm:block">
        <SearchField
          ref={searchInputRef}
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Search judgments, sections, or legal issues..."
          shortcutHint="/"
          className="h-8 bg-muted/45 text-[12.5px] focus-visible:bg-card"
          aria-label="Global legal search"
        />
      </form>

      <div className="ml-auto flex items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon-sm"
          className="sm:hidden"
          onClick={() => setMobileSearchOpen(true)}
          aria-label="Open search"
        >
          <Search />
        </Button>

        <Button variant="outline" size="sm" className="hidden h-8 gap-1.5 md:inline-flex" asChild>
          <Link to="/judgments/upload">
            <Plus className="size-3.5" />
            <span>Upload</span>
          </Link>
        </Button>

        <Tooltip label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggle}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </Tooltip>

        <DropdownMenu open={notifOpen} onOpenChange={setNotifOpen}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="relative" aria-label="Notifications">
              <Bell />
              {unreadCount > 0 ? (
                <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-foreground ring-2 ring-card">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              ) : null}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-80 p-0">
            <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
              <span className="text-[12.5px] font-semibold text-foreground">Notifications</span>
              {unreadCount > 0 ? (
                <span className="rounded bg-accent px-1.5 py-0.5 text-[10.5px] font-medium text-accent-foreground">
                  {unreadCount} unread
                </span>
              ) : null}
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-border">
              {recentNotifications.isLoading ? (
                <p className="px-3 py-5 text-center text-[12px] text-muted-foreground">Loading updates...</p>
              ) : (recentNotifications.data?.items.length ?? 0) === 0 ? (
                <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">No notifications yet.</p>
              ) : (
                recentNotifications.data?.items.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    className="flex flex-col items-start gap-0.5 rounded-none px-3 py-2.5"
                    onSelect={() => navigate(item.link || '/notifications')}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate text-[12px] font-medium text-foreground">{item.title}</span>
                      {!item.readAt ? <span className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
                    </div>
                    <span className="line-clamp-2 text-[11px] font-normal text-muted-foreground">{item.body}</span>
                    <span className="text-[10px] font-normal text-muted-foreground/80">
                      {relativeTime(item.createdAt)}
                    </span>
                  </DropdownMenuItem>
                ))
              )}
            </div>
            <div className="border-t border-border p-1.5">
              <DropdownMenuItem
                className="justify-center text-[12px] font-medium text-primary"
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
              className="ml-0.5 flex items-center gap-2 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-2.5 transition-colors hover:bg-muted/70"
              aria-label="Account menu"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
                {initials(user?.fullName ?? 'U')}
              </span>
              <span className="hidden max-w-[130px] truncate text-[12.5px] font-medium text-foreground sm:block">
                {user?.fullName}
              </span>
              <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56">
            <DropdownMenuLabel>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate normal-case text-[12px] font-semibold text-foreground">{user?.fullName}</span>
                <span className="rounded border border-border bg-muted/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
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
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Ask a question or enter keywords"
              containerClassName="flex-1"
              aria-label="Mobile legal search"
            />
            <Button type="submit">Search</Button>
          </form>
        </DialogContent>
      </Dialog>
    </header>
  );
}
