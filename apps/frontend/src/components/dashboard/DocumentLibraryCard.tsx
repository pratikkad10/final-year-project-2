import { Link } from 'react-router-dom';
import type { DashboardData } from '@/types/api';

interface DocumentLibraryCardProps {
  documents: DashboardData['documents'];
}

export function DocumentLibraryCard({ documents }: DocumentLibraryCardProps) {
  const total = documents.total;
  const ready = documents.processed;
  const processing = documents.processing + documents.pending;
  const needsReview = documents.failed + documents.ocrRequired;
  const readyPercent = total > 0 ? Math.round((ready / total) * 100) : 0;

  const stats = [
    {
      label: 'Total Documents',
      value: total,
      dotClass: 'bg-foreground/45',
    },
    {
      label: 'Ready to Use',
      value: ready,
      dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    },
    {
      label: 'Processing',
      value: processing,
      dotClass: 'bg-amber-500',
    },
  ];

  return (
    <section className="rounded-xl border border-border/80 bg-card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">My Document Library</h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            Overview of uploaded judgments and current readiness
          </p>
        </div>
        <Link
          to="/judgments"
          className="shrink-0 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          Open library
        </Link>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {stats.map((item) => (
          <div
            key={item.label}
            className="flex flex-col justify-between rounded-lg border border-border/70 bg-muted/35 px-4 py-3.5"
          >
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${item.dotClass}`} />
              <span className="text-[12px] font-medium text-muted-foreground">{item.label}</span>
            </div>
            <p className="mt-2.5 text-[24px] font-semibold leading-none tracking-tight text-foreground tabular-nums">
              {item.value.toLocaleString()}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-4 space-y-2">
        <div
          role="progressbar"
          aria-label="Documents ready to use"
          aria-valuenow={readyPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-emerald-600/80 transition-all duration-300 dark:bg-emerald-400/80"
            style={{ width: `${readyPercent}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
          <span>
            {total === 0
              ? 'Upload your first judgment PDF to begin.'
              : `${ready} of ${total} ${total === 1 ? 'document' : 'documents'} ready to search and cite`}
          </span>
          {needsReview > 0 ? (
            <Link
              to="/judgments/processing"
              className="inline-flex items-center gap-1.5 font-medium text-foreground underline underline-offset-2 hover:text-[var(--color-link)]"
            >
              <span aria-hidden="true" className="size-1.5 rounded-full bg-red-600 dark:bg-red-400" />
              {needsReview} {needsReview === 1 ? 'needs' : 'need'} review
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
