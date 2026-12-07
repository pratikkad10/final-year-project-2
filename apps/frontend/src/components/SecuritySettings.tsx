import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Link2, ShieldCheck } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, oauthStartUrl } from '@/lib/api';
import { useAuth } from '@/contexts/auth';
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { formatDateTime } from '@/lib/utils';

interface TwoFactorStatus {
  enabled: boolean;
  pendingSetup: boolean;
  recoveryCodesRemaining: number;
  confirmedAt: string | null;
  issuer: string;
}

interface SetupPayload {
  secret: string;
  formattedSecret: string;
  otpauthUrl: string;
  qrSvg: string | null;
  issuer: string;
}

/**
 * TOTP second factor: QR enrolment, recovery codes, regeneration and removal.
 * All verification happens on the server; this card only drives the flow.
 */
export function TwoFactorCard() {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();

  const [setupData, setSetupData] = useState<SetupPayload | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');
  const [disableForm, setDisableForm] = useState({ code: '', password: '' });
  const [regenerateForm, setRegenerateForm] = useState({ code: '', password: '' });
  const [showDisable, setShowDisable] = useState(false);
  const [showRegenerate, setShowRegenerate] = useState(false);

  const statusQuery = useQuery({
    queryKey: ['auth', '2fa'],
    queryFn: () => api<TwoFactorStatus>('/auth/2fa/status'),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['auth', '2fa'] });

  const begin = useMutation({
    mutationFn: () => api<SetupPayload>('/auth/2fa/setup', { method: 'POST' }),
    onSuccess: (data) => {
      setSetupData(data);
      setRecoveryCodes(null);
      setCode('');
    },
    onError: (err: Error) => notify.error(err),
  });

  const enable = useMutation({
    mutationFn: () => api<{ recoveryCodes: string[] }>('/auth/2fa/enable', { method: 'POST', json: { code } }),
    onSuccess: async (data) => {
      setRecoveryCodes(data.recoveryCodes);
      setSetupData(null);
      setCode('');
      await refreshUser();
      await invalidate();
      notify.success('Two-factor authentication enabled');
    },
    onError: (err: Error) => notify.error(err),
  });

  const disable = useMutation({
    mutationFn: () =>
      api('/auth/2fa/disable', {
        method: 'POST',
        json: { code: disableForm.code, password: disableForm.password || undefined },
      }),
    onSuccess: async () => {
      setDisableForm({ code: '', password: '' });
      setShowDisable(false);
      await refreshUser();
      await invalidate();
      notify.success('Two-factor authentication turned off');
    },
    onError: (err: Error) => notify.error(err),
  });

  const regenerate = useMutation({
    mutationFn: () =>
      api<{ recoveryCodes: string[] }>('/auth/2fa/recovery-codes', {
        method: 'POST',
        json: { code: regenerateForm.code, password: regenerateForm.password || undefined },
      }),
    onSuccess: async (data) => {
      setRecoveryCodes(data.recoveryCodes);
      setRegenerateForm({ code: '', password: '' });
      setShowRegenerate(false);
      await invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const copyCodes = async () => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join('\n'));
      notify.success('Recovery codes copied');
    } catch {
      notify.error('Could not copy automatically. Select the codes and copy them manually.');
    }
  };

  const status = statusQuery.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-xl bg-muted text-foreground">
            <ShieldCheck className="size-4" />
          </span>
          Two-factor authentication
        </CardTitle>
        <CardDescription>
          Require a 6-digit code from an authenticator app whenever you sign in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {statusQuery.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : recoveryCodes ? (
          <div className="space-y-3">
            <Alert variant="warning" title="Save your recovery codes now">
              These single-use codes are shown only once. Each one signs you in if you lose access to your authenticator
              app.
            </Alert>
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-border bg-muted/40 p-3.5 font-mono text-[12px] tracking-wide">
              {recoveryCodes.map((value) => (
                <span key={value}>{value}</span>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="outline" size="pill-sm" onClick={copyCodes}>
                <Copy /> Copy codes
              </Button>
              <Button size="pill-sm" onClick={() => setRecoveryCodes(null)}>
                I have saved these codes
              </Button>
            </div>
          </div>
        ) : setupData ? (
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
              {setupData.qrSvg ? (
                <div
                  className="w-[170px] shrink-0 rounded-lg border border-border bg-white p-2.5 [&>svg]:h-auto [&>svg]:w-full"
                  // QR is generated server-side from the otpauth URL, not user input.
                  dangerouslySetInnerHTML={{ __html: setupData.qrSvg }}
                />
              ) : null}
              <div className="min-w-0 space-y-2 text-[11.5px] text-muted-foreground">
                <p>Scan the QR code with Google Authenticator, Microsoft Authenticator, 1Password or Authy.</p>
                <p>Or enter this secret manually:</p>
                <p className="break-all rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-[11.5px] text-foreground">
                  {setupData.formattedSecret}
                </p>
                <p className="break-all">{setupData.issuer} ({user?.email})</p>
              </div>
            </div>
            <Field label="Enter the 6-digit code to confirm" htmlFor="enable-code">
              <Input
                id="enable-code"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" size="sm" onClick={() => { setSetupData(null); setCode(''); }}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => enable.mutate()}
                loading={enable.isPending}
                disabled={code.trim().length !== 6}
              >
                Verify and enable
              </Button>
            </div>
          </div>
        ) : status?.enabled ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="font-medium text-foreground">Enabled</span>
              <span className="text-muted-foreground">
                · {status.recoveryCodesRemaining} recovery code{status.recoveryCodesRemaining === 1 ? '' : 's'} remaining
                {status.confirmedAt ? `, active since ${formatDateTime(status.confirmedAt)}` : ''}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowRegenerate((current) => !current)}>
                <KeyRound /> Regenerate recovery codes
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setShowDisable((current) => !current)}>
                Turn off
              </Button>
            </div>

            {showRegenerate ? (
              <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3.5">
                <Field label="Authenticator or recovery code" htmlFor="regen-code">
                  <Input
                    id="regen-code"
                    autoComplete="one-time-code"
                    value={regenerateForm.code}
                    onChange={(event) => setRegenerateForm((current) => ({ ...current, code: event.target.value }))}
                  />
                </Field>
                {user?.hasPassword ? (
                  <Field label="Password" htmlFor="regen-password">
                    <Input
                      id="regen-password"
                      type="password"
                      autoComplete="current-password"
                      value={regenerateForm.password}
                      onChange={(event) => setRegenerateForm((current) => ({ ...current, password: event.target.value }))}
                    />
                  </Field>
                ) : null}
                <Button
                  size="sm"
                  onClick={() => regenerate.mutate()}
                  loading={regenerate.isPending}
                  disabled={regenerateForm.code.trim().length < 6}
                >
                  Generate new codes
                </Button>
              </div>
            ) : null}

            {showDisable ? (
              <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3.5">
                <p className="text-[11.5px] text-muted-foreground">
                  Turning off two-factor authentication removes your stored secret and recovery codes.
                </p>
                <Field label="Authenticator or recovery code" htmlFor="disable-code">
                  <Input
                    id="disable-code"
                    autoComplete="one-time-code"
                    value={disableForm.code}
                    onChange={(event) => setDisableForm((current) => ({ ...current, code: event.target.value }))}
                  />
                </Field>
                {user?.hasPassword ? (
                  <Field label="Password" htmlFor="disable-password">
                    <Input
                      id="disable-password"
                      type="password"
                      autoComplete="current-password"
                      value={disableForm.password}
                      onChange={(event) => setDisableForm((current) => ({ ...current, password: event.target.value }))}
                    />
                  </Field>
                ) : null}
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => disable.mutate()}
                  loading={disable.isPending}
                  disabled={disableForm.code.trim().length < 6 || (Boolean(user?.hasPassword) && !disableForm.password)}
                >
                  Turn off two-factor authentication
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[12px]">
              <Badge variant="warning" dot>Not enabled</Badge>
              <span className="text-muted-foreground">Add an authenticator app for stronger account protection.</span>
            </div>
            <Button size="pill-sm" onClick={() => begin.mutate()} loading={begin.isPending}>
              <ShieldCheck /> Set up two-factor authentication
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const PROVIDERS: Array<{ id: 'google' | 'microsoft'; label: string; code: 'GOOGLE' | 'MICROSOFT' }> = [
  { id: 'google', label: 'Google', code: 'GOOGLE' },
  { id: 'microsoft', label: 'Microsoft', code: 'MICROSOFT' },
];

/** Shows which external identities are linked and lets the user connect more. */
export function LinkedAccountsCard() {
  const { user } = useAuth();
  const connected = new Set(user?.oauthProviders ?? []);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-xl bg-muted text-foreground">
            <Link2 className="size-4" />
          </span>
          Connected accounts
        </CardTitle>
        <CardDescription>Sign in quickly using Google or Microsoft instead of a password.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2.5">
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
          {PROVIDERS.map((provider) => {
            const isConnected = connected.has(provider.code);
            return (
              <li key={provider.id} className="flex items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium">{provider.label}</p>
                  <p className="text-[10.5px] text-muted-foreground">
                    {isConnected ? 'Connected to this account' : 'Not connected'}
                  </p>
                </div>
                {isConnected ? (
                  <span className="text-[12px] font-medium text-muted-foreground">Connected</span>
                ) : (
                  <Button
                    variant="outline"
                    size="pill-sm"
                    onClick={() => window.location.assign(oauthStartUrl(provider.id, '/settings'))}
                  >
                    Connect
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-[10.5px] leading-relaxed text-muted-foreground">
          Connecting signs you in with that provider and links it to this account when the provider verifies the same
          email address.
        </p>
        {!user?.hasPassword ? (
          <p className="rounded-md border border-border border-l-[3px] border-l-amber-500 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground dark:border-zinc-800 dark:border-l-amber-500 dark:bg-zinc-900/70">
            You currently sign in with Google or Microsoft. Set a password in the Password card to keep another way to sign in.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
