import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, ExternalLink, Trash2 } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { formatDateTime, relativeTime } from '@/lib/utils';
import type { NotificationItem, Pagination } from '@/types/api';
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { PaginationBar } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays';

const NOTIFICATION_TYPE: Record<
  NotificationItem['type'],
  { label: string; variant: 'default' | 'success' | 'warning' | 'danger' }
> = {
  INFO: { label: 'Update', variant: 'default' },
  SUCCESS: { label: 'Completed', variant: 'success' },
  WARNING: { label: 'Attention', variant: 'warning' },
  ERROR: { label: 'Failed', variant: 'danger' },
};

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

  return (
    <div>
      <PageHeader
        title="Notifications"
        description="Processing results, verification links and account activity."
        breadcrumbs={[{ label: 'Account' }, { label: 'Notifications' }]}
        actions={
          <Button variant="outline" size="sm" onClick={() => markAll.mutate()} loading={markAll.isPending} disabled={(data?.unread ?? 0) === 0}>
            <CheckCheck /> Mark all read
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onValueChange={(value) => setTab(value as 'all' | 'unread')}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="unread">Unread{data?.unread ? ` (${data.unread})` : ''}</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="text-[11px] text-muted-foreground">{data?.pagination.total ?? 0} notification(s)</p>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-20 w-full" />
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
          <div className="space-y-2">
            {data?.items.map((notification) => (
              <Card key={notification.id} className={`p-4 ${notification.readAt ? '' : 'border-primary/30 bg-accent/20'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] font-medium">{notification.title}</p>
                      <Badge variant={(NOTIFICATION_TYPE[notification.type] ?? NOTIFICATION_TYPE.INFO).variant} dot>
                        {(NOTIFICATION_TYPE[notification.type] ?? NOTIFICATION_TYPE.INFO).label}
                      </Badge>
                      {!notification.readAt ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                          Unread
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-muted-foreground">{notification.body}</p>
                    <p className="mt-1.5 text-[10.5px] text-muted-foreground" title={formatDateTime(notification.createdAt)}>
                      {relativeTime(notification.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {notification.link ? (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Open notification target"
                        onClick={() => {
                          if (!notification.readAt) markRead.mutate(notification.id);
                          navigate(notification.link ?? '/');
                        }}
                      >
                        <ExternalLink />
                      </Button>
                    ) : null}
                    {!notification.readAt ? (
                      <Button variant="ghost" size="icon-sm" aria-label="Mark read" onClick={() => markRead.mutate(notification.id)}>
                        <CheckCheck />
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="icon-sm" aria-label="Delete notification" onClick={() => remove.mutate(notification.id)}>
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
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
      <p className="mt-3 text-[11px] text-muted-foreground">
        Looking for an old verification email? <Link to="/settings" className="underline">Resend it from Settings</Link>.
      </p>
    </div>
  );
}
