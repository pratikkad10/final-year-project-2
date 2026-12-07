import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, CheckCircle2, Loader2, LogOut, MailCheck, RefreshCw } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { useAuth } from '@/contexts/auth';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/card';
import type { User } from '@/types/api';
import { AuthShell, FormError } from './AuthShared';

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
        <Link className="font-medium text-[var(--color-link)] hover:underline" to="/auth/login">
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
          <Button type="submit" size="pill-lg" className="w-full" loading={loading}>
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
          <Button type="submit" size="pill-lg" className="w-full" loading={isSubmitting}>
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
        setSentNotice('Email delivery is turned off in this environment. Use the verification link below.');
      } else {
        setSentNotice(null);
        setSendError('We could not send the verification email right now. Please try again shortly.');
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
          className="inline-flex items-center gap-1.5 font-medium text-[var(--color-link)] hover:underline"
          onClick={() => void logout().then(() => navigate('/auth/login', { replace: true }))}
        >
          <LogOut className="size-3.5" /> Sign out and use another account
        </button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-2xl border border-border/80 bg-muted/40 p-3.5 text-[12.5px]">
          <MailCheck className="mt-0.5 size-4 shrink-0 text-[var(--color-brand-sky)]" />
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
          <Button size="pill-lg" className="w-full" onClick={() => void checkVerified()} loading={checking}>
            <CheckCircle2 /> I've verified my email
          </Button>
          <Button variant="outline" size="pill-lg" className="w-full" onClick={() => void resend()} loading={sending}>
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
          <Button asChild size="pill-lg" className="w-full">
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
          <Button asChild variant="outline" size="pill-lg" className="w-full">
            <Link to={user ? '/auth/verify-pending' : '/auth/login'}>
              {user ? 'Request a new verification link' : 'Back to sign in'}
            </Link>
          </Button>
        </div>
      )}
    </AuthShell>
  );
}
