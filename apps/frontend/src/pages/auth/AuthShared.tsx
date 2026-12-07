import { AlertCircle, CheckCircle2, Compass, ShieldCheck } from 'lucide-react';
import { safeDetail } from '@/lib/errors';

export function AuthShell({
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
    <div className="grid min-h-screen w-full bg-background lg:grid-cols-[minmax(0,1.05fr)_minmax(440px,540px)]">
      <div className="relative hidden flex-col justify-between gap-10 overflow-hidden border-r border-slate-800/80 bg-[#0B0E14] px-10 py-10 text-slate-100 lg:flex xl:px-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 12%, rgba(185, 244, 60, 0.14) 0%, transparent 45%), radial-gradient(circle at 82% 85%, rgba(59, 130, 246, 0.22) 0%, transparent 48%)',
          }}
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-full bg-[#B9F43C] text-[#111418] shadow-[0_4px_14px_-2px_rgba(185,244,60,0.45)]">
            <Compass className="size-4.5" strokeWidth={2.2} />
          </div>
          <div>
            <p className="text-[15px] font-semibold tracking-tight text-white">Case Compass</p>
          </div>
        </div>

        <div className="relative z-10 max-w-lg space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-[11.5px] font-medium text-slate-200">
            <ShieldCheck className="size-3.5 text-[#B9F43C]" />
            Source-grounded legal intelligence
          </div>

          <h2 className="text-[30px] font-semibold leading-[1.2] tracking-tight text-white">
            Research legal judgments with answers you can verify.
          </h2>
          <p className="text-[13.5px] leading-relaxed text-slate-300/90">
            Upload judgments, search across them in plain language or by statutory citation, and ask questions backed by
            exact page-level references.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-1">
            {[
              ['Page-level citations', 'Every statement links to exact judgment pages'],
              ['Side-by-side matrix', 'Compare facts, issues, statutes & holdings'],
              ['Account-private library', 'Encrypted storage scoped strictly to your desk'],
              ['Exportable reports', 'Projects, notes & briefs ready in PDF or Word'],
            ].map(([heading, detail]) => (
              <div key={heading} className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-white">
                  <CheckCircle2 className="size-3.5 shrink-0 text-[#B9F43C]" />
                  {heading}
                </p>
                <p className="mt-1 text-[11.5px] leading-snug text-slate-400">{detail}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="relative z-10 border-t border-white/10 pt-5 text-[11.5px] text-slate-400">
          A legal research aid, not legal advice. Always verify cited passages before relying on them.
        </p>
      </div>

      <div className="flex items-center justify-center bg-background px-6 py-10 sm:px-10">
        <div className="w-full max-w-[410px]">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <div className="flex size-9 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)]">
              <Compass className="size-4" strokeWidth={2.2} />
            </div>
            <div>
              <p className="text-[14.5px] font-semibold text-foreground">Case Compass</p>
            </div>
          </div>

          <div className="rounded-3xl border border-border/80 bg-card p-7 shadow-[0_20px_50px_-24px_rgba(15,23,42,0.14)] dark:shadow-none sm:p-8">
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground">{title}</h1>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{subtitle}</p>
            <div className="mt-6">{children}</div>
          </div>

          {footer ? <div className="mt-5 text-center text-[13px] text-muted-foreground">{footer}</div> : null}
        </div>
      </div>
    </div>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="mb-4 flex items-start gap-2 rounded-lg border border-border border-l-[3px] border-l-red-500 bg-muted/40 px-3 py-2.5 text-[12px] text-foreground dark:border-zinc-800 dark:border-l-red-500 dark:bg-zinc-900/70">
      <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-red-600 dark:text-red-400" />
      <span>{message}</span>
    </div>
  );
}

export function OAuthDivider({ label }: { label: string }) {
  return (
    <div className="my-4 flex items-center gap-3">
      <span className="h-px flex-1 bg-border" />
      <span className="text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** Maps backend OAuth error codes to messages a person can act on. */
export function describeOAuthError(reason: string | null, detail: string | null): string | null {
  if (!reason) return null;
  if (reason.endsWith('_not_configured')) {
    return 'This sign-in option is unavailable right now. Use your email and password, or try again later.';
  }
  if (reason === 'provider_denied') return 'Sign-in was cancelled.';
  return safeDetail(detail) || 'Sign-in could not be completed. Please try again.';
}
