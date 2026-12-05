import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, LogOut, MailCheck, RefreshCw, Scale, ShieldCheck } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, refreshSession } from '@/lib/api';
import { errorText, safeDetail } from '@/lib/errors';
import { useAuth } from '@/contexts/auth';
import { OAuthButtons } from '@/components/OAuthButtons';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/card';
import type { User } from '@/types/api';

function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="mx-auto grid min-h-screen w-full max-w-[1180px] lg:grid-cols-[minmax(0,1fr)_440px]">
      <div className="hidden flex-col justify-between gap-10 border-r border-border bg-zinc-950 px-8 py-9 text-zinc-100 lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-md bg-blue-600">
            <Scale className="size-4" />
          </div>
          <div>
            <p className="text-sm font-semibold">Legal Research Assistant</p>
            <p className="text-[11px] text-zinc-400">Indian court judgments | Verified citations</p>
          </div>
        </div>
        <div className="max-w-md">
          <h2 className="text-2xl font-semibold leading-tight tracking-tight">
            Research Indian judgments with answers you can verify.
          </h2>
          <p className="mt-3 text-[13px] leading-relaxed text-zinc-400">
            Upload judgments, search across them in plain language or by keyword, and ask questions that cite exact
            pages. Every citation is verified against the stored source before it reaches you.
          </p>
          <ul className="mt-6 space-y-3 text-[12.5px] text-zinc-300">
            {[
              'Relevant passages with page-accurate citations',
              'Structured summaries, comparisons, entities and timelines',
              'Private, account-scoped judgment library',
              'Research projects, saved citations and exportable reports',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-blue-400" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[11px] text-zinc-500">
          A legal research aid, not legal advice. Always verify cited passages before relying on them.
        </p>
      </div>

      <div className="flex items-center justify-center bg-background px-6 py-9">
        <div className="w-full max-w-sm">
          <div className="mb-5 flex items-center gap-2 lg:hidden">
            <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Scale className="size-4" />
            </div>
            <p className="text-sm font-semibold">Legal Research Assistant</p>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{subtitle}</p>
          <div className="mt-5">{children}</div>
          {footer ? <div className="mt-4 text-center text-[13px] text-muted-foreground">{footer}</div> : null}
        </div>
      </div>
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="mb-4 flex items-start gap-2 rounded-md border border-border border-l-[3px] border-l-red-500 bg-muted/40 px-3 py-2 text-[12px] text-foreground dark:border-zinc-800 dark:border-l-red-500 dark:bg-zinc-900/70">
      <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-red-600 dark:text-red-400" />
      <span>{message}</span>
    </div>
  );
}

function OAuthDivider({ label }: { label: string }) {
  return (
    <div className="my-4 flex items-center gap-3">
      <span className="h-px flex-1 bg-border" />
      <span className="text-[10.5px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** Maps backend OAuth error codes to messages a person can act on. */
function describeOAuthError(reason: string | null, detail: string | null): string | null {
  if (!reason) return null;
  if (reason.endsWith('_not_configured')) {
    return 'This sign-in provider is not available right now. Use your email and password, or try again later.';
  }
  if (reason === 'provider_denied') return 'Sign-in was cancelled at the identity provider.';
  return safeDetail(detail) || 'Signing in with the identity provider did not complete. Please try again.';
}

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema) });

  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const oauthError = useMemo(
    () => describeOAuthError(params.get('oauth_error'), params.get('oauth_message')),
    [params],
  );

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      const outcome = await login(values.email, values.password);
      if (outcome.status === 'two_factor_required') {
        navigate('/auth/two-factor', {
          replace: true,
          state: { challengeToken: outcome.challengeToken, email: outcome.email, from },
        });
        return;
      }
      if (!outcome.user.emailVerified) {
        navigate('/auth/verify-pending', { replace: true, state: { from } });
        return;
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorText(err, 'Unable to sign in right now. Please try again.'));
    }
  });

  return (
    <AuthShell
      title="Sign in"
      subtitle="Continue your legal research workspace."
      footer={
        <>
          New here?{' '}
          <Link className="font-medium text-primary hover:underline" to="/auth/register">
            Create an account
          </Link>
        </>
      }
    >
      <FormError message={error ?? oauthError} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" placeholder="you@chambers.in" {...register('email')} />
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" {...register('password')} />
        </Field>
        <div className="flex justify-end">
          <Link to="/auth/forgot-password" className="text-[12px] text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Sign in <ArrowRight />
        </Button>
      </form>
      <OAuthDivider label="or continue with" />
      <OAuthButtons onError={setError} />

      {import.meta.env.DEV ? (
        <div className="mt-5 rounded-md border border-dashed border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
          <p className="mb-1 font-medium text-foreground">Development accounts (seeded)</p>
          <p>demo@legalresearch.local / Demo@12345</p>
          <p>researcher@legalresearch.local / Researcher@12345</p>
          <p>admin@legalresearch.local / Admin@12345</p>
          <p>superadmin@legalresearch.local / SuperAdmin@12345</p>
        </div>
      ) : null}
    </AuthShell>
  );
}

