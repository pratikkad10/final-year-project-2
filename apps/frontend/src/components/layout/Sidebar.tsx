import { NavLink, useNavigate } from 'react-router-dom';
import { Compass, LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth, useIsAdmin } from '@/contexts/auth';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/overlays';
import { NAV_GROUPS } from './nav-config';

interface SidebarProps {
  collapsed?: boolean;
  onNavigate?: () => void;
  unreadNotifications?: number;
}

/** Floating bento workspace sidebar with Lime emblem, Obsidian active pills, and collapsed capsule rail. */
export function Sidebar({ collapsed = false, onNavigate, unreadNotifications = 0 }: SidebarProps) {
  const isAdmin = useIsAdmin();
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex h-full flex-col overflow-hidden bg-card lg:rounded-[28px] lg:border lg:border-border/80 lg:shadow-[0_10px_34px_-16px_rgba(15,23,42,0.1)] dark:lg:shadow-none">
      <div
        className={cn(
          'flex h-16 shrink-0 items-center transition-all',
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-4',
        )}
      >
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)] shadow-[0_2px_10px_-2px_rgba(185,244,60,0.6)] dark:shadow-none">
          <Compass className="size-4" strokeWidth={2.2} />
        </div>
        {!collapsed ? (
          <div className="min-w-0">
            <p className="truncate text-[14.5px] font-semibold tracking-tight text-foreground">Case Compass</p>
          </div>
        ) : null}
      </div>

      <nav
        className={cn('scrollbar-thin flex-1 overflow-y-auto py-2', collapsed ? 'px-2' : 'px-3')}
        aria-label="Main navigation"
      >
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => !item.adminOnly || isAdmin);
          if (items.length === 0) return null;
          return (
            <div key={group.label} className={cn(collapsed ? 'mb-3' : 'mb-4')}>
              {!collapsed ? (
                <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-subtle-foreground">
                  {group.label}
                </p>
              ) : (
                <div className="mx-auto my-2 h-px w-6 bg-border/80" aria-hidden />
              )}
              <ul className={cn('space-y-0.5', collapsed && 'flex flex-col items-center gap-1 space-y-0')}>
                {items.map((item) => {
                  const showUnread = item.to === '/notifications' && unreadNotifications > 0;
                  const link = (
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onNavigate}
                      aria-label={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center rounded-full text-[13px] transition-all duration-150',
                          collapsed ? 'size-10 justify-center p-0' : 'gap-2.5 px-3 py-2',
                          isActive
                            ? 'bg-primary font-medium text-primary-foreground shadow-[0_2px_8px_-2px_rgba(17,20,24,0.22)] dark:shadow-none'
                            : 'text-muted-foreground hover:bg-muted/85 hover:text-foreground',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <item.icon
                            className={cn(
                              'size-4 shrink-0 transition-colors',
                              isActive ? 'text-primary-foreground' : 'text-muted-foreground group-hover:text-foreground',
                            )}
                          />
                          {!collapsed ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
                          {!collapsed && showUnread ? (
                            <span
                              className={cn(
                                'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                                isActive
                                  ? 'bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)]'
                                  : 'bg-muted text-foreground',
                              )}
                            >
                              {unreadNotifications > 99 ? '99+' : unreadNotifications}
                            </span>
                          ) : null}
                          {collapsed && showUnread ? (
                            <span
                              aria-hidden
                              className="absolute right-1.5 top-1.5 size-2 rounded-full bg-[var(--color-brand-lime)] ring-2 ring-card"
                            />
                          ) : null}
                        </>
                      )}
                    </NavLink>
                  );

                  return (
                    <li key={item.to}>
                      {collapsed ? (
                        <Tooltip label={item.label} side="right">
                          {link}
                        </Tooltip>
                      ) : (
                        link
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className={cn('shrink-0 border-t border-border/70', collapsed ? 'p-2.5' : 'space-y-2.5 p-3.5')}>
        {!collapsed && user ? (
          <p className="truncate px-1.5 text-[11px] text-muted-foreground" title={user.email}>
            Signed in as {user.email}
          </p>
        ) : null}
        {collapsed ? (
          <Tooltip label="Log out" side="right">
            <Button
              variant="ghost"
              size="icon-pill"
              className="mx-auto flex text-muted-foreground hover:text-destructive"
              aria-label="Log out"
              onClick={() => {
                onNavigate?.();
                void logout().then(() => navigate('/auth/login'));
              }}
            >
              <LogOut className="size-4" />
            </Button>
          </Tooltip>
        ) : (
          <Button
            variant="outline"
            size="pill-sm"
            className="w-full justify-start gap-2 text-muted-foreground hover:border-destructive/40 hover:text-destructive"
            onClick={() => {
              onNavigate?.();
              void logout().then(() => navigate('/auth/login'));
            }}
          >
            <LogOut className="size-4 shrink-0" />
            <span>Log out</span>
          </Button>
        )}
      </div>
    </div>
  );
}
