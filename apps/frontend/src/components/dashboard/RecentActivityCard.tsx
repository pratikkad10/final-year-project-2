import { Link } from 'react-router-dom';
import { formatDate, friendlyActivityLabel, relativeTime } from '@/lib/utils';
import type { DashboardData } from '@/types/api';

interface RecentActivityCardProps {
  activities: DashboardData['recentActivity'];
}

const CATEGORY_META: Record<
  NonNullable<DashboardData['recentActivity'][number]['category']>,
  { label: string; dotClass: string }
> = {
  document_uploaded: {
    label: 'Document uploaded',
    dotClass: 'bg-foreground/50',
  },
  judgment_processed: {
    label: 'Judgment processed',
    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
  },
  question_asked: {
    label: 'Legal question asked',
    dotClass: 'bg-[var(--color-brand-sky)]',
  },
  search_performed: {
    label: 'Search performed',
    dotClass: 'bg-indigo-500 dark:bg-indigo-400',
  },
};

function formatReadableTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  const rel = relativeTime(value);
  const timeText = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) return `${rel} · ${timeText}`;
  return `${formatDate(value)} · ${timeText}`;
}

export function RecentActivityCard({ activities }: RecentActivityCardProps) {
  return (
    <section className="flex h-full flex-col rounded-xl border border-border/80 bg-card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-4">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Recent Activity</h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            Uploads, processed judgments, legal questions, and searches
          </p>
        </div>
        <Link
          to="/search/history"
          className="shrink-0 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          Search log
        </Link>
      </div>

      {activities.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-10 text-center">
          <p className="text-[13.5px] font-medium text-foreground">No recent activity yet</p>
          <p className="mt-1 max-w-xs text-[12px] leading-relaxed text-muted-foreground">
            Your uploaded documents, processed judgments, questions, and searches will appear here.
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-border/60">
          {activities.map((entry) => {
            const meta = entry.category
              ? CATEGORY_META[entry.category]
              : { label: 'Workspace activity', dotClass: 'bg-muted-foreground/60' };
            const title = entry.description || friendlyActivityLabel(entry.action);

            const content = (
              <div className="flex items-start justify-between gap-3 py-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 size-2 shrink-0 rounded-full ${meta.dotClass}`}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-foreground group-hover:text-[var(--color-link)]">
                      {title}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-muted-foreground">{meta.label}</p>
                  </div>
                </div>
                <time
                  dateTime={entry.createdAt}
                  className="shrink-0 whitespace-nowrap pt-0.5 text-[11.5px] text-muted-foreground tabular-nums"
                >
                  {formatReadableTimestamp(entry.createdAt)}
                </time>
              </div>
            );

            return (
              <li key={entry.id}>
                {entry.href ? (
                  <Link to={entry.href} className="group block rounded-md transition-colors hover:bg-muted/35">
                    {content}
                  </Link>
                ) : (
                  content
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
