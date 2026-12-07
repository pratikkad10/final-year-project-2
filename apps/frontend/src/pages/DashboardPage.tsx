import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BrainCircuit,
  Calendar,
  CheckCircle2,
  Database,
  FileStack,
  FolderKanban,
  GitCompareArrows,
  MessageSquare,
  Plus,
  Search,
  Upload,
} from 'lucide-react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { cn, formatBytes, formatDate, friendlyActivityLabel, relativeTime, titleCase } from '@/lib/utils';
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
  Progress,
  Skeleton,
  StatusBadge,
} from '@/components/ui/card';

interface ChartPoint {
  date: string;
  label: string;
  uploaded: number;
  processed: number;
  failed: number;
  totalActivity: number;
}

function ActivityTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ payload?: ChartPoint }>;
  label?: string;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-2xl border border-border/80 bg-card px-3.5 py-2.5 text-[12px] shadow-[0_14px_30px_-10px_rgba(15,23,42,0.2)] dark:shadow-none">
      <p className="mb-1.5 font-semibold text-foreground">{label}</p>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-5">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-[var(--color-brand-sky)]" />
            Prepared
          </span>
          <span className="font-semibold tabular-nums text-foreground">{row.processed}</span>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-[var(--color-brand-lime)]" />
            Uploaded
          </span>
          <span className="font-semibold tabular-nums text-foreground">{row.uploaded}</span>
        </div>
        {row.failed > 0 ? (
          <div className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-1.5 text-destructive">
              <span className="size-2 rounded-full bg-destructive" />
              Failed
            </span>
            <span className="font-semibold tabular-nums text-destructive">{row.failed}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function LibraryReadinessCard({ data }: { data: DashboardData }) {
  const total = data.documents.total;
  const processed = data.documents.processed;
  const attention = data.documents.ocrRequired + data.documents.failed;
  const pct = total > 0 ? Math.round((processed / total) * 100) : 0;
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (pct / 100) * circumference;

  return (
    <Card className="flex h-full flex-col lg:col-span-4">
      <CardHeader className="flex-row items-center justify-between border-b-0 pb-2">
        <div>
          <CardTitle>Library readiness</CardTitle>
          <p className="mt-0.5 text-[12px] text-muted-foreground">Prepared vs. total judgments</p>
        </div>
        <Link
          to="/judgments"
          aria-label="Open judgment library"
          className="flex size-8 items-center justify-center rounded-full border border-border/80 bg-muted/50 text-muted-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
        >
          <ArrowUpRight className="size-3.5" />
        </Link>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col justify-between gap-5 pt-2">
        <div className="flex flex-col gap-4 rounded-2xl bg-muted/55 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2.5 text-[12.5px]">
            <div className="flex items-center justify-between gap-6">
              <span className="text-muted-foreground">Total judgments</span>
              <span className="font-semibold tabular-nums text-foreground">{total.toLocaleString()}</span>
            </div>
            <div className="flex items-center justify-between gap-6">
              <span className="text-muted-foreground">Available</span>
              <span className="font-semibold tabular-nums text-foreground">{processed.toLocaleString()}</span>
            </div>
            <div className="flex items-center justify-between gap-6">
              <span className="text-muted-foreground">In queue</span>
              <span className="font-semibold tabular-nums text-foreground">
                {data.documents.processing.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-6">
              <span className="text-muted-foreground">Needs attention</span>
              <span
                className={cn(
                  'font-semibold tabular-nums',
                  attention > 0 ? 'text-destructive' : 'text-foreground',
                )}
              >
                {attention}
              </span>
            </div>
          </div>

          <div className="relative mx-auto flex size-[128px] shrink-0 items-center justify-center sm:mx-0">
            <svg viewBox="0 0 128 128" className="size-full -rotate-90" aria-hidden="true">
              <defs>
                <pattern
                  id="readinessHatch"
                  width="6"
                  height="6"
                  patternTransform="rotate(45 0 0)"
                  patternUnits="userSpaceOnUse"
                >
                  <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="1.5" />
                </pattern>
              </defs>
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="url(#readinessHatch)"
                className="text-border"
                strokeWidth="14"
              />
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="var(--color-brand-lime)"
                strokeWidth="14"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeOffset}
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[22px] font-semibold leading-none tracking-tight text-foreground tabular-nums">
                {pct}%
              </span>
              <span className="mt-1 text-[10.5px] font-medium text-muted-foreground">
                {processed}/{total} ready
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/60 px-3.5 py-2.5 text-[12px]">
          <span className="text-muted-foreground">
            Storage across {data.storage.documents} file{data.storage.documents === 1 ? '' : 's'}
          </span>
          <span className="font-semibold tabular-nums text-foreground">{formatBytes(data.storage.bytesUsed)}</span>
        </div>
      </CardContent>
    </Card>
  );
}

function ActivityChartCard({
  data,
  chartData,
}: {
  data: DashboardData;
  chartData: ChartPoint[];
}) {
  const [windowDays, setWindowDays] = useState<7 | 14>(14);
  const visibleData = useMemo(
    () => (windowDays === 7 ? chartData.slice(-7) : chartData),
    [chartData, windowDays],
  );
  const hasActivity = visibleData.some((day) => day.totalActivity > 0);
  const peakValue = useMemo(
    () => Math.max(...visibleData.map((d) => Math.max(d.processed, d.uploaded)), 0),
    [visibleData],
  );

  return (
    <Card className="flex h-full flex-col lg:col-span-5">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 border-b-0 pb-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Preparation activity</CardTitle>
            {!data.queue.ok ? (
              <Badge variant="danger" dot>
                Queue paused
              </Badge>
            ) : data.queue.active > 0 ? (
              <Badge variant="primary" dot>
                {data.queue.active} preparing
              </Badge>
            ) : data.queue.waiting > 0 ? (
              <Badge variant="warning" dot>
                {data.queue.waiting} waiting
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-[12px] text-muted-foreground">Daily judgments indexed and ready</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-0.5 rounded-full bg-muted/80 p-1" role="group" aria-label="Chart window">
            {([7, 14] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setWindowDays(days)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-all duration-150',
                  windowDays === days
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {days}d
              </button>
            ))}
          </div>
          <Link
            to="/judgments/processing"
            aria-label="Open processing status"
            className="flex size-8 items-center justify-center rounded-full border border-border/80 bg-muted/50 text-muted-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
          >
            <ArrowUpRight className="size-3.5" />
          </Link>
        </div>
      </CardHeader>

      <CardContent className="flex-1 pt-2">
        {hasActivity ? (
          <div className="h-[224px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={visibleData} margin={{ top: 10, right: 6, left: -24, bottom: 0 }} barCategoryGap="24%">
                <defs>
                  <pattern
                    id="capsuleStripe"
                    width="6"
                    height="6"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="6" height="6" fill="var(--color-brand-sky)" fillOpacity="0.82" />
                    <line x1="0" y1="0" x2="0" y2="6" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.5" />
                  </pattern>
                  <pattern
                    id="capsuleStripePeak"
                    width="6"
                    height="6"
                    patternTransform="rotate(45 0 0)"
                    patternUnits="userSpaceOnUse"
                  >
                    <rect width="6" height="6" fill="var(--color-brand-sky)" />
                    <line x1="0" y1="0" x2="0" y2="6" stroke="#ffffff" strokeOpacity="0.28" strokeWidth="1.5" />
                  </pattern>
                </defs>
                <CartesianGrid strokeDasharray="3 4" stroke="var(--color-border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                  interval={windowDays === 14 ? 1 : 0}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                  tickLine={false}
                  axisLine={false}
                />
                <RechartsTooltip
                  content={<ActivityTooltip />}
                  cursor={{ fill: 'var(--color-muted)', fillOpacity: 0.55 }}
                />
                <Bar
                  dataKey="processed"
                  name="Prepared"
                  radius={[10, 10, 10, 10]}
                  maxBarSize={28}
                >
                  {visibleData.map((entry) => {
                    const value = Math.max(entry.processed, entry.uploaded);
                    const isPeak = peakValue > 0 && value === peakValue;
                    return (
                      <Cell
                        key={entry.date}
                        fill={isPeak ? 'url(#capsuleStripePeak)' : 'url(#capsuleStripe)'}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            className="h-full min-h-[210px] py-8"
            title="No preparation activity yet"
            description="Upload a judgment PDF to extract text, index passages, and make it ready for research."
            icon={<FileStack className="size-5" />}
            action={
              <Button size="pill-sm" asChild>
                <Link to="/judgments/upload">Upload judgment</Link>
              </Button>
            }
          />
        )}
      </CardContent>
    </Card>
  );
}

function QuickWorkspaceCard({ data }: { data: DashboardData }) {
  const readyPct =
    data.documents.total > 0 ? Math.round((data.documents.processed / data.documents.total) * 100) : 0;

  return (
    <Card className="flex h-full flex-col lg:col-span-3">
      <CardHeader className="flex-row items-center justify-between border-b-0 pb-2">
        <CardTitle>Research hub</CardTitle>
        <Link
          to="/search/history"
          aria-label="Open research history"
          className="flex size-8 items-center justify-center rounded-full border border-border/80 bg-muted/50 text-muted-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
        >
          <ArrowUpRight className="size-3.5" />
        </Link>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-2">
        <div>
          <p className="text-[11.5px] font-medium text-muted-foreground">Total research activity</p>
          <p className="mt-1 text-[28px] font-semibold leading-none tracking-tight text-foreground tabular-nums">
            {data.research.total.toLocaleString()}
          </p>
          <p className="mt-1.5 text-[11.5px] text-muted-foreground tabular-nums">
            {data.research.queries} searches · {data.research.chatQuestions} questions
          </p>
        </div>

        <div className="grid grid-cols-4 gap-2">
          {[
            { label: 'Upload', to: '/judgments/upload', icon: Upload },
            { label: 'Search', to: '/search', icon: Search },
            { label: 'Ask AI', to: '/assistant/new', icon: MessageSquare },
            { label: 'Compare', to: '/analysis/compare', icon: GitCompareArrows },
          ].map((tile) => (
            <Link
              key={tile.to}
              to={tile.to}
              className="group flex flex-col items-center gap-1.5 rounded-xl p-1 text-center transition-colors"
            >
              <span className="flex size-10 items-center justify-center rounded-xl bg-muted/75 text-foreground transition-all duration-150 group-hover:bg-primary group-hover:text-primary-foreground">
                <tile.icon className="size-4" />
              </span>
              <span className="text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
                {tile.label}
              </span>
            </Link>
          ))}
        </div>

        <div className="space-y-2 rounded-2xl bg-muted/55 p-3.5">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="text-muted-foreground">Questions today</span>
            <span className="font-semibold tabular-nums text-foreground">{data.usage.calls}</span>
          </div>
          <Progress value={readyPct} tone="lime" />
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Indexed judgments</span>
            <span className="font-medium tabular-nums text-foreground">{readyPct}% ready</span>
          </div>
        </div>
      </CardContent>
    </Card>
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
        <PageHeader title="Overview" description="Loading your workspace overview and recent research." />
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="h-[300px] rounded-2xl lg:col-span-4" />
          <Skeleton className="h-[300px] rounded-2xl lg:col-span-5" />
          <Skeleton className="h-[300px] rounded-2xl lg:col-span-3" />
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="h-72 rounded-2xl lg:col-span-7" />
          <Skeleton className="h-72 rounded-2xl lg:col-span-5" />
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
    totalActivity: day.uploaded + day.processed + day.failed,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title={firstName ? `Hello, ${firstName}` : 'Dashboard'}
        description="Overview of your judgment library, preparation activity, and ongoing legal research."
        actions={
          <>
            <span className="hidden items-center gap-1.5 rounded-full border border-border/80 bg-card px-3.5 py-1.5 text-[12px] font-medium text-muted-foreground sm:inline-flex">
              <Calendar className="size-3.5" /> Last 14 days
            </span>
            <Button variant="outline" size="pill-sm" asChild>
              <Link to="/assistant/new">
                <MessageSquare /> Ask assistant
              </Link>
            </Button>
            <Button size="pill-sm" asChild>
              <Link to="/judgments/upload">
                <Plus /> Upload judgment
              </Link>
            </Button>
          </>
        }
      />

      {data.documents.ocrRequired > 0 || data.ai.demoMode || data.documents.failed > 0 ? (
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
          {data.documents.failed > 0 ? (
            <Alert
              variant="danger"
              title="Judgment preparation needs review"
              action={
                <Button variant="outline" size="pill-sm" asChild>
                  <Link to="/judgments/processing">Review</Link>
                </Button>
              }
            >
              {data.documents.failed} judgment{data.documents.failed === 1 ? '' : 's'} failed during preparation.
            </Alert>
          ) : null}
          {data.ai.demoMode ? (
            <Alert variant="warning" title="Sample summary mode is active">
              Answers are summarised directly from matching judgment passages in this workspace.
            </Alert>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-12">
        <LibraryReadinessCard data={data} />
        <ActivityChartCard data={data} chartData={chartData} />
        <QuickWorkspaceCard data={data} />
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>Recent judgments</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted-foreground">Latest additions to your private library</p>
            </div>
            <Link
              to="/judgments"
              className="inline-flex items-center gap-1 rounded-full bg-muted/75 px-3 py-1 text-[12px] font-medium text-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
            >
              Open library <ArrowUpRight className="size-3.5" />
            </Link>
          </CardHeader>
          {data.recentDocuments.length === 0 ? (
            <CardContent>
              <EmptyState
                title="Your library is empty"
                description="Upload an Indian court judgment PDF to begin searching and drafting verified notes."
                action={
                  <Button size="pill-sm" asChild>
                    <Link to="/judgments/upload">Upload judgment</Link>
                  </Button>
                }
              />
            </CardContent>
          ) : (
            <div className="divide-y divide-border/65">
              {data.recentDocuments.map((doc) => (
                <Link
                  key={doc.id}
                  to={`/judgments/${doc.id}`}
                  className="group flex items-center justify-between gap-3 px-6 py-3.5 transition-colors hover:bg-muted/45"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium text-foreground transition-colors group-hover:text-[var(--color-link)]">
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
                    <span className="flex size-7 items-center justify-center rounded-full bg-muted/60 text-muted-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                      <ArrowRight className="size-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <div className="space-y-4 lg:col-span-5">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Research projects</CardTitle>
              <Link
                to="/workspace/projects"
                className="text-[12px] font-medium text-[var(--color-link)] hover:underline"
              >
                View all
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5 p-5">
              {data.projects.length === 0 ? (
                <div className="py-3 text-center">
                  <p className="text-[12px] text-muted-foreground">
                    No projects yet. Group findings around a legal question.
                  </p>
                  <Button variant="outline" size="pill-sm" className="mt-3" asChild>
                    <Link to="/workspace/projects">
                      <FolderKanban /> Create project
                    </Link>
                  </Button>
                </div>
              ) : (
                data.projects.map((project, index) => (
                  <Link
                    key={project.id}
                    to={`/workspace/projects/${project.id}`}
                    className={cn(
                      'block rounded-2xl border p-3.5 transition-all duration-150',
                      index === 0
                        ? 'border-primary/15 bg-primary text-primary-foreground shadow-xs hover:opacity-95'
                        : 'border-border/75 bg-muted/35 hover:border-border hover:bg-muted/65',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[13px] font-semibold">{project.name}</p>
                      {project.status !== 'ACTIVE' ? (
                        <span
                          className={cn(
                            'shrink-0 text-[10.5px] font-medium',
                            index === 0 ? 'opacity-80' : 'text-muted-foreground',
                          )}
                        >
                          {titleCase(project.status)}
                        </span>
                      ) : null}
                    </div>
                    <p
                      className={cn(
                        'mt-1 text-[11.5px] tabular-nums',
                        index === 0 ? 'opacity-80' : 'text-muted-foreground',
                      )}
                    >
                      {project.documentCount} judgments · {project.citationCount} citations · {project.noteCount} notes
                    </p>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Workspace status & activity</CardTitle>
              <AlertTriangle className={cn('size-4', data.documents.failed > 0 ? 'text-destructive' : 'hidden')} />
            </CardHeader>
            <CardContent className="space-y-4 p-5">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex items-center justify-between rounded-xl bg-muted/55 px-3 py-2 text-[12px]">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <BrainCircuit className="size-3.5" /> Assistant
                  </span>
                  {!data.ai.available || !data.ai.assistantReady ? (
                    <Badge variant="danger" dot>
                      Offline
                    </Badge>
                  ) : (
                    <span className="font-medium text-foreground">
                      {data.ai.demoMode ? 'Sample' : 'Available'}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between rounded-xl bg-muted/55 px-3 py-2 text-[12px]">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Database className="size-3.5" /> Search
                  </span>
                  {!data.ai.available || !data.ai.searchReady ? (
                    <Badge variant="danger" dot>
                      Offline
                    </Badge>
                  ) : (
                    <span className="font-medium text-foreground">
                      {data.ai.demoMode ? 'Sample' : 'Available'}
                    </span>
                  )}
                </div>
              </div>

              {data.recentActivity.length === 0 ? (
                <p className="py-1 text-[12px] text-muted-foreground">No activity recorded yet.</p>
              ) : (
                <ol className="space-y-2.5">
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
