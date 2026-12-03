import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import type { DocumentSummary, Paginated } from '@/types/api';
import { Checkbox } from '@/components/ui/overlays';
import { Input } from '@/components/ui/input';
import { Skeleton, StatusBadge } from '@/components/ui/card';

export function DocumentPicker({
  selected,
  onChange,
  max = 50,
  onlyProcessed = true,
  className,
}: {
  selected: string[];
  onChange: (ids: string[]) => void;
  max?: number;
  onlyProcessed?: boolean;
  className?: string;
}) {
  const [query, setQuery] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['documents', 'picker', query, onlyProcessed],
    queryFn: () =>
      api<Paginated<DocumentSummary>>(
        `/documents?limit=50&sortBy=uploadedAt&sortDir=desc${query ? `&query=${encodeURIComponent(query)}` : ''}${
          onlyProcessed ? '&status=PROCESSED' : ''
        }`,
      ),
  });

  const items = data?.items ?? [];
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const toggle = (id: string, checked: boolean) => {
    if (checked) {
      if (selected.length >= max) return;
      onChange([...selected, id]);
    } else {
      onChange(selected.filter((value) => value !== id));
    }
  };

  return (
    <div className={cn('flex flex-col', className)}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter your judgments…"
          className="pl-8"
          aria-label="Filter judgments"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label="Clear filter"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      <div className="scrollbar-thin mt-2 max-h-64 overflow-y-auto rounded-md border border-border">
        {isLoading ? (
          <div className="space-y-1 p-2">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-9 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            {onlyProcessed
              ? 'No processed judgments found. Upload and process a judgment first.'
              : 'No judgments found.'}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((doc) => {
              const checked = selectedSet.has(doc.id);
              return (
                <li key={doc.id}>
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-muted/50',
                      checked && 'bg-accent/50',
                    )}
                  >
                    <span className="pt-0.5">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => toggle(doc.id, value)}
                        ariaLabel={`Select ${doc.title}`}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[12.5px] font-medium">{doc.title}</span>
                        <StatusBadge status={doc.status} />
                      </span>
                      <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                        {doc.metadata?.court ? <span className="truncate">{doc.metadata.court}</span> : null}
                        {doc.metadata?.decisionDate ? <span>{formatDate(doc.metadata.decisionDate)}</span> : null}
                        <span>{doc.pageCount} pages</span>
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {selected.length} of {max} selected
        {items.length >= 50 ? ' · showing the 50 most recent matches' : ''}
      </p>
    </div>
  );
}
