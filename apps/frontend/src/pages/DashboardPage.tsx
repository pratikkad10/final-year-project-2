import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  Database,
  FileStack,
  FolderKanban,
  GitCompareArrows,
  HardDrive,
  Loader2,
  MessageSquare,
  Plus,
  Search,
} from 'lucide-react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatBytes, formatDate, friendlyActivityLabel, relativeTime, titleCase } from '@/lib/utils';
import { useAuth } from '@/contexts/auth';
import type { DashboardData } from '@/types/api';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Skeleton,
  StatusBadge,
} from '@/components/ui/card';
import { StatCard } from '@/components/ui/stat-card';

interface ChartPoint {
  date: string;
  label: string;
  uploaded: number;
  processed: number;
  failed: number;
}

function ActivityTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] shadow-lg">
      <p className="mb-1 font-semibold text-foreground">{label}</p>
      <div className="space-y-0.5">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full" style={{ backgroundColor: entry.color }} />
              {entry.name}
            </span>
            <span className="font-medium tabular-nums text-foreground">{entry.value ?? 0}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const { data, isLoading, isError, refetch, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardData>('/dashboard'),
  });

  const firstName = user?.fullName?.split(/\s+/)[0] || '';

  if (isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader title="Dashboard" description="Overview of your judgment library and recent research." />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {['s-1', 's-2', 's-3', 's-4'].map((key) => (
            <Skeleton key={key} className="h-[112px] w-full rounded-xl" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="h-80 rounded-xl lg:col-span-8" />
          <Skeleton className="h-80 rounded-xl lg:col-span-4" />
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div>
        <PageHeader title="Dashboard" />
        <Alert variant="danger" title="Dashboard unavailable">
          {errorText(error, 'The dashboard could not be loaded.')}{' '}
          <button type="button" className="font-medium underline" onClick={() => void refetch()}>
            Try again
          </button>
        </Alert>
      </div>
    );
  }

  const chartData: ChartPoint[] = data.processingActivity.map((day) => ({
    ...day,
    label: new Date(day.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
  }));
  const hasActivity = chartData.some((day) => day.uploaded + day.processed + day.failed > 0);
  const windowProcessed = chartData.reduce((sum, day) => sum + day.processed, 0);
  const windowUploaded = chartData.reduce((sum, day) => sum + day.uploaded, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={
          firstName
            ? `Welcome back, ${firstName}. Review your judgment library, processing queue, and ongoing legal research.`
            : 'Overview of your judgment library, processing queue, and recent legal research.'
        }
        breadcrumbs={[{ label: 'Overview' }, { label: 'Dashboard' }]}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/search">
                <Search /> Search library
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/assistant/new">
                <MessageSquare /> Ask assistant
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link to="/judgments/upload">
                <Plus /> Upload judgment
              </Link>
            </Button>
          </>
        }
      />

      {data.documents.ocrRequired > 0 || data.ai.demoMode ? (
        <div className="space-y-2.5">
          {data.documents.ocrRequired > 0 ? (
            <Alert variant="warning" title="Scanned judgments need attention">
              {data.documents.ocrRequired} document{data.documents.ocrRequired === 1 ? '' : 's'} could not be read
              because the pages appear to be scanned images without selectable text.{' '}
              <Link className="font-medium underline" to="/judgments/processing">
                View status
              </Link>
            </Alert>
          ) : null}
          {data.ai.demoMode ? (
            <Alert variant="warning" title="Sample summary mode is active">
              Answers are summarised directly from matching judgment passages in this workspace.
            </Alert>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total judgments"
          value={data.documents.total}
          hint={`${data.documents.processed} available for research`}
          icon={<FileStack className="size-4" />}
          tone="primary"
          to="/judgments"
        />
        <StatCard
          label="Processing status"
          value={data.documents.processing}
          hint={
            data.documents.failed
              ? `${data.documents.failed} failed — review required`
              : data.documents.processing
                ? 'Active in preparation queue'
                : 'Queue clear'
          }
          icon={<Loader2 className={data.documents.processing > 0 ? 'size-4 animate-spin' : 'size-4'} />}
          tone={data.documents.failed > 0 ? 'danger' : 'default'}
          to="/judgments/processing"
        />
        <StatCard
          label="Research queries"
          value={data.research.total}
          hint={`${data.research.queries} searches · ${data.research.chatQuestions} questions`}
          icon={<MessageSquare className="size-4" />}
          tone="default"
          to="/search/history"
        />
        <StatCard
          label="Storage usage"
          value={formatBytes(data.storage.bytesUsed)}
          hint={`Across ${data.storage.documents} uploaded document${data.storage.documents === 1 ? '' : 's'}`}
          icon={<HardDrive className="size-4" />}
          tone="default"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <Card>
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Research & preparation activity</CardTitle>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  Last 14 days · {windowUploaded} uploaded, {windowProcessed} prepared
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!data.queue.ok ? (
                  <Badge variant="danger" dot>Queue paused</Badge>
                ) : data.queue.active > 0 ? (
                  <Badge variant="primary" dot>{data.queue.active} preparing</Badge>
                ) : data.queue.waiting > 0 ? (
                  <Badge variant="warning" dot>{data.queue.waiting} waiting</Badge>
                ) : (
                  <Badge variant="success" dot>Up to date</Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              {hasActivity ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                      <defs>
                        <linearGradient id="processedGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.22} />
                          <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                        tickLine={false}
                        axisLine={false}
                        interval={2}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <RechartsTooltip content={<ActivityTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="processed"
                        name="Prepared"
                        stroke="var(--color-primary)"
                        fill="url(#processedGradient)"
                        strokeWidth={2}
                        activeDot={{ r: 4 }}
                      />
                      <Area
                        type="monotone"
                        dataKey="uploaded"
                        name="Uploaded"
                        stroke="var(--color-muted-foreground)"
                        fill="transparent"
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                      />
                      <Area
                        type="monotone"
                        dataKey="failed"
                        name="Failed"
                        stroke="var(--color-destructive)"
                        fill="transparent"
                        strokeWidth={1.5}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  title="No preparation activity yet"
                  description="Upload a judgment PDF to extract text, index passages, and make it ready for research."
                  icon={<FileStack className="size-5" />}
                  action={
                    <Button size="sm" asChild>
                      <Link to="/judgments/upload">Upload judgment</Link>
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <div>
                <CardTitle>Recent judgments</CardTitle>
                <p className="mt-0.5 text-[12px] text-muted-foreground">Latest additions to your private library</p>
              </div>
              <Link to="/judgments" className="text-[12px] font-medium text-primary hover:underline">
                Open library
              </Link>
            </CardHeader>
            {data.recentDocuments.length === 0 ? (
              <CardContent>
                <EmptyState
                  title="Your library is empty"
                  description="Upload an Indian court judgment PDF to begin searching and drafting verified notes."
                  action={
                    <Button size="sm" asChild>
                      <Link to="/judgments/upload">Upload judgment</Link>
                    </Button>
                  }
                />
              </CardContent>
            ) : (
              <ul className="divide-y divide-border/80">
                {data.recentDocuments.map((doc) => (
                  <li key={doc.id}>
                    <Link
                      to={`/judgments/${doc.id}`}
                      className="group flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-muted/40"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-medium text-foreground transition-colors group-hover:text-primary">
                          {doc.title}
                        </p>
                        <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                          {doc.court ?? 'Court not recorded'}
                          {doc.decisionDate ? ` · ${formatDate(doc.decisionDate)}` : ''}
                          {` · ${doc.pageCount} pages`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <StatusBadge status={doc.status} />
                        <ArrowRight className="size-4 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-4">
          <Card>
            <CardHeader>
              <CardTitle>Quick actions</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 p-4">
              {[
                { label: 'Ask a legal question', sub: 'Grounded Q&A with page citations', to: '/assistant/new', icon: MessageSquare },
                { label: 'Advanced legal search', sub: 'Filter by court, judge, act & date', to: '/search/advanced', icon: Search },
                { label: 'Summarise a judgment', sub: 'Structured facts, issues & holding', to: '/analysis/summary', icon: BookOpen },
                { label: 'Compare judgments', sub: 'Side-by-side matrix & overlaps', to: '/analysis/compare', icon: GitCompareArrows },
              ].map((action) => (
                <Link
                  key={action.to}
                  to={action.to}
                  className="group flex items-center gap-3 rounded-lg border border-border/80 bg-background/50 px-3 py-2.5 transition-colors hover:border-primary/30 hover:bg-accent/40"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-xs transition-colors group-hover:text-primary">
                    <action.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-foreground">{action.label}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{action.sub}</span>
                  </span>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </Link>
              ))}
              {data.documents.failed > 0 ? (
                <Link
                  to="/judgments/processing"
                  className="flex items-center gap-2.5 rounded-lg border border-destructive/30 bg-red-50/50 px-3 py-2 text-[12px] font-medium text-destructive hover:bg-red-50 dark:bg-red-950/30 dark:hover:bg-red-950/50"
                >
                  <AlertTriangle className="size-4 shrink-0" />
                  <span>Resolve {data.documents.failed} failed judgment{data.documents.failed === 1 ? '' : 's'}</span>
                </Link>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Research projects</CardTitle>
              <Link to="/workspace/projects" className="text-[12px] font-medium text-primary hover:underline">
                View all
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5 p-4">
              {data.projects.length === 0 ? (
                <div className="py-3 text-center">
                  <p className="text-[12px] text-muted-foreground">No projects yet. Group findings around a legal question.</p>
                  <Button variant="outline" size="sm" className="mt-3" asChild>
                    <Link to="/workspace/projects">
                      <FolderKanban /> Create project
                    </Link>
                  </Button>
                </div>
              ) : (
                data.projects.map((project) => (
                  <Link
                    key={project.id}
                    to={`/workspace/projects/${project.id}`}
                    className="block rounded-lg border border-border/80 px-3 py-2.5 transition-colors hover:border-primary/30 hover:bg-muted/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[12.5px] font-medium text-foreground">{project.name}</p>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {titleCase(project.status)}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                      {project.documentCount} judgments · {project.citationCount} citations · {project.noteCount} notes
                    </p>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Workspace availability</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <BrainCircuit className="size-4" /> Research assistant
                </span>
                {!data.ai.available || !data.ai.assistantReady ? (
                  <Badge variant="danger" dot>Offline</Badge>
                ) : (
                  <Badge variant={data.ai.demoMode ? 'warning' : 'success'} dot>
                    {data.ai.demoMode ? 'Sample mode' : 'Available'}
                  </Badge>
                )}
              </div>
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Database className="size-4" /> Smart search
                </span>
                {!data.ai.available || !data.ai.searchReady ? (
                  <Badge variant="danger" dot>Offline</Badge>
                ) : (
                  <Badge variant={data.ai.demoMode ? 'warning' : 'success'} dot>
                    {data.ai.demoMode ? 'Sample mode' : 'Available'}
                  </Badge>
                )}
              </div>
              <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-[12px]">
                <span className="text-muted-foreground">Questions asked today</span>
                <span className="font-semibold tabular-nums text-foreground">{data.usage.calls}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent activity</CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              {data.recentActivity.length === 0 ? (
                <p className="py-2 text-[12px] text-muted-foreground">No activity recorded yet.</p>
              ) : (
                <ol className="space-y-3">
                  {data.recentActivity.map((entry) => (
                    <li key={entry.id} className="flex items-start gap-2.5">
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <CheckCircle2 className="size-3" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] leading-snug text-foreground">
                          {friendlyActivityLabel(entry.action)}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{relativeTime(entry.createdAt)}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
