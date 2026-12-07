import { RefreshCw } from 'lucide-react';
import { formatDate, relativeTime, titleCase } from '@/lib/utils';
import { Badge, Button, Card, CardContent, EmptyState, Skeleton } from '@/components/ui/card';
import { SearchField } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AdminJobRow, AdminUserRow } from './admin.types';

const ROW_SKELETONS = ['row-skel-1', 'row-skel-2', 'row-skel-3', 'row-skel-4', 'row-skel-5'] as const;

interface AdminUsersTabProps {
  data: { items: AdminUserRow[]; total: number; page: number; limit: number } | undefined;
  isLoading: boolean;
  userQuery: string;
  onUserQueryChange: (value: string) => void;
  userRole: string;
  onUserRoleChange: (value: string) => void;
  userStatus: string;
  onUserStatusChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onUpdateUser: (id: string, patch: Record<string, string>) => void;
}

export function AdminUsersTab({
  data,
  isLoading,
  userQuery,
  onUserQueryChange,
  userRole,
  onUserRoleChange,
  userStatus,
  onUserStatusChange,
  onPageChange,
  onUpdateUser,
}: AdminUsersTabProps) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2.5 p-4">
          <div className="min-w-[240px] flex-1">
            <SearchField
              pill
              value={userQuery}
              onChange={onUserQueryChange}
              onClear={() => onUserQueryChange('')}
              placeholder="Search email or name"
              aria-label="Search users"
            />
          </div>
          <Select value={userRole} onValueChange={onUserRoleChange}>
            <SelectTrigger className="w-[170px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              {['USER', 'RESEARCHER', 'ADMIN', 'SUPER_ADMIN'].map((role) => (
                <SelectItem key={role} value={role}>
                  {titleCase(role)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={userStatus} onValueChange={onUserStatusChange}>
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

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-4">
            {ROW_SKELETONS.map((key) => (
              <Skeleton key={key} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : data?.items.length === 0 ? (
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
              {data?.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="max-w-[260px]">
                    <p className="truncate text-[13px] font-medium text-foreground">{row.fullName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {row.email} ({row.emailVerifiedAt ? 'verified' : 'unverified'})
                    </p>
                  </TableCell>
                  <TableCell>
                    <Select value={row.role} onValueChange={(value) => onUpdateUser(row.id, { role: value })}>
                      <SelectTrigger className="h-7.5 w-[150px] text-[11.5px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {['USER', 'RESEARCHER', 'ADMIN', 'SUPER_ADMIN'].map((role) => (
                          <SelectItem key={role} value={role}>
                            {titleCase(role)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select value={row.status} onValueChange={(value) => onUpdateUser(row.id, { status: value })}>
                      <SelectTrigger className="h-7.5 w-[130px] text-[11.5px]">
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
                  <TableCell className="text-[12px] text-muted-foreground tabular-nums">
                    {row._count.documents} docs, {row._count.chatSessions} chats
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground">
                    {row.lastLoginAt ? relativeTime(row.lastLoginAt) : 'Never'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground tabular-nums">
                    {formatDate(row.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <PaginationBar
          pagination={
            data
              ? {
                  total: data.total,
                  page: data.page,
                  limit: data.limit,
                  totalPages: Math.ceil(data.total / data.limit),
                  hasNext: data.page * data.limit < data.total,
                  hasPrev: data.page > 1,
                }
              : undefined
          }
          onPageChange={onPageChange}
          label="Users"
        />
      </Card>
    </div>
  );
}

interface AdminJobsTabProps {
  data: { items: AdminJobRow[]; total: number; page: number; limit: number } | undefined;
  isLoading: boolean;
  jobStatus: string;
  onJobStatusChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onRetryJob: (jobId: string) => void;
  retryingId?: string;
  retryingPending: boolean;
}

export function AdminJobsTab({
  data,
  isLoading,
  jobStatus,
  onJobStatusChange,
  onPageChange,
  onRetryJob,
  retryingId,
  retryingPending,
}: AdminJobsTabProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select value={jobStatus} onValueChange={onJobStatusChange}>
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
        <p className="text-[11.5px] text-muted-foreground">Refreshes every 10 seconds on this tab.</p>
      </div>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-4">
            {ROW_SKELETONS.map((key) => (
              <Skeleton key={key} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        ) : data?.items.length === 0 ? (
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
              {data?.items.map((job) => (
                <TableRow key={job.id}>
                  <TableCell className="max-w-[240px]">
                    <p className="truncate text-[12.5px] font-medium text-foreground">{job.documentTitle}</p>
                    <p className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {job.error ?? `${job.progress}% complete (${job.logCount} log entries)`}
                    </p>
                  </TableCell>
                  <TableCell className="max-w-[180px] truncate text-[11.5px] text-muted-foreground">
                    {job.ownerEmail}
                  </TableCell>
                  <TableCell>
                    {job.status === 'COMPLETED' ? (
                      <span className="text-[12px] text-muted-foreground">{titleCase(job.status)}</span>
                    ) : (
                      <Badge
                        variant={
                          job.status === 'FAILED'
                            ? 'danger'
                            : job.status === 'ACTIVE'
                              ? 'primary'
                              : 'warning'
                        }
                        dot
                      >
                        {titleCase(job.status)}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-[11.5px] text-muted-foreground">{job.stage.replace(/_/g, ' ')}</TableCell>
                  <TableCell className="tabular-nums text-[12px]">{job.attempts}</TableCell>
                  <TableCell className="whitespace-nowrap text-[11.5px] text-muted-foreground">
                    {relativeTime(job.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="outline"
                      size="pill-sm"
                      disabled={['QUEUED', 'ACTIVE'].includes(job.status)}
                      loading={retryingPending && retryingId === job.id}
                      onClick={() => onRetryJob(job.id)}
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
            data
              ? {
                  total: data.total,
                  page: data.page,
                  limit: data.limit,
                  totalPages: Math.ceil(data.total / data.limit),
                  hasNext: data.page * data.limit < data.total,
                  hasPrev: data.page > 1,
                }
              : undefined
          }
          onPageChange={onPageChange}
          label="Jobs"
        />
      </Card>
    </div>
  );
}
