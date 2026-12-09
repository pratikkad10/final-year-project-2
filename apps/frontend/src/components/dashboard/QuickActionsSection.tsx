import { Link } from 'react-router-dom';

interface QuickActionItem {
  title: string;
  description: string;
  to: string;
  indicatorClass: string;
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    title: 'Ask a Legal Question',
    description: 'Start a grounded Q&A session from selected judgments',
    to: '/assistant/new',
    indicatorClass: 'bg-[var(--color-brand-sky)]',
  },
  {
    title: 'Find a Judgment',
    description: 'Search across cases by issue, provision, or court',
    to: '/search',
    indicatorClass: 'bg-foreground/60',
  },
  {
    title: 'Compare Judgments',
    description: 'Inspect holdings, facts, and reasoning side by side',
    to: '/analysis/compare',
    indicatorClass: 'bg-emerald-600 dark:bg-emerald-400',
  },
  {
    title: 'Upload a Document',
    description: 'Add a new PDF judgment to your workspace',
    to: '/judgments/upload',
    indicatorClass: 'bg-[var(--color-brand-lime)]',
  },
];

export function QuickActionsSection() {
  return (
    <section aria-labelledby="dashboard-quick-actions" className="space-y-3">
      <h2 id="dashboard-quick-actions" className="text-[13px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        Quick Actions
      </h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_ACTIONS.map((action) => (
          <Link
            key={action.to}
            to={action.to}
            className="group flex min-w-0 flex-col justify-between rounded-xl border border-border/80 bg-card p-4 transition-colors duration-150 hover:border-input hover:bg-muted/35"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span aria-hidden="true" className={`size-2 rounded-full ${action.indicatorClass}`} />
                <span
                  aria-hidden="true"
                  className="text-[12px] text-subtle-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground"
                >
                  &rarr;
                </span>
              </div>
              <p className="mt-3 text-[13.5px] font-semibold tracking-tight text-foreground">{action.title}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{action.description}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
