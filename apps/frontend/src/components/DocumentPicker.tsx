import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronDown, FileText, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import type { DocumentScope, DocumentSummary, Paginated } from '@/types/api';
import { Checkbox } from '@/components/ui/overlays';
import { Input } from '@/components/ui/input';
import { Skeleton, StatusBadge } from '@/components/ui/card';

export function DocumentSelect({
  value,
  onChange,
  onlyProcessed = true,
  scope = 'LIBRARY',
  placeholder = 'Select a judgment...',
  fallbackTitle,
  className,
  ariaLabel = 'Choose a judgment',
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  onlyProcessed?: boolean;
  scope?: DocumentScope;
  placeholder?: string;
  fallbackTitle?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rememberedDoc, setRememberedDoc] = useState<DocumentSummary | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const baseListQuery = useQuery({
    queryKey: ['documents', 'select', '', onlyProcessed, scope],
    queryFn: () =>
      api<Paginated<DocumentSummary>>(
        `/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=${scope}${onlyProcessed ? '&status=PROCESSED' : ''}`,
      ),
  });

  const filteredQuery = useQuery({
    queryKey: ['documents', 'select', query, onlyProcessed, scope],
    queryFn: () =>
      api<Paginated<DocumentSummary>>(
        `/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=${scope}&query=${encodeURIComponent(query)}${
          onlyProcessed ? '&status=PROCESSED' : ''
        }`,
      ),
    enabled: open && query.trim().length > 0,
  });

  const baseItems = baseListQuery.data?.items ?? [];
  const items = query.trim().length > 0 ? (filteredQuery.data?.items ?? []) : baseItems;
  const isLoading = query.trim().length > 0 ? filteredQuery.isLoading : baseListQuery.isLoading;

  const selectedDoc = useMemo(() => {
    if (!value) return null;
    return (
      items.find((doc) => doc.id === value) ??
      baseItems.find((doc) => doc.id === value) ??
      (rememberedDoc?.id === value ? rememberedDoc : null)
    );
  }, [value, items, baseItems, rememberedDoc]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  const displayTitle = selectedDoc?.title ?? (value ? fallbackTitle ?? 'Selected judgment' : null);

  return (
    <div ref={containerRef} className={cn('relative min-w-0', className)}>
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            'flex h-10 w-full min-w-0 items-center justify-between gap-2.5 rounded-xl border bg-card px-3.5 text-left text-[13px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            open ? 'border-foreground/50 ring-2 ring-ring/20' : 'border-input',
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2.5">
            <FileText className={cn('size-4 shrink-0', displayTitle ? 'text-[var(--color-brand-sky)]' : 'text-muted-foreground')} />
            {displayTitle ? (
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate font-medium text-foreground">{displayTitle}</span>
                {selectedDoc?.metadata?.court ? (
                  <span className="hidden truncate text-[11.5px] text-muted-foreground md:inline">
                    • {selectedDoc.metadata.court}
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {selectedDoc && selectedDoc.status !== 'PROCESSED' ? (
              <StatusBadge status={selectedDoc.status} className="hidden sm:inline-flex" />
            ) : null}
            <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
          </span>
        </button>

        {value ? (
          <button
            type="button"
            onClick={() => {
              setRememberedDoc(null);
              onChange(null);
              setOpen(false);
            }}
            aria-label="Clear selected judgment"
            title="Clear selection"
            className="flex h-10 w-9 shrink-0 items-center justify-center rounded-xl border border-input bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_18px_40px_-12px_rgba(15,23,42,0.18)] dark:shadow-none">
          <div className="border-b border-border/70 bg-muted/35 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter your judgments..."
                className="h-8.5 rounded-full pl-8.5 pr-8 text-[12.5px]"
                aria-label="Filter judgments dropdown"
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
          </div>

          <div role="listbox" aria-label="Judgments" className="scrollbar-thin max-h-72 overflow-y-auto divide-y divide-border">
            {isLoading ? (
              <div className="space-y-1.5 p-2">
                {[0, 1, 2].map((index) => (
                  <Skeleton key={index} className="h-10 w-full" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {query.trim()
                  ? `No judgments matched "${query.trim()}".`
                  : onlyProcessed
                    ? 'No processed judgments found. Upload and process a judgment first.'
                    : 'No judgments found.'}
              </p>
            ) : (
              items.map((doc) => {
                const isSelected = doc.id === value;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setRememberedDoc(doc);
                      onChange(doc.id);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-start justify-between gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/60',
                      isSelected && 'bg-accent/60',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-medium leading-snug text-foreground">
                        {doc.title}
                      </span>
                      <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                        {doc.metadata?.court ? <span className="truncate">{doc.metadata.court}</span> : null}
                        {doc.metadata?.decisionDate ? <span>{formatDate(doc.metadata.decisionDate)}</span> : null}
                        <span>{doc.pageCount} pages</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 pt-0.5">
                      {doc.status !== 'PROCESSED' ? <StatusBadge status={doc.status} /> : null}
                      {isSelected ? <Check className="size-4 text-[var(--color-brand-sky)]" /> : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          {baseItems.length >= 50 ? (
            <p className="border-t border-border bg-muted/20 px-3 py-1.5 text-[10.5px] text-muted-foreground">
              Showing up to 50 most recent matches — type above to narrow further.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function DocumentPicker({
  selected,
  onChange,
  max = 50,
  onlyProcessed = true,
  scope = 'LIBRARY',
  className,
  listMaxHeightClass = 'max-h-64',
}: {
  selected: string[];
  onChange: (ids: string[]) => void;
  max?: number;
  onlyProcessed?: boolean;
  scope?: DocumentScope;
  className?: string;
  listMaxHeightClass?: string;
}) {
  const [query, setQuery] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['documents', 'picker', query, onlyProcessed, scope],
    queryFn: () =>
      api<Paginated<DocumentSummary>>(
        `/documents?limit=50&sortBy=uploadedAt&sortDir=desc&scope=${scope}${query ? `&query=${encodeURIComponent(query)}` : ''}${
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
    <div className={cn('flex min-w-0 flex-col', className)}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter your judgments"
          className="rounded-full pl-9"
          aria-label="Filter judgments"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label="Clear filter"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      <div className={cn('scrollbar-thin mt-2 overflow-y-auto rounded-2xl border border-border/80 bg-card', listMaxHeightClass)}>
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
                      <span className="flex min-w-0 items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-medium">{doc.title}</span>
                        {doc.status !== 'PROCESSED' ? <StatusBadge status={doc.status} className="shrink-0" /> : null}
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
        {items.length >= 50 ? ' (showing the 50 most recent matches)' : ''}
      </p>
    </div>
  );
}
