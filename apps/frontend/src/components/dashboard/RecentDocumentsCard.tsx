import { Link } from 'react-router-dom';
import { formatDate } from '@/lib/utils';
import type { DashboardData, DocumentStatus } from '@/types/api';
import { Button } from '@/components/ui/button';

interface RecentDocumentsCardProps {
  documents: DashboardData['recentDocuments'];
}

const PROCESSING_STATUS_META: Record<DocumentStatus, { label: string; dotClass: string }> = {
  PROCESSED: { label: 'Ready to use', dotClass: 'bg-emerald-600 dark:bg-emerald-400' },
  PROCESSING: { label: 'Processing', dotClass: 'bg-amber-500' },
  QUEUED: { label: 'Processing', dotClass: 'bg-amber-500' },
  PENDING: { label: 'Processing', dotClass: 'bg-amber-500' },
  UPLOADED: { label: 'Processing', dotClass: 'bg-amber-500' },
  OCR_REQUIRED: { label: 'Needs text scan', dotClass: 'bg-amber-500' },
  FAILED: { label: 'Needs review', dotClass: 'bg-red-600 dark:bg-red-400' },
  ARCHIVED: { label: 'Archived', dotClass: 'bg-subtle-foreground' },
};

export function RecentDocumentsCard({ documents }: RecentDocumentsCardProps) {
  return (
    <section className="flex flex-col rounded-xl border border-border/80 bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-4 sm:px-6">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Recent Documents</h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">Recently uploaded judgments in your workspace</p>
        </div>
        <Link
          to="/judgments"
          className="shrink-0 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          View all
        </Link>
      </div>

      {documents.length === 0 ? (
        <div className="p-5 sm:p-6">
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/25 px-6 py-10 text-center">
            <p className="text-[14px] font-semibold text-foreground">No documents uploaded yet</p>
            <p className="mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-muted-foreground">
              Upload a judgment PDF to extract text, inspect case details, and ask grounded questions.
            </p>
            <Button size="sm" className="mt-4 rounded-lg px-4" asChild>
              <Link to="/judgments/upload">Upload Document</Link>
            </Button>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-border/60">
          {documents.map((doc) => {
            const status = PROCESSING_STATUS_META[doc.status] ?? {
              label: doc.status,
              dotClass: 'bg-muted-foreground',
            };
            const courtName = doc.court || 'Court not recorded';
            const judgmentDate = doc.decisionDate ? formatDate(doc.decisionDate) : 'Date not recorded';
            const uploadDate = formatDate(doc.uploadedAt);

            return (
              <Link
                key={doc.id}
                to={`/judgments/${doc.id}`}
                className="group block px-5 py-3.5 transition-colors hover:bg-muted/35 sm:px-6"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-[13.5px] font-medium text-foreground group-hover:text-[var(--color-link)]">
                      {doc.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-muted-foreground">
                      <span className="truncate">{courtName}</span>
                      <span aria-hidden="true">·</span>
                      <span>Judgment date: {judgmentDate}</span>
                      <span aria-hidden="true">·</span>
                      <span>Uploaded {uploadDate}</span>
                    </div>
                  </div>

                  <div className="inline-flex shrink-0 items-center gap-2 self-start rounded-md border border-border/75 bg-muted/40 px-2.5 py-1 text-[11.5px] font-medium text-foreground sm:self-center">
                    <span aria-hidden="true" className={`size-1.5 rounded-full ${status.dotClass}`} />
                    <span>{status.label}</span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
