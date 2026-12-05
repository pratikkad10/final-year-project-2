import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, LockKeyhole, LogOut, MailCheck, Moon, ShieldCheck, Sun, UserRound } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { formatDateTime, relativeTime, titleCase } from '@/lib/utils';
import type { User } from '@/types/api';
import { useAuth } from '@/contexts/auth';
import { useTheme } from '@/contexts/theme';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, PageHeader, Skeleton } from '@/components/ui/card';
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

  if (!user) return <Skeleton className="h-64 w-full" />;

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Manage your profile, sign-in security, active sessions and appearance."
        breadcrumbs={[{ label: 'Account' }, { label: 'Settings' }]}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <UserRound className="size-4" /> Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <Badge variant="outline">{titleCase(user.role)}</Badge>
              {user.emailVerified ? (
                <Badge variant="success" dot>
                  Email verified
                </Badge>
              ) : (
                <Badge variant="warning" dot>Email not verified</Badge>
              )}
              {user.twoFactorEnabled ? (
                <Badge variant="success" dot>
                  2FA enabled
                </Badge>
              ) : null}
              {user.organization ? <Badge variant="default">{user.organization.name}</Badge> : null}
            </div>
            <Field label="Full name">
              <Input value={fullName} onChange={(event) => setFullName(event.target.value)} />
            </Field>
            <Field label="Email address" hint="Email changes require verification and are not enabled in this build.">
              <Input value={user.email} readOnly disabled />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10.5px] text-muted-foreground">Member since {formatDateTime(user.createdAt)}</p>
              <Button size="sm" onClick={() => profile.mutate()} loading={profile.isPending} disabled={fullName.trim().length < 2 || fullName.trim() === user.fullName}>
                Save profile
              </Button>
            </div>
            {!user.emailVerified ? (
              <div className="rounded-md border border-border border-l-[3px] border-l-amber-500 bg-muted/40 p-3 text-[11.5px] text-foreground dark:border-zinc-800 dark:border-l-amber-500 dark:bg-zinc-900/70">
                <p className="font-medium">Verify your email to secure your account.</p>
                <p className="mt-0.5">Verification is required for sensitive actions such as password resets.</p>
                <Button variant="outline" size="sm" className="mt-2" onClick={() => resend.mutate()} loading={resend.isPending}>
                  <MailCheck /> Resend verification email
                </Button>
                {verifyInfo ? <p className="mt-2 break-all font-mono text-[10.5px]">{verifyInfo}</p> : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <LockKeyhole className="size-4" /> Password
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {user.hasPassword ? (
              <Field label="Current password">
                <Input type="password" autoComplete="current-password" value={passwords.currentPassword} onChange={(event) => setPasswords((current) => ({ ...current, currentPassword: event.target.value }))} />
              </Field>
            ) : (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                This account signs in with an identity provider and has no password yet. Setting one gives you a
                fallback when the provider is unavailable.
              </p>
            )}
            <Field label="New password" hint="At least 8 characters with a letter and a number.">
              <Input type="password" autoComplete="new-password" value={passwords.newPassword} onChange={(event) => setPasswords((current) => ({ ...current, newPassword: event.target.value }))} />
            </Field>
            <Field label="Confirm new password">
              <Input type="password" autoComplete="new-password" value={passwords.confirm} onChange={(event) => setPasswords((current) => ({ ...current, confirm: event.target.value }))} />
            </Field>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10.5px] text-muted-foreground">Changing your password signs out all sessions.</p>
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
            <CardTitle className="flex items-center gap-1.5">
              <Laptop className="size-4" /> Active sessions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {sessionsLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {sessions?.items.map((session) => (
                  <li key={session.id} className="flex items-start justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-[12px] font-medium">
                        {session.current ? <ShieldCheck className="size-3.5 text-emerald-600" /> : <Laptop className="size-3.5 text-muted-foreground" />}
                        {session.current ? 'This device' : 'Other session'}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-[10.5px] text-muted-foreground" title={session.userAgent ?? undefined}>
                        {session.userAgent ?? 'Unknown device'}, {session.ipAddress ?? 'IP not recorded'}
                      </p>
                      <p className="text-[10.5px] text-muted-foreground">
                        Started {relativeTime(session.createdAt)}, expires {formatDateTime(session.expiresAt)}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => revoke.mutate(session.id)} loading={revoke.isPending && revoke.variables === session.id}>
                      <LogOut /> Revoke
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button variant="outline" size="sm" className="mt-2 w-full" onClick={() => logoutAll.mutate()} loading={logoutAll.isPending}>
              <LogOut /> Sign out of all sessions
            </Button>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5">
                {theme === 'dark' ? <Moon className="size-4" /> : <Sun className="size-4" />} Appearance
              </CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[12.5px] font-medium">Dark theme</p>
                <p className="text-[11px] text-muted-foreground">Comfortable reading for long research sessions.</p>
              </div>
              <Switch checked={theme === 'dark'} onCheckedChange={toggle} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Account details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-[11.5px] text-muted-foreground">
              <p className="flex justify-between gap-2">
                <span>Documents</span>
                <span className="tabular-nums text-foreground">{user.counts?.documents ?? 0}</span>
              </p>
              <p className="flex justify-between gap-2">
                <span>Conversations</span>
                <span className="tabular-nums text-foreground">{user.counts?.chatSessions ?? 0}</span>
              </p>
              <p className="flex justify-between gap-2">
                <span>Research projects</span>
                <span className="tabular-nums text-foreground">{user.counts?.researchProjects ?? 0}</span>
              </p>
              <p className="flex justify-between gap-2">
                <span>Last sign in</span>
                <span className="text-foreground">{user.lastLoginAt ? relativeTime(user.lastLoginAt) : '-'}</span>
              </p>
              {user.permissions.length ? (
                <div className="pt-2">
                  <p className="mb-1 text-[10.5px] uppercase tracking-wide">Permissions</p>
                  <div className="flex flex-wrap gap-1.5">
                    {user.permissions.map((permission) => (
                      <code
                        key={permission}
                        className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                      >
                        {permission}
                      </code>
                    ))}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Alert variant="info" title="Privacy">
            Your judgments, conversations and saved research are visible only to you. Administrators can see platform metadata and processing status, not
            your document text through the application.
          </Alert>
        </div>
      </div>
    </div>
  );
}
