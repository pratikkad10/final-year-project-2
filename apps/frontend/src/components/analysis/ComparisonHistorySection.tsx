import { Search, Trash2, RefreshCw } from 'lucide-react';
import { quantity } from '@/lib/notify';
import { cn, formatDateTime } from '@/lib/utils';
import type { ComparisonHistoryItem, Paginated } from '@/types/api';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/table';

interface ComparisonHistorySectionProps {
  data?: Paginated<ComparisonHistoryItem>;
  isLoading: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onPageChange: (page: number) => void;
  activeComparisonId?: string | null;
  disabled?: boolean;
  onOpen: (item: ComparisonHistoryItem) => void;
  onRecompare: (item: ComparisonHistoryItem) => void;
  onDelete: (item: ComparisonHistoryItem) => void;
  onClearAll: () => void;
  isClearing?: boolean;
}

export function ComparisonHistorySection({
  data,
  isLoading,
  search,
  onSearchChange,
  onPageChange,
  activeComparisonId,
  disabled = false,
  onOpen,
  onRecompare,
  onDelete,
  onClearAll,
  isClearing = false,
}: ComparisonHistorySectionProps) {
  const items = data?.items ?? [];
  const total = data?.pagination.total ?? 0;

  if (isLoading && items.length === 0) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (items.length === 0 && search.trim().length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Comparison history</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-[12px] text-muted-foreground">
            No saved comparisons yet. Completed AI syntheses and any saved manual snapshots appear here for reuse without extra AI calls.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle>Comparison history</CardTitle>
            <Badge variant="outline">{total}</Badge>
          </div>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            Saved judgment comparisons stay stored in your database history. Reopen any saved comparison or run Re-compare for a fresh version.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onClearAll}
          disabled={disabled || total === 0 || isClearing}
        >
          <Trash2 /> Clear history
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 pt-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Filter comparison history by case name or focus"
            className="pl-8"
            aria-label="Filter comparison history"
          />
        </div>

        {items.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            No saved comparisons matched “{search}”.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {items.map((item) => {
              const isActive = activeComparisonId === item.id;
              return (
                <div
                  key={item.id}
                  className={cn(
                    'flex flex-col gap-3 p-3.5 sm:flex-row sm:items-start sm:justify-between',
                    isActive && 'bg-accent/35',
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpen(item)}
                        disabled={disabled}
                        className="text-left text-[13px] font-semibold text-foreground hover:text-primary hover:underline"
                      >
                        {item.title}
                      </button>
                      {item.provider === 'manual' ? <Badge variant="outline">Manual</Badge> : null}
                      {item.version ? <Badge variant="outline">v{item.version}</Badge> : null}
                      {isActive ? <Badge variant="primary" dot>Viewing</Badge> : null}
                    </div>
                    {item.focus ? (
                      <p className="text-[11.5px] text-primary">Focus: {item.focus}</p>
                    ) : null}
                    {item.documentTitles.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {item.documentTitles.map((docTitle, idx) => (
                          <span
                            key={`${item.id}-${item.documentIds[idx] ?? docTitle}-${idx}`}
                            className="inline-flex max-w-full items-center truncate rounded border border-border/80 bg-muted/40 px-2 py-0.5 text-[11px] text-foreground/85"
                          >
                            {docTitle}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>{quantity(item.caseCount, 'judgment')}</span>
                      <span>{quantity(item.similarityCount, 'similarity', 'similarities')}</span>
                      <span>{quantity(item.differenceCount, 'difference')}</span>
                      <span>{quantity(item.conflictCount, 'conflict')}</span>
                      <span>{quantity(item.citationCount, 'source')}</span>
                      {item.model ? <span>• {item.model}</span> : null}
                      <span>• {formatDateTime(item.createdAt)}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => onOpen(item)} disabled={disabled}>
                      Open
                    </Button>
                    {item.documentIds.length >= 2 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onRecompare(item)}
                        disabled={disabled}
                        title="Generate a fresh comparison version via AI"
                      >
                        <RefreshCw className="size-3.5" /> Re-compare
                      </Button>
                    ) : null}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Delete comparison ${item.title}`}
                      disabled={disabled}
                      onClick={() => onDelete(item)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <PaginationBar pagination={data?.pagination} onPageChange={onPageChange} label="Comparisons" />
      </CardContent>
    </Card>
  );
}
