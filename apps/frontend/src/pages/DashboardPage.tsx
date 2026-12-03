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
  BrainCircuit,
  CheckCircle2,
  Database,
  FileStack,
  HardDrive,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatBytes, formatDate, relativeTime, titleCase } from '@/lib/utils';
import type { DashboardData } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Progress, Skeleton, StatusBadge } from '@/components/ui/card';

function Stat({
  label,
  value,
  hint,
  icon,
  to,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: React.ReactNode;
  to?: string;
}) {
  const body = (
    <Card className="h-full transition-colors hover:border-primary/40">
      <CardContent className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">{icon}</div>
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="mt-0.5 text-xl font-semibold tabular-nums">{value}</p>
          {hint ? <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{hint}</p> : null}
        </div>
      </CardContent>
    </Card>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

export function DashboardPage() {
  const { data, isLoading, isError, refetch, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardData>('/dashboard'),
  });

  if (isLoading) {
    return (
      <div>
        <PageHeader title="Dashboard" description="Your judgment library, research activity and AI service status." />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-[92px] w-full" />
          ))}
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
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
          <button type="button" className="underline" onClick={() => void refetch()}>
            Try again
          </button>
        </Alert>
      </div>
    );
  }

  const chartData = data.processingActivity.map((day) => ({
    ...day,
    label: new Date(day.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
  }));
  const hasActivity = chartData.some((day) => day.uploaded + day.processed + day.failed > 0);
  const usagePercent = data.usage.tokenLimit > 0 ? (data.usage.tokensUsed / data.usage.tokenLimit) * 100 : 0;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Your judgment library, research activity and AI service status."
        breadcrumbs={[{ label: 'Legal Research Assistant' }, { label: 'Dashboard' }]}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link to="/search">
                <Search /> Search library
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

      {data.documents.ocrRequired > 0 ? (
        <div className="mb-4">
          <Alert variant="warning" title="Scanned judgments need attention">
            {data.documents.ocrRequired} document{data.documents.ocrRequired === 1 ? '' : 's'} could not be processed
            because OCR is disabled on this deployment.{' '}
            <Link className="underline" to="/judgments/processing">
              Review processing status
            </Link>
          </Alert>
        </div>
      ) : null}

      {data.ai.providers?.llm.devProvider ? (
        <div className="mb-4">
          <Alert variant="warning" title="Development AI provider is active">
            Answers are extracted from retrieved passages without a generative model. Configure an OpenRouter model or
            another hosted provider for reasoning-quality answers.
          </Alert>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total judgments" value={data.documents.total} hint={`${data.documents.processed} processed`} icon={<FileStack className="size-4" />} to="/judgments" />
        <Stat label="Processing now" value={data.documents.processing} hint={`${data.documents.failed} failed`} icon={<Loader2 className="size-4" />} to="/judgments/processing" />
        <Stat label="Research queries" value={data.research.total} hint={`${data.research.queries} searches · ${data.research.chatQuestions} questions`} icon={<MessageSquare className="size-4" />} to="/search/history" />
        <Stat label="Storage used" value={formatBytes(data.storage.bytesUsed)} hint={`${data.storage.documents} documents`} icon={<HardDrive className="size-4" />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>Document processing activity</CardTitle>
              <p className="text-xs text-muted-foreground">Background jobs created in the last 14 days</p>
            </div>
            <Badge variant={data.queue.ok ? 'success' : 'danger'}>
              Queue {data.queue.ok ? `${data.queue.waiting} waiting · ${data.queue.active} active` : 'unavailable'}
            </Badge>
          </CardHeader>
          <CardContent className="pt-4">
            {hasActivity ? (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="processed" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#1d4ed8" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="#1d4ed8" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} interval={2} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                    <RechartsTooltip
                      contentStyle={{ fontSize: 12, borderRadius: 6, borderColor: '#e4e4e7' }}
                      labelStyle={{ fontSize: 11 }}
                    />
                    <Area type="monotone" dataKey="processed" name="Processed" stroke="#1d4ed8" fill="url(#processed)" strokeWidth={2} />
                    <Area type="monotone" dataKey="failed" name="Failed" stroke="#dc2626" fill="transparent" strokeWidth={1.5} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No processing activity yet"
                description="Upload a judgment to start the extraction, chunking and embedding pipeline."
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

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>AI service status</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <BrainCircuit className="size-3.5" /> Language model
                </span>
                <Badge variant={!data.ai.available || !data.ai.providers?.llm.configured ? 'danger' : data.ai.providers.llm.devProvider ? 'warning' : 'success'}>
                  {!data.ai.available
                    ? 'Service offline'
                    : !data.ai.providers?.llm.configured
                      ? 'Not configured'
                      : data.ai.providers.llm.devProvider
                        ? 'Development'
                        : data.ai.providers.llm.provider}
                </Badge>
              </div>
              <div className="flex items-center justify-between text-[12.5px]">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Database className="size-3.5" /> Embeddings
                </span>
                <Badge variant={!data.ai.available || !data.ai.providers?.embedding.configured ? 'danger' : data.ai.providers.embedding.devProvider ? 'warning' : 'success'}>
                  {!data.ai.available
                    ? 'Service offline'
                    : !data.ai.providers?.embedding.configured
                      ? 'Not configured'
                      : data.ai.providers.embedding.devProvider
                        ? 'Development'
                        : data.ai.providers.embedding.provider}
                </Badge>
              </div>
              <div className="rounded-md bg-muted/60 p-2.5 text-[11px] text-muted-foreground">
                <div className="flex justify-between">
                  <span>Today's AI usage</span>
                  <span className="font-medium text-foreground">
                    {data.usage.tokensUsed.toLocaleString()} / {data.usage.tokenLimit.toLocaleString()} tokens
                  </span>
                </div>
                <Progress value={usagePercent} className="mt-2" />
              </div>
              {data.ai.providers?.notes?.length ? (
                <p className="text-[11px] leading-relaxed text-muted-foreground">{data.ai.providers.notes[0]}</p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Research projects</CardTitle>
              <Link to="/workspace/projects" className="text-[11px] text-primary hover:underline">
                View all
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {data.projects.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">No projects yet. Create one to organise findings.</p>
              ) : (
                data.projects.map((project) => (
                  <Link key={project.id} to={`/workspace/projects/${project.id}`} className="block rounded-md border border-border px-2.5 py-2 hover:bg-muted/50">
                    <p className="truncate text-[12.5px] font-medium">{project.name}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {project.documentCount} judgments · {project.citationCount} citations · {project.noteCount} notes
                    </p>
                  </Link>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>Recent judgments</CardTitle>
            <Link to="/judgments" className="text-[11px] text-primary hover:underline">
              Open library
            </Link>
          </CardHeader>
          {data.recentDocuments.length === 0 ? (
            <CardContent>
              <EmptyState
                title="Your library is empty"
                description="Upload an Indian court judgment PDF to begin."
                action={
                  <Button size="sm" asChild>
                    <Link to="/judgments/upload">Upload judgment</Link>
                  </Button>
                }
              />
            </CardContent>
          ) : (
            <ul className="divide-y divide-border">
              {data.recentDocuments.map((doc) => (
                <li key={doc.id}>
                  <Link to={`/judgments/${doc.id}`} className="flex items-start justify-between gap-3 px-5 py-3 hover:bg-muted/40">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{doc.title}</p>
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {doc.court ?? 'Court not recorded'}
                        {doc.decisionDate ? ` · ${formatDate(doc.decisionDate)}` : ''} · {doc.pageCount} pages
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <StatusBadge status={doc.status} />
                      <ArrowRight className="size-3.5 text-muted-foreground" />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
          </CardHeader>
          <CardContent>
            {data.recentActivity.length === 0 ? (
              <p className="py-2 text-xs text-muted-foreground">No activity recorded yet.</p>
            ) : (
              <ol className="space-y-3">
                {data.recentActivity.map((entry) => (
                  <li key={entry.id} className="flex gap-2.5">
                    <span className="mt-1 flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <CheckCircle2 className="size-3" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[12.5px] leading-snug">
                        {titleCase(entry.action.replace(/\./g, ' ').replace(/_/g, ' '))}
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

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link to="/assistant/new">
            <Sparkles /> Ask a legal question
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to="/search/advanced">
            <Search /> Advanced research search
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link to="/analysis/summary">
            <FileStack /> Summarise a judgment
          </Link>
        </Button>
        {data.documents.failed > 0 ? (
          <Button variant="outline" size="sm" asChild>
            <Link to="/judgments/processing" className="text-destructive">
              <AlertTriangle /> Resolve failed processing
            </Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
