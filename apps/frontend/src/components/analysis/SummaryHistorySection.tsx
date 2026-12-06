import { CheckCircle2, Eye, History, Search, Trash2 } from 'lucide-react';
import { quantity } from '@/lib/notify';
import { cn, formatDateTime } from '@/lib/utils';
import type { Paginated, SummaryHistoryItem, SummaryVersionItem } from '@/types/api';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/table';

interface SummaryHistorySectionProps {
  selectedDocumentId: string | null;
  selectedDocumentTitle?: string;
  versions: SummaryVersionItem[];
  versionsLoading: boolean;
  previewingVersionId?: string | null;
  libraryData?: Paginated<SummaryHistoryItem>;
  libraryLoading: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  onPageChange: (page: number) => void;
  disabled?: boolean;
  onSelectDocument: (documentId: string) => void;
  onPreviewVersion: (version: SummaryVersionItem) => void;
  onActivateVersion: (version: SummaryVersionItem) => void;
  onDeleteVersion: (version: SummaryVersionItem) => void;
}

export function SummaryHistorySection({
  selectedDocumentId,
  selectedDocumentTitle,
  versions,
  versionsLoading,
  previewingVersionId,
  libraryData,
  libraryLoading,
  search,
  onSearchChange,
  onPageChange,
  disabled = false,
  onSelectDocument,
  onPreviewVersion,
  onActivateVersion,
  onDeleteVersion,
}: SummaryHistorySectionProps) {
  const items = libraryData?.items ?? [];
  const total = libraryData?.pagination.total ?? 0;

  return (
    <div className="space-y-4">
      {selectedDocumentId ? (
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-2.5">
            <div className="flex items-center gap-2">
              <History className="size-4 text-primary" />
              <div>
                <CardTitle>Summary version history</CardTitle>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                  Every generated summary for {selectedDocumentTitle ?? 'this judgment'} is stored here.
                </p>
              </div>
            </div>
            <Badge variant="outline">{quantity(versions.length, 'version')}</Badge>
          </CardHeader>
          <CardContent className="space-y-2 pt-2">
            {versionsLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : versions.length === 0 ? (
              <p className="text-[12px] text-muted-foreground">No summary versions saved for this judgment yet.</p>
            ) : (
              <div className="divide-y divide-border rounded-md border border-border">
                {versions.map((ver) => {
                  const isPreviewing = previewingVersionId === ver.id;
                  return (
                    <div
                      key={ver.id}
                      className={cn(
                        'flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between',
                        (isPreviewing || (!previewingVersionId && ver.isActive)) && 'bg-accent/35',
                      )}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12.5px] font-semibold text-foreground">Version {ver.version}</span>
                          {ver.isActive ? <Badge variant="success" dot>Active</Badge> : null}
                          {isPreviewing && !ver.isActive ? <Badge variant="primary" dot>Viewing</Badge> : null}
                          {ver.model ? <Badge variant="outline">{ver.model}</Badge> : null}
                        </div>
                        <p className="line-clamp-1 text-[11.5px] text-muted-foreground">{ver.summary.caseOverview}</p>
                        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                          <span>{quantity(ver.citations.length, 'citation')}</span>
                          {ver.totalTokens > 0 ? <span>• {ver.totalTokens} tokens</span> : null}
                          <span>• {formatDateTime(ver.createdAt)}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Button size="sm" variant="outline" disabled={disabled} onClick={() => onPreviewVersion(ver)}>
                          <Eye className="size-3.5" /> View
                        </Button>
                        {!ver.isActive ? (
                          <Button size="sm" variant="outline" disabled={disabled} onClick={() => onActivateVersion(ver)}>
                            <CheckCircle2 className="size-3.5" /> Set active
                          </Button>
                        ) : null}
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Delete summary version ${ver.version}`}
                          disabled={disabled}
                          onClick={() => onDeleteVersion(ver)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex-col items-stretch justify-between gap-2 pb-2.5 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2">
              <CardTitle>Summary history</CardTitle>
              <Badge variant="outline">{total}</Badge>
            </div>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              Saved judgment summaries stored in Postgres load immediately without consuming AI tokens.
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 pt-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Filter saved summaries by judgment title"
              className="pl-8"
              aria-label="Filter saved summaries"
            />
          </div>
          {libraryLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : items.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">
              {search.trim()
                ? `No saved summaries matched “${search}”.`
                : 'No judgment summaries generated yet. Select a judgment above to generate and store its summary.'}
            </p>
          ) : (
            <div className="divide-y divide-border rounded-md border border-border">
              {items.map((item) => {
                const selected = selectedDocumentId === item.documentId;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-start sm:justify-between',
                      selected && 'bg-accent/35',
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectDocument(item.documentId)}
                          disabled={disabled}
                          className="text-left text-[13px] font-semibold text-foreground hover:text-primary hover:underline"
                        >
                          {item.documentTitle}
                        </button>
                        <Badge variant="outline">v{item.version}</Badge>
                        {item.versionCount > 1 ? <Badge variant="outline">{item.versionCount} versions</Badge> : null}
                        {selected ? <Badge variant="primary" dot>Selected</Badge> : null}
                      </div>
                      {item.overviewPreview ? (
                        <p className="line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">{item.overviewPreview}</p>
                      ) : null}
                      <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                        {item.court ? <span>{item.court}</span> : null}
                        <span>{quantity(item.issueCount, 'issue')}</span>
                        <span>{quantity(item.citationCount, 'source')}</span>
                        {item.model ? <span>• {item.model}</span> : null}
                        <span>• {formatDateTime(item.createdAt)}</span>
                      </p>
                    </div>
                    <Button size="sm" variant="outline" disabled={disabled} onClick={() => onSelectDocument(item.documentId)}>
                      Open summary
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          <PaginationBar pagination={libraryData?.pagination} onPageChange={onPageChange} label="Summaries" />
        </CardContent>
      </Card>
    </div>
  );
}
