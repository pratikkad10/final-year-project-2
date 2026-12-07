import { Activity, Database, HardDrive, Search, ShieldCheck, Users } from 'lucide-react';
import { errorText } from '@/lib/errors';
import { formatBytes, titleCase } from '@/lib/utils';
import type { AdminStats } from '@/types/api';
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { StatCard } from '@/components/ui/stat-card';
import type { HealthData } from './admin.types';

interface AdminOverviewTabProps {
  overview: AdminStats | undefined;
  statsLoading: boolean;
  statsError: unknown;
  healthData: HealthData | undefined;
  healthLoading: boolean;
  healthError: unknown;
}

export function AdminOverviewTab({
  overview,
  statsLoading,
  statsError,
  healthData,
  healthLoading,
  healthError,
}: AdminOverviewTabProps) {
  if (statsLoading) {
    return <Skeleton className="h-56 w-full rounded-xl" />;
  }

  if (!overview) {
    return (
      <Alert variant="danger" title="Admin statistics unavailable">
        {errorText(statsError, 'The admin statistics could not be loaded.')}
      </Alert>
    );
  }

  const statItems = [
    { label: 'Users', value: overview.users.total.toLocaleString(), hint: `${overview.users.byStatus.ACTIVE ?? 0} active`, icon: <Users className="size-4" />, tone: 'primary' as const },
    { label: 'Judgments', value: overview.documents.total.toLocaleString(), hint: `${overview.documents.chunks.toLocaleString()} passages`, icon: <Database className="size-4" />, tone: 'default' as const },
    { label: 'Processing jobs', value: overview.jobs.total.toLocaleString(), hint: `${overview.jobs.byStatus.FAILED ?? 0} failed`, icon: <Activity className="size-4" />, tone: (overview.jobs.byStatus.FAILED ?? 0) > 0 ? ('warning' as const) : ('default' as const) },
    { label: 'Storage', value: formatBytes(overview.documents.bytesUsed), hint: overview.storage ? `${overview.storage.totalObjects} objects` : 'Bucket not reachable', icon: <HardDrive className="size-4" />, tone: 'default' as const },
    { label: 'Searches', value: overview.research.searches.toLocaleString(), hint: 'All time queries', icon: <Search className="size-4" />, tone: 'primary' as const },
    { label: 'Research questions', value: overview.research.chatQuestions.toLocaleString(), hint: 'User messages', icon: <Activity className="size-4" />, tone: 'default' as const },
    { label: 'Completed jobs', value: (overview.jobs.byStatus.COMPLETED ?? 0).toLocaleString(), hint: 'Processed documents', icon: <ShieldCheck className="size-4" />, tone: 'success' as const },
    { label: 'Workspace', value: 'Active', hint: 'Service running', icon: <ShieldCheck className="size-4" />, tone: 'success' as const },
  ];

  const statusEntries = Object.entries(overview.documents.byStatus);
  const totalDocs = Math.max(1, overview.documents.total);

  return (
    <div className="space-y-4">
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {statItems.map((item) => (
          <StatCard key={item.label} label={item.label} value={item.value} hint={item.hint} icon={item.icon} tone={item.tone} />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>System health</CardTitle>
            <CardDescription>Live infrastructure and background queue checks.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {healthLoading ? (
              <Skeleton className="h-28 w-full rounded-lg" />
            ) : healthData ? (
              <>
                <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80">
                  {[
                    ['Database', healthData.database.ok],
                    ['Redis / queue', healthData.redis.ok],
                    ['Object storage', healthData.storage.ok],
                    ['Assistant service', healthData.ai.available],
                  ].map(([label, ok]) => (
                    <div key={String(label)} className="flex items-center justify-between px-3.5 py-2.5 text-[12.5px]">
                      <span className="font-medium text-foreground">{label}</span>
                      {ok ? (
                        <span className="text-[12px] font-medium text-muted-foreground">Operational</span>
                      ) : (
                        <Badge variant="danger" dot>
                          Unavailable
                        </Badge>
                      )}
                    </div>
                  ))}
                </div>
                <p className="pt-1 text-[11px] text-muted-foreground tabular-nums">
                  Node {healthData.nodeVersion} · Uptime {Math.round(healthData.uptimeSeconds / 60)} min · Memory{' '}
                  {formatBytes(healthData.memory.rss)}
                </p>
              </>
            ) : (
              <Alert variant="danger" title="Health check failed">
                {errorText(healthError, 'The health check could not be completed.')}
              </Alert>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Judgments by status</CardTitle>
            <CardDescription>Distribution across all workspace document states.</CardDescription>
          </CardHeader>
          <CardContent>
            {overview.documents.total === 0 ? (
              <p className="text-[12.5px] text-muted-foreground">No documents uploaded yet.</p>
            ) : (
              <div className="space-y-3">
                {statusEntries.map(([status, count]) => {
                  const pct = Math.round((count / totalDocs) * 100);
                  return (
                    <div key={status} className="space-y-1">
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="font-medium text-foreground">{titleCase(status)}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-[var(--color-brand-sky)] transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
