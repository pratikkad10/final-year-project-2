import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Info,
  Trash2,
  XCircle,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { cn, formatDateTime, relativeTime } from '@/lib/utils';
import type { NotificationItem, Pagination } from '@/types/api';
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { PaginationBar } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';

const NOTIFICATION_TYPE: Record<
  NotificationItem['type'],
  {
    label: string;
    variant: 'default' | 'success' | 'warning' | 'danger';
    icon: typeof Info;
    toneClass: string;
  }
> = {
  INFO: {
    label: 'Update',
    variant: 'default',
    icon: Info,
    toneClass: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
  },
  SUCCESS: {
    label: 'Completed',
    variant: 'success',
    icon: CheckCircle2,
    toneClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  WARNING: {
    label: 'Attention',
    variant: 'warning',
    icon: AlertTriangle,
    toneClass: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  ERROR: {
    label: 'Failed',
    variant: 'danger',
    icon: XCircle,
    toneClass: 'bg-destructive/10 text-destructive',
  },
};

const NOTIFICATION_SKELETONS = ['n-skel-1', 'n-skel-2', 'n-skel-3', 'n-skel-4', 'n-skel-5'] as const;

export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const page = Math.max(1, Number(params.get('page') ?? '1'));

  const { data, isLoading } = useQuery({
    queryKey: ['notifications', tab, page],
    queryFn: () =>
      api<{ items: NotificationItem[]; pagination: Pagination; unread: number }>(
        `/notifications?page=${page}&limit=30${tab === 'unread' ? '&unread=true' : ''}`,
      ),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => {
      notify.success('Marked as read');
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'unread'] });
    },
  });

  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: (result) => {
      const updated = (result as { updated?: number }).updated ?? 0;
      if (updated > 0) notify.success(`${quantity(updated, 'notification')} marked as read`);
      else notify.info('Nothing to mark as read', { description: 'All of your notifications are already read.' });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'unread'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Notification deleted');
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const unreadCount = data?.unread ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        description="Judgment processing updates, security alerts and account notifications."
        breadcrumbs={[{ label: 'Account' }, { label: 'Notifications' }]}
        meta={
          unreadCount > 0 ? (
            <Badge variant="primary" dot>
              {unreadCount} unread
            </Badge>
          ) : undefined
        }
        actions={
          <Button
            variant="outline"
            size="pill-sm"
            onClick={() => markAll.mutate()}
            loading={markAll.isPending}
            disabled={unreadCount === 0}
          >
            <CheckCheck /> Mark all read
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(value) => setTab(value as 'all' | 'unread')}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="unread">Unread{unreadCount > 0 ? ` (${unreadCount})` : ''}</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="text-[12px] text-muted-foreground tabular-nums">
          {quantity(data?.pagination.total ?? 0, 'notification')}
        </p>
      </div>

      {isLoading ? (
        <div className="space-y-2.5">
          {NOTIFICATION_SKELETONS.map((key) => (
            <Skeleton key={key} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : data?.items.length === 0 ? (
        <EmptyState
          title={tab === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          description="You will be notified when a judgment finishes processing or an account action is needed."
          icon={<Bell className="size-5" />}
        />
      ) : (
        <>
          <Card className="overflow-hidden">
            <div className="divide-y divide-border">
              {data?.items.map((notification) => {
                const meta = NOTIFICATION_TYPE[notification.type] ?? NOTIFICATION_TYPE.INFO;
                const Icon = meta.icon;
                const isUnread = !notification.readAt;
                return (
                  <div
                    key={notification.id}
                    className={cn(
                      'flex items-start justify-between gap-4 p-4.5 transition-colors hover:bg-muted/35',
                      isUnread && 'border-l-[3px] border-l-[var(--color-brand-sky)] bg-muted/40',
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl',
                          meta.toneClass,
                        )}
                      >
                        <Icon className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[13.5px] font-semibold text-foreground">{notification.title}</p>
                          <Badge variant={meta.variant} dot>
                            {meta.label}
                          </Badge>
                          {isUnread ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--color-link)]">
                              <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--color-brand-sky)]" />
                              Unread
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground">
                          {notification.body}
                        </p>
                        <p
                          className="mt-1.5 text-[11px] text-muted-foreground tabular-nums"
                          title={formatDateTime(notification.createdAt)}
                        >
                          {relativeTime(notification.createdAt)} · {formatDateTime(notification.createdAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {notification.link ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Open notification target"
                          onClick={() => {
                            if (isUnread) markRead.mutate(notification.id);
                            navigate(notification.link ?? '/');
                          }}
                        >
                          <ExternalLink />
                        </Button>
                      ) : null}
                      {isUnread ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Mark read"
                          onClick={() => markRead.mutate(notification.id)}
                        >
                          <CheckCheck />
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label="Delete notification"
                        onClick={() => remove.mutate(notification.id)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <PaginationBar
            pagination={data?.pagination}
            onPageChange={(next) => {
              const updated = new URLSearchParams(params);
              updated.set('page', String(next));
              setParams(updated, { replace: true });
            }}
          />
        </>
      )}

      <p className="text-[12px] text-muted-foreground">
        Looking for an old verification email?{' '}
        <Link to="/settings" className="font-medium text-foreground underline underline-offset-2 hover:text-[var(--color-link)]">
          Resend it from Settings
        </Link>
        .
      </p>
    </div>
  );
}
