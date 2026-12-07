import { NavLink, useNavigate } from 'react-router-dom';
import { LogOut, Scale } from 'lucide-react';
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

/** Mova-inspired workspace sidebar with grouped navigation, active pills, and collapsed tooltips. */
export function Sidebar({ collapsed = false, onNavigate, unreadNotifications = 0 }: SidebarProps) {
  const isAdmin = useIsAdmin();
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex h-full flex-col bg-card">
      <div
        className={cn(
          'flex h-14 shrink-0 items-center border-b border-border/80 transition-all',
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-4',
        )}
      >
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-[0_1px_2px_rgba(23,32,51,0.16)]">
          <Scale className="size-4" />
        </div>
        {!collapsed ? (
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">Counsel Desk</p>
            <p className="truncate text-[10.5px] font-medium text-muted-foreground">Indian Judgments</p>
          </div>
        ) : null}
      </div>

      <nav
        className={cn('scrollbar-thin flex-1 overflow-y-auto py-3.5', collapsed ? 'px-2' : 'px-3')}
        aria-label="Main navigation"
      >
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((item) => !item.adminOnly || isAdmin);
          if (items.length === 0) return null;
          return (
            <div key={group.label} className={cn(collapsed ? 'mb-3' : 'mb-4.5')}>
              {!collapsed ? (
                <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground/75">
                  {group.label}
                </p>
              ) : (
                <div className="mx-auto my-2 h-px w-6 bg-border/80" aria-hidden />
              )}
              <ul className="space-y-0.5">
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
                          'group relative flex items-center rounded-lg text-[13px] transition-colors',
                          collapsed ? 'justify-center p-2' : 'gap-2.5 px-2.5 py-[7px]',
                          isActive
                            ? 'bg-accent font-medium text-accent-foreground'
                            : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {!collapsed && isActive ? (
                            <span
                              aria-hidden
                              className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-primary"
                            />
                          ) : null}
                          <item.icon
                            className={cn(
                              'size-4 shrink-0 transition-colors',
                              isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground',
                            )}
                          />
                          {!collapsed ? <span className="min-w-0 flex-1 truncate">{item.label}</span> : null}
                          {!collapsed && showUnread ? (
                            <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                              {unreadNotifications > 99 ? '99+' : unreadNotifications}
                            </span>
                          ) : null}
                          {collapsed && showUnread ? (
                            <span
                              aria-hidden
                              className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-card"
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

      <div className={cn('shrink-0 border-t border-border/80', collapsed ? 'p-2' : 'space-y-2 p-3')}>
        {!collapsed && user ? (
          <p className="truncate px-1 text-[11px] text-muted-foreground" title={user.email}>
            Signed in as {user.email}
          </p>
        ) : null}
        {collapsed ? (
          <Tooltip label="Log out" side="right">
            <Button
              variant="ghost"
              size="icon-sm"
              className="w-full text-muted-foreground hover:text-destructive"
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
        )}
      </div>
    </div>
  );
}
