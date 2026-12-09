import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { useAuth } from '@/contexts/auth';
import type { DashboardData } from '@/types/api';
import { Skeleton } from '@/components/ui/card';
import { WelcomeSection } from '@/components/dashboard/WelcomeSection';
import { DocumentLibraryCard } from '@/components/dashboard/DocumentLibraryCard';
import { RecentActivityCard } from '@/components/dashboard/RecentActivityCard';
import { QuickActionsSection } from '@/components/dashboard/QuickActionsSection';
import { RecentDocumentsCard } from '@/components/dashboard/RecentDocumentsCard';
import { ResearchProjectsCard } from '@/components/dashboard/ResearchProjectsCard';

export function DashboardPage() {
  const { user } = useAuth();
  const { data, isLoading, isError, refetch, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardData>('/dashboard'),
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2 border-b border-border/70 pb-6">
          <Skeleton className="h-8 w-64 rounded-lg" />
          <Skeleton className="h-4 w-96 max-w-full rounded-lg" />
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="h-60 rounded-xl lg:col-span-5" />
          <Skeleton className="h-60 rounded-xl lg:col-span-7" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="h-72 rounded-xl lg:col-span-7" />
          <Skeleton className="h-72 rounded-xl lg:col-span-5" />
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="space-y-6">
        <WelcomeSection fullName={user?.fullName} />
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border border-l-[3px] border-l-red-500 bg-card px-4 py-3 text-[13px]"
        >
          <p className="text-foreground">{errorText(error, 'Your workspace overview could not be loaded.')}</p>
          <button
            type="button"
            className="font-medium text-foreground underline underline-offset-2 hover:text-[var(--color-link)]"
            onClick={() => void refetch()}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <WelcomeSection fullName={user?.fullName} />

      {data.documents.ocrRequired > 0 || data.documents.failed > 0 ? (
        <div className="space-y-2">
          {data.documents.ocrRequired > 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 border-l-[3px] border-l-amber-500 bg-card px-4 py-3 text-[13px]"
            >
              <div className="flex items-center gap-2.5 text-foreground">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-amber-500" />
                <span>
                  {data.documents.ocrRequired} uploaded {data.documents.ocrRequired === 1 ? 'document appears' : 'documents appear'} to be scanned images without selectable text.
                </span>
              </div>
              <Link
                to="/judgments/processing"
                className="font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                View processing status
              </Link>
            </div>
          ) : null}

          {data.documents.failed > 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 border-l-[3px] border-l-red-500 bg-card px-4 py-3 text-[13px]"
            >
              <div className="flex items-center gap-2.5 text-foreground">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-red-600 dark:bg-red-400" />
                <span>
                  {data.documents.failed} {data.documents.failed === 1 ? 'document needs' : 'documents need'} attention before {data.documents.failed === 1 ? 'it is' : 'they are'} ready to search.
                </span>
              </div>
              <Link
                to="/judgments/processing"
                className="font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Review queue
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-5">
          <DocumentLibraryCard documents={data.documents} />
        </div>
        <div className="min-w-0 lg:col-span-7">
          <RecentActivityCard activities={data.recentActivity} />
        </div>
      </div>

      <QuickActionsSection />

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <RecentDocumentsCard documents={data.recentDocuments} />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <ResearchProjectsCard projects={data.projects} />
        </div>
      </div>
    </div>
  );
}
