import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api, refreshSession } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { useAuth } from '@/contexts/auth';
import { OAuthButtons } from '@/components/OAuthButtons';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/card';
import type { User } from '@/types/api';
import { AuthShell, describeOAuthError, FormError, OAuthDivider } from './AuthShared';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});

function safeRedirectTarget(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/auth')) return null;
  return raw;
}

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

  const from = (location.state as { from?: string } | null)?.from ?? safeRedirectTarget(params.get('redirect')) ?? '/';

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
          <Link
            className="font-medium text-[var(--color-link)] hover:underline"
            to={params.get('redirect') ? `/auth/register?redirect=${encodeURIComponent(params.get('redirect') ?? '')}` : '/auth/register'}
          >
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
          <Link to="/auth/forgot-password" className="text-[12px] font-medium text-[var(--color-link)] hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="pill-lg" className="w-full" loading={isSubmitting}>
          Sign in <ArrowRight />
        </Button>
      </form>
      <OAuthDivider label="or continue with" />
      <OAuthButtons onError={setError} />

      {import.meta.env.DEV ? (
        <div className="mt-5 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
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
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const redirectTarget = safeRedirectTarget(params.get('redirect'));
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
          ...(redirectTarget ? { from: redirectTarget } : {}),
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
          <Link className="font-medium text-[var(--color-link)] hover:underline" to="/auth/login">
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
        <Button type="submit" size="pill-lg" className="w-full" loading={isSubmitting}>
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
        <Link className="font-medium text-[var(--color-link)] hover:underline" to="/auth/login">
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
          <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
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
          <Button type="submit" size="pill-lg" className="w-full" loading={submitting} disabled={code.trim().length < 6}>
            Verify and sign in <ArrowRight />
          </Button>
          <button
            type="button"
            className="w-full text-center text-[12px] font-medium text-[var(--color-link)] hover:underline"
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
          'We could not complete sign-in. Please ensure browser cookies are enabled for this site and try again.',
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
    <AuthShell title="Completing sign-in" subtitle="Confirming your account details.">
      {error ? (
        <div className="space-y-4">
          <Alert variant="danger" title="Sign-in could not be completed">
            {error}
          </Alert>
          <Button asChild variant="outline" size="pill" className="w-full">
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
