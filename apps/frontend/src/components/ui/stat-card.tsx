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
  primary: 'bg-accent text-accent-foreground',
  success: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
  danger: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400',
};

/** Compact KPI card inspired by Veritas Analytics and Client Dashboard summaries. */
export function StatCard({ label, value, hint, icon, to, badge, tone = 'default', className }: StatCardProps) {
  const content = (
    <Card
      className={cn(
        'group h-full transition-all duration-150',
        to && 'hover:border-primary/35 hover:shadow-[0_4px_12px_-4px_rgba(23,32,51,0.08)]',
        className,
      )}
    >
      <CardContent className="flex h-full flex-col justify-between gap-3 p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon ? (
              <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors', TONE_ICON[tone])}>
                {icon}
              </span>
            ) : null}
            <p className="truncate text-[12px] font-medium text-muted-foreground">{label}</p>
          </div>
          {badge ? (
            badge
          ) : to ? (
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" />
          ) : null}
        </div>
        <div>
          <p className="text-[22px] font-semibold leading-none tracking-tight text-foreground tabular-nums">
            {typeof value === 'number' ? value.toLocaleString() : value}
          </p>
          {hint ? <p className="mt-1.5 truncate text-[11.5px] text-muted-foreground">{hint}</p> : null}
        </div>
      </CardContent>
    </Card>
  );

  return to ? (
    <Link to={to} className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {content}
    </Link>
  ) : (
    content
  );
}