const registerSchema = z
  .object({
    fullName: z.string().min(2, 'Enter your full name').max(120),
    email: z.string().email('Enter a valid email address'),
    password: z
      .string()
      .min(8, 'At least 8 characters')
      .regex(/[A-Za-z]/, 'Include a letter')
      .regex(/[0-9]/, 'Include a number'),
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export function RegisterPage() {
  const { register: registerUser } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof registerSchema>>({ resolver: zodResolver(registerSchema) });

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      const result = await registerUser({
        fullName: values.fullName,
        email: values.email,
        password: values.password,
      });
      notify.success('Account created. Verify your email to access the dashboard.');
      navigate('/auth/verify-pending', {
        replace: true,
        state: {
          justRegistered: true,
          emailDelivered: result.verificationEmailDelivered,
          devVerificationToken: result.devVerificationToken,
        },
      });
    } catch (err) {
      setError(errorText(err, 'Unable to create the account right now. Please try again.'));
    }
  });

  return (
    <AuthShell
      title="Create your account"
      subtitle="Set up a private research workspace."
      footer={
        <>
          Already have an account?{' '}
          <Link className="font-medium text-primary hover:underline" to="/auth/login">
            Sign in
          </Link>
        </>
      }
    >
      <FormError message={error} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" htmlFor="fullName" error={errors.fullName?.message}>
          <Input id="fullName" autoComplete="name" placeholder="Adv. Meera Raghavan" {...register('fullName')} />
        </Field>
        <Field label="Email" htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" {...register('email')} />
        </Field>
        <Field
          label="Password"
          htmlFor="password"
          error={errors.password?.message}
          hint="Minimum 8 characters with a letter and a number."
        >
          <Input id="password" type="password" autoComplete="new-password" {...register('password')} />
        </Field>
        <Field label="Confirm password" htmlFor="confirmPassword" error={errors.confirmPassword?.message}>
          <Input id="confirmPassword" type="password" autoComplete="new-password" {...register('confirmPassword')} />
        </Field>
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Create account
        </Button>
      </form>
      <OAuthDivider label="or continue with" />
      <OAuthButtons onError={setError} />
      <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
        Signing up with Google or Microsoft creates the account without a password. You can set a password later from
        Settings.
      </p>
    </AuthShell>
  );
}

