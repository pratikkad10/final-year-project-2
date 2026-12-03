import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Database, HardDrive, KeyRound, RefreshCw, Search, ShieldCheck, Users, XCircle } from 'lucide-react';
import { notify } from '@/lib/notify';
import { errorText } from '@/lib/errors';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '@/lib/api';
import { formatBytes, formatDate, formatDateTime, relativeTime, titleCase } from '@/lib/utils';
import type { AdminStats } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  role: 'USER' | 'RESEARCHER' | 'ADMIN' | 'SUPER_ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING' | 'DEACTIVATED';
  emailVerifiedAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  _count: { documents: number; chatSessions: number };
}

interface AdminJobRow {
  id: string;
  documentId: string;
  documentTitle: string;
  ownerEmail: string;
  status: string;
  stage: string;
  progress: number;
  attempts: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  logCount: number;
}

interface ProviderConfig {
  config?: {
    llm?: { provider: string; model: string | null; configured: boolean; devProvider: boolean };
    embedding?: { provider: string; model: string | null; configured: boolean; dimensions: number; devProvider: boolean };
    reranker?: { provider: string; configured: boolean };
    notes?: string[];
    error?: string;
  };
  providers?: Array<{ id: string; name: string; kind: string; isActive: boolean; models?: Array<{ name: string; isDefault: boolean }> }>;
}

interface UsageData {
  daily: Array<{ day: string; tokens: number; calls: number }>;
  byKind: Array<{ kind: string; tokens: number; calls: number }>;
  byModel: Array<{ provider: string; model: string; tokens: number; calls: number }>;
  topUsers: Array<{ userId: string | null; email: string; name: string; tokens: number }>;
}

interface AuditRow {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  createdAt: string;
  actor: { email: string; fullName: string } | null;
  metadata?: unknown;
}

