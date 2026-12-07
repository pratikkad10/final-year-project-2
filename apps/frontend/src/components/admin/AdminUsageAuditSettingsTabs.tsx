import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, XCircle } from 'lucide-react';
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
import { notify } from '@/lib/notify';
import { formatDateTime, relativeTime, titleCase } from '@/lib/utils';
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Skeleton } from '@/components/ui/card';
import { SearchField, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/overlays';
import { PaginationBar, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AuditRow, SettingRow, UsageData } from './admin.types';

const AUDIT_SKELETONS = ['aud-1', 'aud-2', 'aud-3', 'aud-4', 'aud-5', 'aud-6'] as const;

function AdminUsageTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ value?: number }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-2xl border border-border/80 bg-card px-3.5 py-2.5 text-[12px] shadow-md">
      <p className="font-medium text-foreground">{label}</p>
      <p className="mt-0.5 text-muted-foreground tabular-nums">{payload[0]?.value ?? 0} requests</p>
    </div>
  );
}

interface AdminUsageTabProps {
  usage: UsageData | undefined;
  isLoading: boolean;
  usageDays: string;
  onUsageDaysChange: (value: string) => void;
}

export function AdminUsageTab({ usage, isLoading, usageDays, onUsageDaysChange }: AdminUsageTabProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] text-muted-foreground">Recorded assistant activity across the platform.</p>
        <Select value={usageDays} onValueChange={onUsageDaysChange}>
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
          <CardTitle>Requests per day</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-56 w-full rounded-lg" />
          ) : (usage?.daily.length ?? 0) === 0 ? (
            <EmptyState
              title="No usage recorded"
              description="Activity will appear here once assistant features are used."
              icon={<Activity className="size-5" />}
            />
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={usage?.daily}>
                  <defs>
                    <linearGradient id="adminActivity" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--color-brand-sky)" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="var(--color-brand-sky)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} stroke="var(--color-muted-foreground)" />
                  <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} stroke="var(--color-muted-foreground)" />
                  <ChartTooltip content={<AdminUsageTooltip />} />
                  <Area type="monotone" dataKey="calls" stroke="var(--color-brand-sky)" fill="url(#adminActivity)" strokeWidth={2.2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>By feature</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {(usage?.byKind.length ?? 0) === 0 ? (
              <p className="text-[12.5px] text-muted-foreground">No data.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Feature</TableHead>
                    <TableHead className="text-right">Requests</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {usage?.byKind.map((row) => (
                    <TableRow key={row.kind}>
                      <TableCell className="text-[12px] font-medium">{titleCase(row.kind)}</TableCell>
                      <TableCell className="text-right tabular-nums text-[12px]">{row.calls.toLocaleString()}</TableCell>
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
            {(usage?.topUsers.length ?? 0) === 0 ? (
              <p className="text-[12.5px] text-muted-foreground">No data.</p>
            ) : (
              <ul className="divide-y divide-border">
                {usage?.topUsers.map((row) => (
                  <li key={row.userId ?? row.email} className="flex items-center justify-between gap-2 py-2.5 text-[12px]">
                    <span className="truncate font-medium text-foreground">{row.email}</span>
                    <span className="tabular-nums text-muted-foreground">{row.calls.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

interface AdminAuditTabProps {
  data: { items: AuditRow[]; total: number; page: number; limit: number } | undefined;
  isLoading: boolean;
  auditQuery: string;
  onAuditQueryChange: (value: string) => void;
  onPageChange: (page: number) => void;
}

export function AdminAuditTab({ data, isLoading, auditQuery, onAuditQueryChange, onPageChange }: AdminAuditTabProps) {
  return (
    <div className="space-y-4">
      <div className="max-w-sm">
        <SearchField
          pill
          value={auditQuery}
          onChange={onAuditQueryChange}
          onClear={() => onAuditQueryChange('')}
          placeholder="Filter by action or resource"
          aria-label="Filter audit log"
        />
      </div>

      <Card className="overflow-hidden">
        {isLoading ? (
          <div className="space-y-2 p-4">
            {AUDIT_SKELETONS.map((key) => (
              <Skeleton key={key} className="h-9 w-full rounded-lg" />
            ))}
          </div>
        ) : data?.items.length === 0 ? (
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
              {data?.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="max-w-[260px]">
                    <p className="truncate font-mono text-[11.5px] font-medium text-foreground">{row.action}</p>
                  </TableCell>
                  <TableCell className="max-w-[240px]">
                    <p className="truncate text-[12px] text-foreground">{row.resourceType}</p>
                    {row.resourceId ? (
                      <p className="truncate font-mono text-[10.5px] text-muted-foreground">{row.resourceId}</p>
                    ) : null}
                  </TableCell>
                  <TableCell className="max-w-[200px] truncate text-[11.5px] text-muted-foreground">
                    {row.actor?.email ?? 'System'}
                  </TableCell>
                  <TableCell
                    className="whitespace-nowrap text-[11px] text-muted-foreground"
                    title={formatDateTime(row.createdAt)}
                  >
                    {relativeTime(row.createdAt)}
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
          label="Entries"
        />
      </Card>
    </div>
  );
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
    <Card>
      <CardContent className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-[12.5px] font-semibold text-foreground">{setting.key}</p>
          <span className="text-[11px] text-muted-foreground">Updated {relativeTime(setting.updatedAt)}</span>
        </div>
        <Textarea rows={4} className="mt-2.5 font-mono text-[11.5px]" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <div className="mt-2.5 flex justify-end">
          <Button
            size="pill-sm"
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
      </CardContent>
    </Card>
  );
}

export function AdminSettingsTab({ settings, isLoading }: { settings: SettingRow[] | undefined; isLoading: boolean }) {
  return (
    <div className="space-y-4">
      <Alert variant="info" title="Platform configuration">
        Configuration values are stored on the server. Private service credentials are managed securely and remain hidden.
      </Alert>
      {isLoading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : (settings?.length ?? 0) === 0 ? (
        <EmptyState
          title="No settings"
          description="System settings will appear here after seeding."
          icon={<XCircle className="size-5" />}
        />
      ) : (
        <div className="space-y-3">
          {settings?.map((setting) => (
            <AdminSettingEditor key={setting.id} setting={setting} />
          ))}
        </div>
      )}
    </div>
  );
}
