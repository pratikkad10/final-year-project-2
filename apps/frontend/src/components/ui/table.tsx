import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Pagination } from '@/types/api';
import { Button } from './button';

export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn('w-full caption-bottom border-collapse text-[13px]', className)} {...props} />
    </div>
  );
}

export function TableHeader({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn('border-b border-border/75 bg-transparent', className)} {...props} />;
}

export function TableBody({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('divide-y divide-border/65', className)} {...props} />;
}

export function TableRow({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn('transition-colors duration-150 hover:bg-muted/45', className)} {...props} />;
}

export function TableHead({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        'h-11 whitespace-nowrap px-4 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('px-4 py-3.5 align-middle', className)} {...props} />;
}

function pageRange(current: number, totalPages: number): Array<number | 'ellipsis-left' | 'ellipsis-right'> {
  if (totalPages <= 5) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const items: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) items.push('ellipsis-left');
  for (let p = start; p <= end; p += 1) items.push(p);
  if (end < totalPages - 1) items.push('ellipsis-right');
  items.push(totalPages);
  return items;
}

export function PaginationBar({
  pagination,
  onPageChange,
  label,
}: {
  pagination: Pagination | undefined;
  onPageChange: (page: number) => void;
  label?: string;
}) {
  if (!pagination || pagination.total === 0) return null;
  const totalPages = Math.max(1, pagination.totalPages);
  const pages = pageRange(pagination.page, totalPages);

  return (
    <div className="flex flex-col gap-2 border-t border-border/70 px-5 py-3.5 text-[12px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <span className="tabular-nums">
        {label ? `${label}: ` : ''}
        {pagination.total.toLocaleString()} result{pagination.total === 1 ? '' : 's'} · Page {pagination.page} of{' '}
        {totalPages}
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="icon-sm"
          className="rounded-full"
          onClick={() => onPageChange(pagination.page - 1)}
          disabled={!pagination.hasPrev}
          aria-label="Previous page"
        >
          <ChevronLeft />
        </Button>
        {totalPages > 1 ? (
          <div className="hidden items-center gap-1 sm:flex">
            {pages.map((entry) =>
              typeof entry === 'string' ? (
                <span key={entry} className="px-1.5 text-xs text-muted-foreground">
                  …
                </span>
              ) : (
                <button
                  key={`page-${entry}`}
                  type="button"
                  onClick={() => onPageChange(entry)}
                  aria-current={entry === pagination.page ? 'page' : undefined}
                  className={cn(
                    'flex h-8 min-w-8 items-center justify-center rounded-full px-2.5 text-[12px] font-medium tabular-nums transition-colors',
                    entry === pagination.page
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {entry}
                </button>
              ),
            )}
          </div>
        ) : null}
        <Button
          variant="outline"
          size="icon-sm"
          className="rounded-full"
          onClick={() => onPageChange(pagination.page + 1)}
          disabled={!pagination.hasNext}
          aria-label="Next page"
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
