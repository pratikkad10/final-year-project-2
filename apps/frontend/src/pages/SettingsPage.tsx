import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  FolderKanban,
  Laptop,
  LockKeyhole,
  LogOut,
  MailCheck,
  MessageSquare,
  Moon,
  ShieldCheck,
  Sun,
  UserRound,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { formatDateTime, friendlyDeviceName, relativeTime, titleCase } from '@/lib/utils';
import type { User } from '@/types/api';
import { useAuth } from '@/contexts/auth';
import { useTheme } from '@/contexts/theme';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  PageHeader,
  Skeleton,
} from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/overlays';
import { LinkedAccountsCard, TwoFactorCard } from '@/components/SecuritySettings';

interface SessionItem {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export function SettingsPage() {
  const { user, refreshUser, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);

  const { data: sessions, isLoading: sessionsLoading } = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => api<{ items: SessionItem[] }>('/auth/sessions'),
  });

  const profile = useMutation({
    mutationFn: () => api<User>('/auth/me', { method: 'PATCH', json: { fullName: fullName.trim() } }),
    onSuccess: async () => {
      notify.success('Profile updated');
      await refreshUser();
    },
    onError: (err: Error) => notify.error(err),
  });

  const resend = useMutation({
    mutationFn: () => api<{ message?: string; devVerificationToken?: string }>('/auth/resend-verification', { method: 'POST' }),
    onSuccess: (result) => {
      notify.success('Verification email sent', { description: 'Open the link in the email to verify your address.' });
      if (result.devVerificationToken) {
        setVerifyInfo(`Development verification link: /auth/verify-email?token=${result.devVerificationToken}`);
      }
    },
    onError: (err: Error) => notify.error(err),
  });

  const password = useMutation({
    mutationFn: () =>
      api('/auth/change-password', {
        method: 'POST',
        json: { currentPassword: passwords.currentPassword, newPassword: passwords.newPassword },
      }),
    onSuccess: async () => {
      notify.success('Password changed. Please sign in again.');
      setPasswords({ currentPassword: '', newPassword: '', confirm: '' });
      await logout();
      navigate('/auth/login', { replace: true });
    },
    onError: (err: Error) => notify.error(err),
  });

  const revoke = useMutation({
    mutationFn: (sessionId: string) => api(`/auth/sessions/${sessionId}`, { method: 'DELETE' }),
    onSuccess: async (_result, sessionId) => {
      const current = sessions?.items.find((item) => item.id === sessionId)?.current;
      notify.success('Session revoked');
      if (current) {
        await logout();
        navigate('/auth/login', { replace: true });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
    onError: (err: Error) => notify.error(err),
  });

  const logoutAll = useMutation({
    mutationFn: () => api<{ revokedSessions: number }>('/auth/logout-all', { method: 'POST' }),
    onSuccess: async (result) => {
      notify.success(`${quantity(result.revokedSessions, 'session')} signed out`);
      await logout();
      navigate('/auth/login', { replace: true });
    },
    onError: (err: Error) => notify.error(err),
  });

  const submitPassword = () => {
    if (user?.hasPassword && !passwords.currentPassword) {
      notify.error('Enter your current password');
      return;
    }
    if (passwords.newPassword !== passwords.confirm) {
      notify.error('New passwords do not match');
      return;
    }
    if (passwords.newPassword.length < 8 || !/[A-Za-z]/.test(passwords.newPassword) || !/[0-9]/.test(passwords.newPassword)) {
      notify.error('Password must be at least 8 characters and contain a letter and a number');
      return;
    }
    password.mutate();
  };

  if (!user) return <Skeleton className="h-64 w-full rounded-xl" />;

  const initials = (user.fullName || user.email)
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description="Manage your profile, sign-in credentials, active sessions and display preferences."
        breadcrumbs={[{ label: 'Account' }, { label: 'Settings' }]}
      />

      {/* Account overview strip */}
      <Card>
        <CardContent className="flex flex-col justify-between gap-4 p-5 md:flex-row md:items-center">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-[15px] font-semibold text-primary">
              {initials || 'LR'}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-[15px] font-semibold text-foreground">{user.fullName}</p>
                <Badge variant="outline">{titleCase(user.role)}</Badge>
                {user.emailVerified ? (
                  <Badge variant="success" dot>
                    Email verified
                  </Badge>
                ) : (
                  <Badge variant="warning" dot>
                    Email not verified
                  </Badge>
                )}
                {user.twoFactorEnabled ? (
                  <Badge variant="success" dot>
                    Two-factor active
                  </Badge>
                ) : null}
                {user.organization ? <Badge variant="default">{user.organization.name}</Badge> : null}
              </div>
              <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{user.email}</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 border-t border-border pt-3 text-left md:border-t-0 md:border-l md:pt-0 md:pl-5">
            <div>
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <FileText className="size-3" /> Judgments
              </p>
              <p className="mt-0.5 text-[15px] font-semibold text-foreground tabular-nums">
                {user.counts?.documents ?? 0}
              </p>
            </div>
            <div>
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <MessageSquare className="size-3" /> Chats
              </p>
              <p className="mt-0.5 text-[15px] font-semibold text-foreground tabular-nums">
                {user.counts?.chatSessions ?? 0}
              </p>
            </div>
            <div>
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <FolderKanban className="size-3" /> Projects
              </p>
              <p className="mt-0.5 text-[15px] font-semibold text-foreground tabular-nums">
                {user.counts?.researchProjects ?? 0}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground">
                <UserRound className="size-4" />
              </span>
              Profile
            </CardTitle>
            <CardDescription>Your workspace display name and verification details.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            <Field label="Full name">
              <Input value={fullName} onChange={(event) => setFullName(event.target.value)} />
            </Field>
            <Field label="Email address" hint="Email changes are not supported here.">
              <Input value={user.email} readOnly disabled />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-muted-foreground">Member since {formatDateTime(user.createdAt)}</p>
              <Button
                size="sm"
                onClick={() => profile.mutate()}
                loading={profile.isPending}
                disabled={fullName.trim().length < 2 || fullName.trim() === user.fullName}
              >
                Save profile
              </Button>
            </div>
            {!user.emailVerified ? (
              <div className="rounded-lg border border-border border-l-[3px] border-l-amber-500 bg-muted/40 p-3.5 text-[12px] text-foreground">
                <p className="font-medium">Verify your email to secure your account.</p>
                <p className="mt-0.5 text-muted-foreground">
                  Verification is required for sensitive actions such as password resets.
                </p>
                <Button variant="outline" size="sm" className="mt-2.5" onClick={() => resend.mutate()} loading={resend.isPending}>
                  <MailCheck /> Resend verification email
                </Button>
                {verifyInfo ? <p className="mt-2 break-all font-mono text-[10.5px]">{verifyInfo}</p> : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground">
                <LockKeyhole className="size-4" />
              </span>
              Password
            </CardTitle>
            <CardDescription>Keep your workspace password strong and unique.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5">
            {user.hasPassword ? (
              <Field label="Current password">
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={passwords.currentPassword}
                  onChange={(event) => setPasswords((current) => ({ ...current, currentPassword: event.target.value }))}
                />
              </Field>
            ) : (
              <p className="rounded-lg border border-border bg-muted/35 px-3 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
                You currently sign in with Google or Microsoft and have no password yet. Setting one gives you another
                way to sign in anytime.
              </p>
            )}
            <Field label="New password" hint="At least 8 characters with a letter and a number.">
              <Input
                type="password"
                autoComplete="new-password"
                value={passwords.newPassword}
                onChange={(event) => setPasswords((current) => ({ ...current, newPassword: event.target.value }))}
              />
            </Field>
            <Field label="Confirm new password">
              <Input
                type="password"
                autoComplete="new-password"
                value={passwords.confirm}
                onChange={(event) => setPasswords((current) => ({ ...current, confirm: event.target.value }))}
              />
            </Field>
            <div className="flex items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-muted-foreground">Changing your password signs out all sessions.</p>
              <Button
                size="sm"
                onClick={submitPassword}
                loading={password.isPending}
                disabled={(user.hasPassword && !passwords.currentPassword) || !passwords.newPassword || !passwords.confirm}
              >
                {user.hasPassword ? 'Update password' : 'Set password'}
              </Button>
            </div>
          </CardContent>
        </Card>

        <TwoFactorCard />

        <LinkedAccountsCard />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground">
                <Laptop className="size-4" />
              </span>
              Active sessions
            </CardTitle>
            <CardDescription>Devices currently signed in to your research workspace.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {sessionsLoading ? (
              <Skeleton className="h-24 w-full rounded-lg" />
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                {sessions?.items.map((session) => (
                  <li key={session.id} className="flex items-start justify-between gap-3 p-3.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-foreground">
                        {session.current ? (
                          <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Laptop className="size-3.5 text-muted-foreground" />
                        )}
                        {session.current ? 'This device' : 'Other session'}
                      </p>
                      <p
                        className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground"
                        title={session.userAgent ?? undefined}
                      >
                        {friendlyDeviceName(session.userAgent)}
                        {session.ipAddress ? ` • ${session.ipAddress}` : ''}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        Started {relativeTime(session.createdAt)} · Expires {formatDateTime(session.expiresAt)}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => revoke.mutate(session.id)}
                      loading={revoke.isPending && revoke.variables === session.id}
                    >
                      <LogOut /> Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => logoutAll.mutate()}
              loading={logoutAll.isPending}
            >
              <LogOut /> Sign out of all sessions
            </Button>
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-foreground">
                  {theme === 'dark' ? <Moon className="size-4" /> : <Sun className="size-4" />}
                </span>
                Appearance
              </CardTitle>
              <CardDescription>Customize display contrast for extended reading.</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium text-foreground">Dark theme</p>
                <p className="text-[11.5px] text-muted-foreground">Comfortable reading for long research sessions.</p>
              </div>
              <Switch checked={theme === 'dark'} onCheckedChange={toggle} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Account details</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border text-[12px]">
              <p className="flex justify-between gap-2 py-2 first:pt-0">
                <span className="text-muted-foreground">Documents</span>
                <span className="font-medium tabular-nums text-foreground">{user.counts?.documents ?? 0}</span>
              </p>
              <p className="flex justify-between gap-2 py-2">
                <span className="text-muted-foreground">Conversations</span>
                <span className="font-medium tabular-nums text-foreground">{user.counts?.chatSessions ?? 0}</span>
              </p>
              <p className="flex justify-between gap-2 py-2">
                <span className="text-muted-foreground">Research projects</span>
                <span className="font-medium tabular-nums text-foreground">{user.counts?.researchProjects ?? 0}</span>
              </p>
              <p className="flex justify-between gap-2 py-2 last:pb-0">
                <span className="text-muted-foreground">Last sign in</span>
                <span className="font-medium text-foreground">
                  {user.lastLoginAt ? relativeTime(user.lastLoginAt) : '-'}
                </span>
              </p>
            </CardContent>
          </Card>

          <Alert variant="info" title="Privacy">
            Your judgments, conversations and saved research are visible only to you.
          </Alert>
        </div>
      </div>
    </div>
  );
}
