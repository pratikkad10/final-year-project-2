import { AlertCircle, CheckCircle2, Scale, ShieldCheck } from 'lucide-react';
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
      <div className="relative hidden flex-col justify-between gap-10 overflow-hidden border-r border-slate-800 bg-[#0B1221] px-10 py-10 text-slate-100 lg:flex xl:px-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 12%, rgba(30, 58, 138, 0.55) 0%, transparent 48%), radial-gradient(circle at 82% 85%, rgba(37, 99, 235, 0.16) 0%, transparent 45%)',
          }}
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-[#1E3A8A] text-white ring-1 ring-white/15">
            <Scale className="size-4.5" />
          </div>
          <div>
            <p className="text-[14px] font-semibold tracking-tight text-white">Legal Research Assistant</p>
            <p className="text-[11.5px] text-slate-400">Indian court judgments · Verified citations</p>
          </div>
        </div>

        <div className="relative z-10 max-w-lg space-y-6">
          <div className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11.5px] font-medium text-slate-200">
            <ShieldCheck className="size-3.5 text-emerald-400" />
            Source-grounded legal intelligence
          </div>

          <h2 className="text-[28px] font-semibold leading-[1.2] tracking-tight text-white">
            Research Indian judgments with answers you can verify.
          </h2>
          <p className="text-[13.5px] leading-relaxed text-slate-300/90">
            Upload judgments, search across them in plain language or by statutory citation, and ask questions backed by
            exact page-level references.
          </p>

          <ul className="space-y-3 pt-1 text-[13px] text-slate-200">
            {[
              'Relevant passages with page-accurate citations',
              'Structured summaries, comparisons, entities and timelines',
              'Private, account-scoped judgment library',
              'Research projects, saved citations and exportable reports',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-blue-400" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 border-t border-white/10 pt-5 text-[11.5px] text-slate-400">
          A legal research aid, not legal advice. Always verify cited passages before relying on them.
        </p>
      </div>

      <div className="flex items-center justify-center bg-background px-6 py-10 sm:px-10">
        <div className="w-full max-w-[390px]">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Scale className="size-4" />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-foreground">Legal Research Assistant</p>
              <p className="text-[11px] text-muted-foreground">Indian court judgments</p>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-[0_1px_3px_rgba(16,24,40,0.04)] sm:p-7">
            <h1 className="text-[20px] font-semibold tracking-tight text-foreground">{title}</h1>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{subtitle}</p>
            <div className="mt-5">{children}</div>
          </div>

          {footer ? <div className="mt-4 text-center text-[13px] text-muted-foreground">{footer}</div> : null}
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
