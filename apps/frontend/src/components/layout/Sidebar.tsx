import { NavLink, useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { useAuth, useIsAdmin } from '@/contexts/auth';
import { Tooltip } from '@/components/ui/overlays';
import { NAV_GROUPS } from './nav-config';

interface SidebarProps {
  collapsed?: boolean;
  onNavigate?: () => void;
  unreadNotifications?: number;
}

/** Calm, text-led workspace sidebar inspired by Notion and Linear. */
export function Sidebar({ collapsed = false, onNavigate, unreadNotifications = 0 }: SidebarProps) {
  const isAdmin = useIsAdmin();
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex h-full flex-col overflow-hidden border border-border/80 bg-card lg:rounded-2xl">
      <div
        className={cn(
          'flex h-14 shrink-0 items-center border-b border-border/60 transition-all',
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-4',
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-brand-lime)] text-[11px] font-bold tracking-tight text-[var(--color-brand-lime-foreground)]"
        >
          C
        </span>
        {!collapsed ? (
          <div className="min-w-0">
            <p className="truncate text-[14px] font-semibold tracking-tight text-foreground">Case Compass</p>
          </div>
        ) : null}
      </div>

      <nav
        className={cn('scrollbar-thin flex-1 overflow-y-auto py-3', collapsed ? 'px-2' : 'px-3')}
        aria-label="Main navigation"
      >
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => !item.adminOnly || isAdmin);
          if (items.length === 0) return null;
          return (
            <div key={group.label} className={cn(collapsed ? 'mb-3' : 'mb-5 last:mb-2')}>
              {!collapsed ? (
                <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">
                  {group.label}
                </p>
              ) : (
                <div className="mx-auto my-2 h-px w-6 bg-border/80" aria-hidden="true" />
              )}
              <ul className={cn('space-y-0.5', collapsed && 'flex flex-col items-center gap-1 space-y-0')}>
                {items.map((item) => {
                  const link = (
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onNavigate}
                      aria-label={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex items-center rounded-lg text-[13px] transition-colors duration-150',
                          collapsed ? 'size-9 justify-center p-0 font-medium' : 'gap-2.5 px-2.5 py-1.5',
                          isActive
                            ? 'bg-muted font-medium text-foreground'
                            : 'text-muted-foreground hover:bg-muted/55 hover:text-foreground',
                        )
                      }
                    >
                      {({ isActive }) =>
                        collapsed ? (
                          <span className="text-[11px] font-semibold tracking-tight">{item.shortLabel}</span>
                        ) : (
                          <>
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 shrink-0 rounded-full transition-colors',
                                isActive
                                  ? 'bg-foreground'
                                  : 'bg-border group-hover:bg-muted-foreground/60',
                              )}
                            />
                            <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          </>
                        )
                      }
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

      <div className={cn('shrink-0 border-t border-border/60', collapsed ? 'p-2.5' : 'space-y-2 p-3.5')}>
        {!collapsed && user ? (
          <p className="truncate px-1 text-[11px] text-muted-foreground" title={user.email}>
            Signed in as {user.email}
          </p>
        ) : null}
        {collapsed ? (
          <Tooltip label="Log out" side="right">
            <button
              type="button"
              className="mx-auto flex size-9 items-center justify-center rounded-lg text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
              aria-label="Log out"
              onClick={() => {
                onNavigate?.();
                void logout().then(() => navigate('/auth/login'));
              }}
            >
              Out
            </button>
          </Tooltip>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12px]">
            <div className="flex items-center gap-3">
              <NavLink
                to="/settings"
                onClick={onNavigate}
                className="text-muted-foreground transition-colors hover:text-foreground"
              >
                Settings
              </NavLink>
              {unreadNotifications > 0 ? (
                <NavLink
                  to="/notifications"
                  onClick={onNavigate}
                  className="flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span className="size-1.5 rounded-full bg-[var(--color-brand-sky)]" aria-hidden="true" />
                  <span>{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>
                </NavLink>
              ) : null}
              {isAdmin ? (
                <NavLink
                  to="/admin"
                  onClick={onNavigate}
                  className="text-muted-foreground transition-colors hover:text-foreground"
                >
                  Admin
                </NavLink>
              ) : null}
            </div>
            <button
              type="button"
              className="text-muted-foreground transition-colors hover:text-destructive"
              onClick={() => {
                onNavigate?.();
                void logout().then(() => navigate('/auth/login'));
              }}
            >
              Log out
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
