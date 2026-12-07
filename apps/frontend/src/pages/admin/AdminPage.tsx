import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { notify } from '@/lib/notify';
import type { AdminStats } from '@/types/api';
import { Button, PageHeader } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlays';
import type { AdminJobRow, AdminUserRow, AuditRow, HealthData, SettingRow, UsageData } from '@/components/admin/admin.types';
import { AdminOverviewTab } from '@/components/admin/AdminOverviewTab';
import { AdminJobsTab, AdminUsersTab } from '@/components/admin/AdminUsersJobsTabs';
import { AdminAuditTab, AdminSettingsTab, AdminUsageTab } from '@/components/admin/AdminUsageAuditSettingsTabs';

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
  const health = useQuery({ queryKey: ['admin', 'health'], queryFn: () => api<HealthData>('/admin/health'), enabled: tab === 'overview' });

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
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, string> }) =>
      api(`/admin/users/${id}`, { method: 'PATCH', json: patch }),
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

  const settings = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api<{ items: SettingRow[] }>('/admin/settings'),
    enabled: tab === 'settings',
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Admin panel"
        description="Platform-wide metadata, processing jobs, usage activity, audit trail and runtime settings."
        breadcrumbs={[{ label: 'Account' }, { label: 'Admin' }]}
        actions={
          <Button variant="outline" size="pill-sm" onClick={() => void queryClient.invalidateQueries()}>
            <RefreshCw /> Refresh
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4 flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="jobs">Processing jobs</TabsTrigger>
          <TabsTrigger value="usage">Usage</TabsTrigger>
          <TabsTrigger value="audit">Audit log</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <AdminOverviewTab
            overview={stats.data}
            statsLoading={stats.isLoading}
            statsError={stats.error}
            healthData={health.data}
            healthLoading={health.isLoading}
            healthError={health.error}
          />
        </TabsContent>

        <TabsContent value="users">
          <AdminUsersTab
            data={users.data}
            isLoading={users.isLoading}
            userQuery={userQuery}
            onUserQueryChange={(val) => {
              setUserQuery(val);
              setUserPage(1);
            }}
            userRole={userRole}
            onUserRoleChange={(val) => {
              setUserRole(val);
              setUserPage(1);
            }}
            userStatus={userStatus}
            onUserStatusChange={(val) => {
              setUserStatus(val);
              setUserPage(1);
            }}
            onPageChange={setUserPage}
            onUpdateUser={(id, patch) => updateUser.mutate({ id, patch })}
          />
        </TabsContent>

        <TabsContent value="jobs">
          <AdminJobsTab
            data={jobs.data}
            isLoading={jobs.isLoading}
            jobStatus={jobStatus}
            onJobStatusChange={(val) => {
              setJobStatus(val);
              setJobPage(1);
            }}
            onPageChange={setJobPage}
            onRetryJob={(id) => retryJob.mutate(id)}
            retryingId={retryJob.variables}
            retryingPending={retryJob.isPending}
          />
        </TabsContent>

        <TabsContent value="usage">
          <AdminUsageTab
            usage={usage.data}
            isLoading={usage.isLoading}
            usageDays={usageDays}
            onUsageDaysChange={setUsageDays}
          />
        </TabsContent>

        <TabsContent value="audit">
          <AdminAuditTab
            data={audit.data}
            isLoading={audit.isLoading}
            auditQuery={auditQuery}
            onAuditQueryChange={(val) => {
              setAuditQuery(val);
              setAuditPage(1);
            }}
            onPageChange={setAuditPage}
          />
        </TabsContent>

        <TabsContent value="settings">
          <AdminSettingsTab settings={settings.data?.items} isLoading={settings.isLoading} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