interface SettingRow {
  id: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

interface HealthData {
  database: { ok: boolean; latencyMs: number };
  redis: { ok: boolean; latencyMs: number } | { ok: boolean };
  storage: { ok: boolean };
  queue: { ok: boolean; waiting?: number; active?: number; failed?: number };
  ai: { available: boolean; providers?: unknown };
  uptimeSeconds: number;
  memory: { rss: number; heapUsed: number };
  nodeVersion: string;
}

function AdminSettingEditor({ setting }: { setting: SettingRow }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(JSON.stringify(setting.value, null, 2));
  const save = useMutation({
    mutationFn: () => api(`/admin/settings/${setting.key}`, { method: 'PUT', json: { value: JSON.parse(draft) } }),
    onSuccess: () => {
      notify.success(`Setting “${setting.key}” saved`);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  return (
    <div className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[12px] font-medium">{setting.key}</p>
        <span className="text-[10.5px] text-muted-foreground">Updated {relativeTime(setting.updatedAt)}</span>
      </div>
      <Textarea rows={4} className="mt-2 font-mono text-[11.5px]" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <div className="mt-2 flex justify-end">
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            try {
              JSON.parse(draft);
            } catch {
              notify.error('Value must be valid JSON');
              return;
            }
            save.mutate();
          }}
          loading={save.isPending}
        >
          Save value
        </Button>
      </div>
    </div>
  );
}

export function AdminPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('overview');
  const [userQuery, setUserQuery] = useState('');
  const [userRole, setUserRole] = useState('all');
  const [userStatus, setUserStatus] = useState('all');
  const [userPage, setUserPage] = useState(1);
  const [jobStatus, setJobStatus] = useState('all');
  const [jobPage, setJobPage] = useState(1);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [usageDays, setUsageDays] = useState('14');

  const stats = useQuery({ queryKey: ['admin', 'stats'], queryFn: () => api<AdminStats>('/admin/stats') });
  const health = useQuery({ queryKey: ['admin', 'health'], queryFn: () => api<HealthData>('/admin/health'), enabled: tab === 'overview' || tab === 'providers' });

  const users = useQuery({
    queryKey: ['admin', 'users', userQuery, userRole, userStatus, userPage],
    queryFn: () =>
      api<{ items: AdminUserRow[]; total: number; page: number; limit: number }>(
        `/admin/users?page=${userPage}&limit=25${userQuery ? `&query=${encodeURIComponent(userQuery)}` : ''}${
          userRole !== 'all' ? `&role=${userRole}` : ''
        }${userStatus !== 'all' ? `&status=${userStatus}` : ''}`,
      ),
    enabled: tab === 'users',
  });

  const updateUser = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, string> }) => api(`/admin/users/${id}`, { method: 'PATCH', json: patch }),
    onSuccess: () => {
      notify.success('User updated');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const jobs = useQuery({
    queryKey: ['admin', 'jobs', jobStatus, jobPage],
    queryFn: () =>
      api<{ items: AdminJobRow[]; total: number; page: number; limit: number }>(
        `/admin/jobs?page=${jobPage}&limit=25${jobStatus !== 'all' ? `&status=${jobStatus}` : ''}`,
      ),
    enabled: tab === 'jobs',
    refetchInterval: tab === 'jobs' ? 10_000 : false,
  });

  const retryJob = useMutation({
    mutationFn: (jobId: string) => api(`/admin/jobs/${jobId}/retry`, { method: 'POST' }),
    onSuccess: () => {
      notify.success('Job re-queued');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'jobs'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const providers = useQuery({ queryKey: ['admin', 'providers'], queryFn: () => api<ProviderConfig>('/admin/providers'), enabled: tab === 'providers' });
  const testProvider = useMutation({
    mutationFn: (kind: 'llm' | 'embedding') => api<{ ok: boolean; message: string; latencyMs: number }>(`/admin/providers/${kind}/test`, { method: 'POST' }),
    onSuccess: (result) => {
      if (result.ok) notify.success('Connection successful', { description: `The provider answered in ${result.latencyMs} ms.` });
      else notify.error('The health check failed', { description: 'One or more services did not respond as expected. Review the server logs for details.' });
    },
    onError: (err: Error) => notify.error(err),
  });

  const usage = useQuery({
    queryKey: ['admin', 'usage', usageDays],
    queryFn: () => api<UsageData>(`/admin/usage?days=${usageDays}`),
    enabled: tab === 'usage',
  });

  const audit = useQuery({
    queryKey: ['admin', 'audit', auditQuery, auditPage],
    queryFn: () =>
      api<{ items: AuditRow[]; total: number; page: number; limit: number }>(
        `/admin/audit?page=${auditPage}&limit=30${auditQuery ? `&query=${encodeURIComponent(auditQuery)}` : ''}`,
      ),
    enabled: tab === 'audit',
  });

  const settings = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => api<{ items: SettingRow[] }>('/admin/settings'), enabled: tab === 'settings' });

  const overview = stats.data;

  return (
    <div>
      <PageHeader
        title="Admin panel"
        description="Platform-wide metadata, processing jobs, AI providers, usage, audit trail and runtime settings."
        breadcrumbs={[{ label: 'Account' }, { label: 'Admin' }]}
        actions={
          <Button variant="outline" size="sm" onClick={() => void queryClient.invalidateQueries()}>
            <RefreshCw /> Refresh
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-3 flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="jobs">Processing jobs</TabsTrigger>
          <TabsTrigger value="providers">AI providers</TabsTrigger>
          <TabsTrigger value="usage">Usage</TabsTrigger>
          <TabsTrigger value="audit">Audit log</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-3">
          {stats.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : overview ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  { label: 'Users', value: overview.users.total, hint: `${overview.users.byStatus.ACTIVE ?? 0} active`, icon: <Users className="size-4" /> },
                  { label: 'Judgments', value: overview.documents.total, hint: `${overview.documents.chunks.toLocaleString()} chunks`, icon: <Database className="size-4" /> },
                  { label: 'Processing jobs', value: overview.jobs.total, hint: `${overview.jobs.byStatus.FAILED ?? 0} failed`, icon: <Activity className="size-4" /> },
                  { label: 'Storage', value: formatBytes(overview.documents.bytesUsed), hint: overview.storage ? `${overview.storage.totalObjects} objects` : 'Bucket not reachable', icon: <HardDrive className="size-4" /> },
                  { label: 'Searches', value: overview.research.searches, hint: 'all time', icon: <Search className="size-4" /> },
                  { label: 'AI questions', value: overview.research.chatQuestions, hint: 'user messages', icon: <Activity className="size-4" /> },
                  { label: 'Tokens', value: overview.ai.totalTokens.toLocaleString(), hint: 'recorded usage', icon: <KeyRound className="size-4" /> },
                  { label: 'Published tiers', value: 'Local', hint: 'development build', icon: <ShieldCheck className="size-4" /> },
                ].map((stat) => (
                  <Card key={stat.label}>
                    <CardContent>
                      <div className="flex items-center justify-between">
                        <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">{stat.label}</p>
                        <span className="text-muted-foreground">{stat.icon}</span>
                      </div>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{typeof stat.value === 'number' ? stat.value.toLocaleString() : stat.value}</p>
                      <p className="text-[10.5px] text-muted-foreground">{stat.hint}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>System health</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1.5">
                    {health.isLoading ? (
                      <Skeleton className="h-24 w-full" />
                    ) : health.data ? (
                      [
                        ['Database', health.data.database.ok],
                        ['Redis / queue', health.data.redis.ok],
                        ['Object storage', health.data.storage.ok],
                        ['AI service', health.data.ai.available],
                      ].map(([label, ok]) => (
                        <p key={String(label)} className="flex items-center justify-between text-[12px]">
                          <span className="text-muted-foreground">{label}</span>
                          <Badge variant={ok ? 'success' : 'danger'}>{ok ? 'Operational' : 'Unavailable'}</Badge>
                        </p>
                      ))
                    ) : (
                      <Alert variant="danger" title="Health check failed">
                        {errorText(health.error, 'The health check could not be completed.')}
                      </Alert>
                    )}
                    {health.data ? (
                      <p className="pt-1 text-[10.5px] text-muted-foreground">
                        Node {health.data.nodeVersion} · uptime {Math.round(health.data.uptimeSeconds / 60)} min · RSS {formatBytes(health.data.memory.rss)}
                      </p>
                    ) : null}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Judgments by status</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {overview.documents.total === 0 ? (
                      <p className="text-[12px] text-muted-foreground">No documents uploaded yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {Object.entries(overview.documents.byStatus).map(([status, count]) => (
                          <p key={status} className="flex items-center justify-between text-[12px]">
                            <span className="text-muted-foreground">{titleCase(status)}</span>
                            <span className="tabular-nums">{count}</span>
                          </p>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </>
          ) : (
            <Alert variant="danger" title="Admin statistics unavailable">
              {errorText(stats.error, 'The admin statistics could not be loaded.')}
            </Alert>
          )}
        </TabsContent>

        <TabsContent value="users" className="space-y-3">
          <Card>
            <CardContent className="flex flex-wrap gap-2">
              <div className="relative min-w-[240px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={userQuery} onChange={(event) => setUserQuery(event.target.value)} placeholder="Search email or name…" className="pl-8" />
              </div>
              <Select value={userRole} onValueChange={setUserRole}>
                <SelectTrigger className="w-[170px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All roles</SelectItem>
                  {['USER', 'RESEARCHER', 'ADMIN', 'SUPER_ADMIN'].map((role) => (
                    <SelectItem key={role} value={role}>
                      {role.replace('_', ' ')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={userStatus} onValueChange={setUserStatus}>
                <SelectTrigger className="w-[170px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {['ACTIVE', 'PENDING', 'SUSPENDED', 'DEACTIVATED'].map((status) => (
                    <SelectItem key={status} value={status}>
                      {titleCase(status)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>
          <Card>
            {users.isLoading ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 5 }).map((_, index) => (
                  <Skeleton key={index} className="h-10 w-full" />
                ))}
              </div>
            ) : users.data?.items.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No users match" description="Adjust the search or filters." />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Library</TableHead>
                    <TableHead>Last sign in</TableHead>
                    <TableHead>Joined</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.data?.items.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="max-w-[260px]">
                        <p className="truncate text-[12.5px] font-medium">{row.fullName}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {row.email} {row.emailVerifiedAt ? '· verified' : '· unverified'}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Select value={row.role} onValueChange={(value) => updateUser.mutate({ id: row.id, patch: { role: value } })}>
                          <SelectTrigger className="h-7 w-[150px] text-[11px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {['USER', 'RESEARCHER', 'ADMIN', 'SUPER_ADMIN'].map((role) => (
                              <SelectItem key={role} value={role}>
                                {role.replace('_', ' ')}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Select value={row.status} onValueChange={(value) => updateUser.mutate({ id: row.id, patch: { status: value } })}>
                          <SelectTrigger className="h-7 w-[130px] text-[11px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {['ACTIVE', 'PENDING', 'SUSPENDED', 'DEACTIVATED'].map((status) => (
                              <SelectItem key={status} value={status}>
                                {titleCase(status)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="text-[11.5px] text-muted-foreground">
                        {row._count.documents} docs · {row._count.chatSessions} chats
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">
                        {row.lastLoginAt ? relativeTime(row.lastLoginAt) : 'Never'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">{formatDate(row.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <PaginationBar
              pagination={
                users.data
                  ? {
                      total: users.data.total,
                      page: users.data.page,
                      limit: users.data.limit,
                      totalPages: Math.ceil(users.data.total / users.data.limit),
                      hasNext: users.data.page * users.data.limit < users.data.total,
                      hasPrev: users.data.page > 1,
                    }
                  : undefined
              }
              onPageChange={setUserPage}
              label="Users"
            />
          </Card>
        </TabsContent>

        <TabsContent value="jobs" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Select value={jobStatus} onValueChange={setJobStatus}>
              <SelectTrigger className="w-[190px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All job statuses</SelectItem>
                {['QUEUED', 'ACTIVE', 'COMPLETED', 'FAILED', 'CANCELLED'].map((status) => (
                  <SelectItem key={status} value={status}>
                    {titleCase(status)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">Refreshes every 10 seconds on this tab.</p>
          </div>
          <Card>
            {jobs.isLoading ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 5 }).map((_, index) => (
                  <Skeleton key={index} className="h-10 w-full" />
                ))}
              </div>
            ) : jobs.data?.items.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No processing jobs" description="Uploads create jobs in this list." />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Judgment</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead className="w-24" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.data?.items.map((job) => (
                    <TableRow key={job.id}>
                      <TableCell className="max-w-[240px]">
                        <p className="truncate text-[12px] font-medium">{job.documentTitle}</p>
                        <p className="truncate text-[10.5px] text-muted-foreground">{job.error ?? `${job.progress}% · ${job.logCount} log entries`}</p>
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate text-[11px] text-muted-foreground">{job.ownerEmail}</TableCell>
                      <TableCell>
                        <Badge variant={job.status === 'FAILED' ? 'danger' : job.status === 'COMPLETED' ? 'success' : job.status === 'ACTIVE' ? 'primary' : 'warning'}>
                          {job.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">{job.stage.replace(/_/g, ' ')}</TableCell>
                      <TableCell className="tabular-nums text-[11.5px]">{job.attempts}</TableCell>
                      <TableCell className="whitespace-nowrap text-[11px] text-muted-foreground">{relativeTime(job.createdAt)}</TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={['QUEUED', 'ACTIVE'].includes(job.status)}
                          loading={retryJob.isPending && retryJob.variables === job.id}
                          onClick={() => retryJob.mutate(job.id)}
                        >
                          <RefreshCw /> Retry
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <PaginationBar
              pagination={
                jobs.data
                  ? {
                      total: jobs.data.total,
                      page: jobs.data.page,
                      limit: jobs.data.limit,
                      totalPages: Math.ceil(jobs.data.total / jobs.data.limit),
                      hasNext: jobs.data.page * jobs.data.limit < jobs.data.total,
                      hasPrev: jobs.data.page > 1,
                    }
                  : undefined
              }
              onPageChange={setJobPage}
              label="Jobs"
            />
          </Card>
        </TabsContent>

        <TabsContent value="providers" className="space-y-3">
          {providers.data?.config?.error ? (
            <Alert variant="danger" title="AI service unavailable">
              {providers.data.config.error}
            </Alert>
          ) : null}
          <div className="grid gap-3 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Large language model</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-[12px] text-muted-foreground">
                {providers.data?.config?.llm ? (
                  <>
                    <p className="flex items-center justify-between">
                      Provider <Badge variant="outline">{providers.data.config.llm.provider}</Badge>
                    </p>
                    <p className="flex items-center justify-between">
                      Model <span className="max-w-[200px] truncate text-foreground">{providers.data.config.llm.model ?? '—'}</span>
                    </p>
                    <p className="flex items-center justify-between">
                      Configuration{' '}
                      <Badge variant={providers.data.config.llm.configured ? 'success' : 'warning'}>
                        {providers.data.config.llm.configured ? 'Configured' : 'Not configured'}
                      </Badge>
                    </p>
                    {providers.data.config.llm.devProvider ? (
                      <Alert variant="warning" title="Development provider active">
                        Answers are extractive and labelled; no paid model calls are made.
                      </Alert>
                    ) : null}
                  </>
                ) : (
                  <Skeleton className="h-20 w-full" />
                )}
                <Button variant="outline" size="sm" className="w-full" onClick={() => testProvider.mutate('llm')} loading={testProvider.isPending && testProvider.variables === 'llm'}>
                  <KeyRound /> Test language model
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Embeddings</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-[12px] text-muted-foreground">
                {providers.data?.config?.embedding ? (
                  <>
                    <p className="flex items-center justify-between">
                      Provider <Badge variant="outline">{providers.data.config.embedding.provider}</Badge>
                    </p>
                    <p className="flex items-center justify-between">
                      Model <span className="max-w-[200px] truncate text-foreground">{providers.data.config.embedding.model ?? '—'}</span>
                    </p>
                    <p className="flex items-center justify-between">
                      Dimensions <span className="tabular-nums">{providers.data.config.embedding.dimensions}</span>
                    </p>
                    <p className="flex items-center justify-between">
                      Configuration{' '}
                      <Badge variant={providers.data.config.embedding.configured ? 'success' : 'warning'}>
                        {providers.data.config.embedding.configured ? 'Configured' : 'Not configured'}
                      </Badge>
                    </p>
                  </>
                ) : (
                  <Skeleton className="h-20 w-full" />
                )}
                <Button variant="outline" size="sm" className="w-full" onClick={() => testProvider.mutate('embedding')} loading={testProvider.isPending && testProvider.variables === 'embedding'}>
                  <KeyRound /> Test embeddings
                </Button>
              </CardContent>
            </Card>
          </div>

          {providers.data?.config?.notes?.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-[11.5px] text-muted-foreground">
                {providers.data.config.notes.map((note) => (
                  <p key={note}>• {note}</p>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Registered providers</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {(providers.data?.providers ?? []).length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No provider records in the database.</p>
              ) : (
                providers.data?.providers?.map((provider) => (
                  <div key={provider.id} className="flex items-center justify-between rounded-md border border-border p-2.5">
                    <div>
                      <p className="text-[12px] font-medium">
                        {provider.name} <Badge variant="outline">{provider.kind}</Badge>
                      </p>
                      <p className="text-[10.5px] text-muted-foreground">
                        {provider.models?.map((model) => `${model.name}${model.isDefault ? ' (default)' : ''}`).join(', ') || 'No models configured'}
                      </p>
                    </div>
                    <Badge variant={provider.isActive ? 'success' : 'default'}>{provider.isActive ? 'Active' : 'Inactive'}</Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <p className="text-[10.5px] text-muted-foreground">
            Provider credentials are supplied through server environment variables. The admin panel never stores or displays secrets.
          </p>
        </TabsContent>

        <TabsContent value="usage" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] text-muted-foreground">Recorded AI usage across the platform.</p>
            <Select value={usageDays} onValueChange={setUsageDays}>
              <SelectTrigger className="w-[150px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7">Last 7 days</SelectItem>
                <SelectItem value="14">Last 14 days</SelectItem>
                <SelectItem value="30">Last 30 days</SelectItem>
                <SelectItem value="90">Last 90 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Tokens per day</CardTitle>
            </CardHeader>
            <CardContent>
              {usage.isLoading ? (
                <Skeleton className="h-56 w-full" />
              ) : (usage.data?.daily.length ?? 0) === 0 ? (
                <EmptyState title="No usage recorded" description="AI calls will appear here once features are used." icon={<Activity className="size-5" />} />
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={usage.data?.daily}>
                      <defs>
                        <linearGradient id="adminTokens" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                      <XAxis dataKey="day" tick={{ fontSize: 10 }} stroke="var(--color-muted-foreground)" />
                      <YAxis tick={{ fontSize: 10 }} stroke="var(--color-muted-foreground)" />
                      <ChartTooltip contentStyle={{ fontSize: 12 }} />
                      <Area type="monotone" dataKey="tokens" stroke="var(--color-primary)" fill="url(#adminTokens)" strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>By feature</CardTitle>
              </CardHeader>
              <CardContent>
                {(usage.data?.byKind.length ?? 0) === 0 ? (
                  <p className="text-[12px] text-muted-foreground">No data.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Kind</TableHead>
                        <TableHead>Calls</TableHead>
                        <TableHead>Tokens</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {usage.data?.byKind.map((row) => (
                        <TableRow key={row.kind}>
                          <TableCell className="text-[11.5px]">{titleCase(row.kind)}</TableCell>
                          <TableCell className="tabular-nums text-[11.5px]">{row.calls}</TableCell>
                          <TableCell className="tabular-nums text-[11.5px]">{row.tokens.toLocaleString()}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Top users</CardTitle>
              </CardHeader>
              <CardContent>
                {(usage.data?.topUsers.length ?? 0) === 0 ? (
                  <p className="text-[12px] text-muted-foreground">No data.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {usage.data?.topUsers.map((row) => (
                      <li key={row.userId ?? row.email} className="flex items-center justify-between gap-2 py-1.5 text-[11.5px]">
                        <span className="truncate text-muted-foreground">{row.email}</span>
                        <span className="tabular-nums">{row.tokens.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="audit" className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={auditQuery} onChange={(event) => setAuditQuery(event.target.value)} placeholder="Filter by action or resource…" className="pl-8" />
          </div>
          <Card>
            {audit.isLoading ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-9 w-full" />
                ))}
              </div>
            ) : audit.data?.items.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No audit entries" description="Actions across the platform will be recorded here." />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Action</TableHead>
                    <TableHead>Resource</TableHead>
                    <TableHead>Actor</TableHead>
                    <TableHead>When</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {audit.data?.items.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="max-w-[260px]">
                        <p className="truncate font-mono text-[11.5px]">{row.action}</p>
                      </TableCell>
                      <TableCell className="max-w-[240px]">
                        <p className="truncate text-[11.5px]">{row.resourceType}</p>
                        {row.resourceId ? <p className="truncate font-mono text-[10px] text-muted-foreground">{row.resourceId}</p> : null}
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate text-[11px] text-muted-foreground">{row.actor?.email ?? 'System'}</TableCell>
                      <TableCell className="whitespace-nowrap text-[10.5px] text-muted-foreground" title={formatDateTime(row.createdAt)}>
                        {relativeTime(row.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <PaginationBar
              pagination={
                audit.data
                  ? {
                      total: audit.data.total,
                      page: audit.data.page,
                      limit: audit.data.limit,
                      totalPages: Math.ceil(audit.data.total / audit.data.limit),
                      hasNext: audit.data.page * audit.data.limit < audit.data.total,
                      hasPrev: audit.data.page > 1,
                    }
                  : undefined
              }
              onPageChange={setAuditPage}
              label="Entries"
            />
          </Card>
        </TabsContent>

        <TabsContent value="settings" className="space-y-3">
          <Alert variant="info" title="Runtime configuration">
            These values are stored in the database and read by the server. Provider keys are environment variables and are intentionally not editable here.
          </Alert>
          {settings.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : settings.data?.items.length === 0 ? (
            <EmptyState title="No settings" description="System settings will appear here after seeding." icon={<XCircle className="size-5" />} />
          ) : (
            <div className="space-y-2">
              {settings.data?.items.map((setting) => (
                <AdminSettingEditor key={setting.id} setting={setting} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
