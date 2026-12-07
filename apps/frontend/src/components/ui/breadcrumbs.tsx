import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/** Accessible client-side breadcrumbs for page headers and detail routes. */
export function Breadcrumbs({ items, className }: { items: BreadcrumbItem[]; className?: string }) {
  if (!items.length) return null;
  return (
    <nav aria-label="Breadcrumb" className={cn('mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground', className)}>
      {items.map((crumb, index) => {
        const isLast = index === items.length - 1;
        return (
          <span key={`${crumb.label}-${crumb.href ?? 'current'}`} className="flex items-center gap-1.5">
            {index > 0 ? <ChevronRight className="size-3 text-muted-foreground/60" aria-hidden /> : null}
            {crumb.href && !isLast ? (
              <Link to={crumb.href} className="transition-colors hover:text-foreground">
                {crumb.label}
              </Link>
            ) : (
              <span className={cn(isLast ? 'font-medium text-foreground/85' : 'text-muted-foreground')}>{crumb.label}</span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