/** Second step of a two-factor sign-in, reached after the password or provider check. */
export function TwoFactorPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { verifyTwoFactor } = useAuth();

  const state = (location.state ?? {}) as { challengeToken?: string; email?: string; from?: string };
  const provider = params.get('provider');
  const challengeToken = state.challengeToken ?? params.get('challenge') ?? '';
  const from = state.from && !state.from.startsWith('/auth') ? state.from : '/';

  const [code, setCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Keep the single-use ticket out of the address bar and history.
  useEffect(() => {
    if (state.challengeToken) {
      window.history.replaceState({}, '', `/auth/two-factor${provider ? `?provider=${provider}` : ''}`);
    }
  }, [state.challengeToken, provider]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const signedInUser = await verifyTwoFactor(challengeToken, code);
      notify.success('Signed in');
      navigate(signedInUser.emailVerified ? from : '/auth/verify-pending', {
        replace: true,
        ...(signedInUser.emailVerified ? {} : { state: { from } }),
      });
    } catch (err) {
      setError(errorText(err, 'Verification failed. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const providerLabel = provider === 'google' ? 'Google' : provider === 'microsoft' ? 'Microsoft' : null;

  return (
    <AuthShell
      title="Two-factor verification"
      subtitle={
        providerLabel
          ? `Finish signing in with ${providerLabel} using your second factor.`
          : 'Enter the code from your authenticator app to finish signing in.'
      }
      footer={
        <Link className="text-primary hover:underline" to="/auth/login">
          Use a different account
        </Link>
      }
    >
      <FormError message={error} />
      {!challengeToken ? (
        <Alert variant="danger" title="Verification session missing">
          Start again from the sign-in page. Verification tickets expire after five minutes.
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-emerald-600" />
            {state.email ? <span className="truncate">{state.email}</span> : <span>Second factor required</span>}
          </div>
          <Field
            label={useRecoveryCode ? 'Recovery code' : 'Authentication code'}
            htmlFor="code"
            hint={useRecoveryCode ? 'One of the single-use codes saved when you enabled 2FA.' : '6 digits, refreshed every 30 seconds.'}
          >
            <Input
              id="code"
              autoFocus
              autoComplete="one-time-code"
              inputMode={useRecoveryCode ? 'text' : 'numeric'}
              placeholder={useRecoveryCode ? 'ABC12-DE345' : '123456'}
              maxLength={useRecoveryCode ? 24 : 6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={submitting} disabled={code.trim().length < 6}>
            Verify and sign in <ArrowRight />
          </Button>
          <button
            type="button"
            className="w-full text-center text-[12px] text-primary hover:underline"
            onClick={() => {
              setUseRecoveryCode((current) => !current);
              setCode('');
              setError(null);
            }}
          >
            {useRecoveryCode ? 'Use an authenticator code instead' : 'Use a recovery code instead'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

/** Landing page for the OAuth callback: the backend already set the refresh cookie. */
export function OAuthCallbackPage() {
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const called = useRef(false);

  useEffect(() => {
    if (called.current) return;
    called.current = true;
    (async () => {
      const token = await refreshSession();
      if (!token) {
        setError(
          'The session cookie was not set. Check that cookies are allowed for this site and that the API and app share a domain.',
        );
        return;
      }
      try {
        const profile = await api<User>('/auth/me');
        setUser(profile);
        navigate(profile.emailVerified ? '/' : '/auth/verify-pending', { replace: true });
      } catch (err) {
        setError(errorText(err, 'Could not load your profile. Please sign in again.'));
      }
    })();
  }, [navigate, setUser]);

  return (
    <AuthShell title="Completing sign-in" subtitle="Finishing the handshake with your identity provider.">
      {error ? (
        <div className="space-y-4">
          <Alert variant="danger" title="Sign-in could not be completed">
            {error}
          </Alert>
          <Button asChild variant="outline" className="w-full">
            <Link to="/auth/login">Back to sign in</Link>
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Signing you in
        </div>
      )}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = await api<{ accepted: boolean; devToken?: string }>('/auth/forgot-password', {
        method: 'POST',
        json: { email },
        auth: false,
      });
      setSent(true);
      setDevToken(result.devToken ?? null);
    } catch (err) {
      setError(errorText(err, 'Something went wrong sending that request. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="We will email you a secure reset link."
      footer={
        <Link className="text-primary hover:underline" to="/auth/login">
          Back to sign in
        </Link>
      }
    >
      <FormError message={error} />
      {sent ? (
        <div className="space-y-4">
          <Alert variant="success" title="Request received">
            If an account exists for {email}, a reset link has been sent. The link expires in one hour.
          </Alert>
          {devToken ? (
            <Alert variant="warning" title="Development mode">
              <Link className="underline" to={`/auth/reset-password?token=${encodeURIComponent(devToken)}`}>
                Open the password reset link
              </Link>
            </Alert>
          ) : null}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={loading}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

const resetSchema = z
  .object({
    password: z
      .string()
      .min(8, 'At least 8 characters')
      .regex(/[A-Za-z]/, 'Include a letter')
      .regex(/[0-9]/, 'Include a number'),
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema) });

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        json: { token, password: values.password },
        auth: false,
      });
      notify.success('Password updated. Sign in with your new password.');
      navigate('/auth/login');
    } catch (err) {
      setError(errorText(err, 'Unable to reset the password.'));
    }
  });

  return (
    <AuthShell title="Choose a new password" subtitle="All existing sessions will be signed out.">
      <FormError message={error} />
      {!token ? (
        <Alert variant="danger" title="Missing reset token">
          This link is incomplete. Request a new password reset email.
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="New password" htmlFor="password" error={errors.password?.message}>
            <Input id="password" type="password" autoComplete="new-password" {...register('password')} />
          </Field>
          <Field label="Confirm new password" htmlFor="confirmPassword" error={errors.confirmPassword?.message}>
            <Input id="confirmPassword" type="password" autoComplete="new-password" {...register('confirmPassword')} />
          </Field>
          <Button type="submit" className="w-full" loading={isSubmitting}>
            Update password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function VerifyPendingPage() {
  const { user, loading, refreshUser, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? {}) as {
    from?: string;
    justRegistered?: boolean;
    emailDelivered?: boolean;
    devVerificationToken?: string;
  };
  const from = state.from && !state.from.startsWith('/auth') ? state.from : '/';

  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [sentNotice, setSentNotice] = useState<string | null>(
    state.justRegistered && state.emailDelivered ? 'A verification email has been sent to your inbox.' : null,
  );
  const [sendError, setSendError] = useState<string | null>(
    state.justRegistered && state.emailDelivered === false && !state.devVerificationToken
      ? 'We could not send the verification email automatically. Click Resend verification email to try again.'
      : null,
  );
  const [devToken, setDevToken] = useState<string | null>(state.devVerificationToken ?? null);
  const lastCheckRef = useRef(0);

  useEffect(() => {
    if (!user || user.emailVerified) return;
    const syncIfFocused = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastCheckRef.current < 2500) return;
      lastCheckRef.current = now;
      void refreshUser();
    };
    window.addEventListener('focus', syncIfFocused);
    document.addEventListener('visibilitychange', syncIfFocused);
    return () => {
      window.removeEventListener('focus', syncIfFocused);
      document.removeEventListener('visibilitychange', syncIfFocused);
    };
  }, [user, refreshUser]);

  if (loading) {
    return (
      <AuthShell title="Checking verification" subtitle="Confirming your account status.">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading account status
        </div>
      </AuthShell>
    );
  }

  if (!user) {
    return <Navigate to="/auth/login" replace />;
  }

  if (user.emailVerified) {
    return <Navigate to={from} replace />;
  }

  const resend = async () => {
    setSending(true);
    setSendError(null);
    try {
      const res = await api<{ alreadyVerified: boolean; delivered: boolean; devToken?: string }>(
        '/auth/resend-verification',
        { method: 'POST' },
      );
      if (res.alreadyVerified) {
        await refreshUser();
        notify.success('Your email is already verified');
        navigate(from, { replace: true });
        return;
      }
      setDevToken(res.devToken ?? null);
      if (res.delivered) {
        setSentNotice(`A fresh verification link was sent to ${user.email}. Check your inbox and spam folder.`);
        notify.success('Verification email sent');
      } else if (res.devToken) {
        setSentNotice('SMTP is disabled in development. Use the direct verification link below.');
      } else {
        setSentNotice(null);
        setSendError('Verification email could not be delivered right now. Check SMTP configuration or try again shortly.');
      }
    } catch (err) {
      setSendError(errorText(err, 'Could not send verification email right now. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  const checkVerified = async () => {
    setChecking(true);
    try {
      await refreshUser();
      const profile = await api<User>('/auth/me').catch(() => null);
      if (profile?.emailVerified) {
        notify.success('Email verified');
        navigate(from, { replace: true });
      } else {
        notify.info('Email not verified yet', {
          description: `Open the verification link sent to ${user.email} first.`,
        });
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <AuthShell
      title="Verify your email address"
      subtitle="Verify your account first to access your dashboard and judgment workspace."
      footer={
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-primary hover:underline"
          onClick={() => void logout().then(() => navigate('/auth/login', { replace: true }))}
        >
          <LogOut className="size-3.5" /> Sign out and use another account
        </button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3 text-[12.5px]">
          <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="font-medium text-foreground">Verification required for</p>
            <p className="truncate text-muted-foreground">{user.email}</p>
          </div>
        </div>

        {sendError ? (
          <Alert variant="warning" title="Email delivery issue">
            {sendError}
          </Alert>
        ) : sentNotice ? (
          <Alert variant="success" title="Check your inbox">
            {sentNotice}
          </Alert>
        ) : (
          <Alert variant="info" title="Confirm your email to unlock your workspace">
            Open the verification link sent to your email address. Dashboard, uploads, search, and analysis stay locked until verification completes.
          </Alert>
        )}

        {devToken ? (
          <Alert variant="warning" title="Development verification link">
            <Link className="underline" to={`/auth/verify-email?token=${encodeURIComponent(devToken)}`}>
              Verify {user.email} now
            </Link>
          </Alert>
        ) : null}

        <div className="space-y-2.5 pt-1">
          <Button className="w-full" onClick={() => void checkVerified()} loading={checking}>
            <CheckCircle2 /> I've verified my email
          </Button>
          <Button variant="outline" className="w-full" onClick={() => void resend()} loading={sending}>
            <RefreshCw /> Resend verification email
          </Button>
        </div>
      </div>
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { user, refreshUser } = useAuth();
  const [state, setState] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const called = useRef(false);

  useEffect(() => {
    if (!token) {
      setState('error');
      setMessage('The verification link is missing its token.');
      return;
    }
    if (called.current) return;
    called.current = true;
    api<{ email: string }>('/auth/verify-email', { method: 'POST', json: { token }, auth: false })
      .then(async (result) => {
        setState('success');
        setMessage(result.email);
        await refreshUser();
      })
      .catch((err: Error) => {
        setState('error');
        setMessage(errorText(err, 'This verification link is invalid or has expired.'));
      });
  }, [token, refreshUser]);

  if (!token && user && !user.emailVerified) {
    return <Navigate to="/auth/verify-pending" replace />;
  }

  return (
    <AuthShell title="Email verification" subtitle="Confirming your address.">
      {state === 'loading' ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Verifying your email address
        </div>
      ) : state === 'success' ? (
        <div className="space-y-4">
          <Alert variant="success" title="Email verified">
            {message} has been verified. Your workspace and dashboard are now unlocked.
          </Alert>
          <Button asChild className="w-full">
            <Link to={user ? '/' : '/auth/login'}>
              {user ? 'Continue to dashboard' : 'Sign in to dashboard'} <ArrowRight />
            </Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Alert variant="danger" title="Verification failed">
            {message}
          </Alert>
          <Button asChild variant="outline" className="w-full">
            <Link to={user ? '/auth/verify-pending' : '/auth/login'}>
              {user ? 'Request a new verification link' : 'Back to sign in'}
            </Link>
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
