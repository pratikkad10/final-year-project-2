import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Card, CardContent } from './card';

interface StatCardProps {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  to?: string;
  badge?: ReactNode;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
}

const TONE_ICON: Record<NonNullable<StatCardProps['tone']>, string> = {
  default: 'bg-muted text-muted-foreground',
  primary: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
  success: 'bg-lime-100/80 text-lime-900 dark:bg-lime-950/60 dark:text-lime-300',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
  danger: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400',
};

/** Compact floating bento KPI tile matching minimal reference styling. */
export function StatCard({ label, value, hint, icon, to, badge, tone = 'default', className }: StatCardProps) {
  const content = (
    <Card
      className={cn(
        'group h-full transition-all duration-150',
        to && 'hover:-translate-y-0.5 hover:border-border hover:shadow-[0_14px_30px_-16px_rgba(15,23,42,0.14)] dark:hover:border-slate-700',
        className,
      )}
    >
      <CardContent className="flex h-full flex-col justify-between gap-4 p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon ? (
              <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors', TONE_ICON[tone])}>
                {icon}
              </span>
            ) : null}
            <p className="truncate text-[12.5px] font-medium text-muted-foreground">{label}</p>
          </div>
          {badge ? (
            badge
          ) : to ? (
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border/75 bg-muted/50 text-muted-foreground transition-all group-hover:border-primary/25 group-hover:bg-primary group-hover:text-primary-foreground">
              <ArrowUpRight className="size-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </span>
          ) : null}
        </div>
        <div>
          <p className="text-[24px] font-semibold leading-none tracking-tight text-foreground tabular-nums">
            {typeof value === 'number' ? value.toLocaleString() : value}
          </p>
          {hint ? <p className="mt-1.5 truncate text-[12px] text-muted-foreground">{hint}</p> : null}
        </div>
      </CardContent>
    </Card>
  );

  return to ? (
    <Link to={to} className="block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {content}
    </Link>
  ) : (
    content
  );
}
