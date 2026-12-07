import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { api, oauthStartUrl } from '@/lib/api';
import { cn } from '@/lib/utils';

type ProviderId = 'google' | 'microsoft';

interface ProvidersResponse {
  providers: Record<ProviderId, boolean>;
}

const PROVIDERS: Array<{ id: ProviderId; label: string }> = [
  { id: 'google', label: 'Google' },
  { id: 'microsoft', label: 'Microsoft' },
];

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.6 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.3-.4-3.5z"
      />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-hidden="true">
      <path fill="#F25022" d="M4 4h19v19H4z" />
      <path fill="#7FBA00" d="M25 4h19v19H25z" />
      <path fill="#00A4EF" d="M4 25h19v19H4z" />
      <path fill="#FFB900" d="M25 25h19v19H25z" />
    </svg>
  );
}

export function OAuthButtons({
  onError,
  className,
}: {
  onError?: (message: string) => void;
  className?: string;
}) {
  const [pending, setPending] = useState<ProviderId | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['auth', 'oauth', 'providers'],
    queryFn: () => api<ProvidersResponse>('/auth/oauth/providers', { auth: false }),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const start = (provider: (typeof PROVIDERS)[number]) => {
    if (!data) {
      onError?.('Checking which sign-in providers are configured. Please try again in a moment.');
      return;
    }
    if (!data.providers[provider.id]) {
      onError?.(`${provider.label} sign-in isn't available right now. Use your email and password, or try again later.`);
      return;
    }
    setPending(provider.id);
    window.location.assign(oauthStartUrl(provider.id));
  };

  return (
    <div className={cn('space-y-2', className)}>
      {PROVIDERS.map((provider) => (
        <button
          key={provider.id}
          type="button"
          onClick={() => start(provider)}
          disabled={isLoading || pending !== null}
          className="flex h-9.5 w-full items-center justify-center gap-2 rounded-lg border border-border bg-card text-[13px] font-medium text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending === provider.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {provider.id === 'google' ? <GoogleIcon /> : <MicrosoftIcon />}
          Continue with {provider.label}
        </button>
      ))}
    </div>
  );
}
