import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertCircle, Inbox, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DocumentStatus } from '@/types/api';
import { Breadcrumbs, type BreadcrumbItem } from './breadcrumbs';

export { Button } from './button';

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-2xl border border-border/80 bg-card text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03),0_10px_28px_-16px_rgba(15,23,42,0.08)] transition-shadow duration-150 dark:shadow-none',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1 border-b border-border/60 px-6 py-4', className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('text-[15px] font-semibold tracking-tight text-foreground', className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-[12.5px] leading-relaxed text-muted-foreground', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-w-0 px-6 py-5', className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex items-center gap-2 border-t border-border/60 px-6 py-3.5', className)} {...props} />;
}

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4 transition-colors',
  {
    variants: {
      variant: {
        default:
          'border-border/80 bg-muted/70 text-muted-foreground dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300',
        primary:
          'border-border bg-card text-foreground dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200',
        success:
          'border-border bg-card text-foreground dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200',
        warning:
          'border-border bg-card text-foreground dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200',
        danger:
          'border-border bg-card text-red-700 dark:border-slate-800 dark:bg-slate-900/90 dark:text-red-400',
        outline:
          'border-border bg-transparent text-muted-foreground dark:border-slate-800 dark:text-slate-300',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

const BADGE_DOT: Record<NonNullable<VariantProps<typeof badgeVariants>['variant']>, string> = {
  default: 'bg-slate-400 dark:bg-slate-500',
  primary: 'bg-indigo-600 dark:bg-indigo-400',
  success: 'bg-emerald-600 dark:bg-emerald-400',
  warning: 'bg-amber-500',
  danger: 'bg-red-600 dark:bg-red-400',
  outline: 'bg-slate-400 dark:bg-slate-500',
};

export function Badge({
  className,
  variant = 'default',
  dot,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants> & { dot?: boolean }) {
  const tone = variant ?? 'default';
  const showDot = dot ?? (tone === 'primary' || tone === 'success' || tone === 'warning' || tone === 'danger');
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {showDot ? <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', BADGE_DOT[tone])} /> : null}
      {children}
    </span>
  );
}

const STATUS_MAP: Record<DocumentStatus, { label: string; variant: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'outline' }> = {
  PENDING: { label: 'Pending', variant: 'default' },
  UPLOADED: { label: 'Uploaded', variant: 'outline' },
  QUEUED: { label: 'Waiting', variant: 'warning' },
  PROCESSING: { label: 'Preparing', variant: 'primary' },
  OCR_REQUIRED: { label: 'Scanned PDF', variant: 'warning' },
  PROCESSED: { label: 'Available', variant: 'outline' },
  FAILED: { label: 'Failed', variant: 'danger' },
  ARCHIVED: { label: 'Archived', variant: 'default' },
};

export function StatusBadge({
  status,
  showComplete = false,
  className,
}: {
  status: DocumentStatus;
  showComplete?: boolean;
  className?: string;
}) {
  if (status === 'PROCESSED' && !showComplete) return null;
  const config = STATUS_MAP[status] ?? { label: status, variant: 'default' as const };
  return (
    <Badge variant={config.variant} dot className={className}>
      {config.label}
    </Badge>
  );
}

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('animate-pulse rounded-xl bg-muted', className)} {...props} />;
}

export function Separator({ className, orientation = 'horizontal' }: { className?: string; orientation?: 'horizontal' | 'vertical' }) {
  return (
    <div
      role="separator"
      aria-orientation={orientation}
      className={cn('shrink-0 bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)}
    />
  );
}

export function Progress({
  value,
  tone = 'primary',
  className,
}: {
  value: number;
  tone?: 'primary' | 'lime' | 'sky';
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  const indicator =
    tone === 'lime'
      ? 'bg-[var(--color-brand-lime)]'
      : tone === 'sky'
        ? 'bg-[var(--color-brand-sky)]'
        : 'bg-primary';
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div className={cn('h-full rounded-full transition-all duration-300', indicator)} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function Alert({
  title,
  children,
  variant = 'info',
  action,
}: {
  title?: string;
  children: React.ReactNode;
  variant?: 'info' | 'warning' | 'danger' | 'success';
  action?: React.ReactNode;
}) {
  const styles = {
    info: 'border-border border-l-[3px] border-l-blue-500 bg-muted/40 text-foreground dark:border-zinc-800 dark:border-l-blue-500 dark:bg-zinc-900/70',
    warning:
      'border-border border-l-[3px] border-l-amber-500 bg-muted/40 text-foreground dark:border-zinc-800 dark:border-l-amber-500 dark:bg-zinc-900/70',
    danger:
      'border-border border-l-[3px] border-l-red-500 bg-muted/40 text-foreground dark:border-zinc-800 dark:border-l-red-500 dark:bg-zinc-900/70',
    success:
      'border-border border-l-[3px] border-l-emerald-500 bg-muted/40 text-foreground dark:border-zinc-800 dark:border-l-emerald-500 dark:bg-zinc-900/70',
  } as const;
  const iconTone = {
    info: 'text-blue-600 dark:text-blue-400',
    warning: 'text-amber-600 dark:text-amber-400',
    danger: 'text-red-600 dark:text-red-400',
    success: 'text-emerald-600 dark:text-emerald-400',
  } as const;
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-sm', styles[variant])} role="alert">
      <AlertCircle className={cn('mt-0.5 size-4 shrink-0', iconTone[variant])} />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-medium text-foreground">{title}</p> : null}
        <div className={cn('text-[12.5px] leading-relaxed text-muted-foreground', title && 'mt-0.5')}>{children}</div>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/35 px-6 py-12 text-center',
        className,
      )}
    >
      <div className="flex size-12 items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground shadow-xs">
        {icon ?? <Inbox className="size-5" />}
      </div>
      <h3 className="mt-4 text-[14.5px] font-semibold tracking-tight text-foreground">{title}</h3>
      {description ? <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-muted-foreground', className)} />;
}

export function LoadingBlock({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground">
      <Spinner /> {label}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  meta,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  meta?: React.ReactNode;
}) {
  return (
    <div className="mb-6">
      {breadcrumbs?.length ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground sm:text-[24px]">{title}</h1>
            {meta}
          </div>
          {description ? (
            <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
