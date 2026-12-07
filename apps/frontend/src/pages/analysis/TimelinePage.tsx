import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpDown, Calendar, Clock3, ExternalLink, ListChecks, RefreshCw, Search } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatTimelineDate } from '@/lib/utils';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  PageHeader,
  Skeleton,
  Spinner,
} from '@/components/ui/card';
import { SearchField } from '@/components/ui/input';
import { JudgmentSelectBar, useInitialDocument } from '@/components/analysis/JudgmentSelectBar';

interface TimelineEvent {
  id?: string;
  eventDate: string | null;
  dateText: string | null;
  description: string;
  pageNumber: number | null;
  sourceExcerpt?: string | null;
}

interface TimelineResponse {
  documentId: string;
  documentTitle: string;
  events: TimelineEvent[];
  generated: boolean;
}

export function TimelinePage() {
  const { documentId, setDocumentId } = useInitialDocument();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [eventFilter, setEventFilter] = useState('');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    setEventFilter('');
  }, [documentId]);

  const timelineQuery = useQuery({
    queryKey: ['analysis', 'timeline', documentId],
    queryFn: () => api<TimelineResponse>(`/analysis/timeline/${documentId}`),
    enabled: Boolean(documentId),
    retry: false,
  });

  const extract = useMutation({
    mutationFn: () => api<TimelineResponse>('/analysis/timeline', { method: 'POST', json: { documentId } }),
    onSuccess: (data) => {
      queryClient.setQueryData(['analysis', 'timeline', documentId], data);
      notify.success('Timeline updated');
    },
    onError: (err: Error) => notify.error(err),
  });

  const events = useMemo(() => timelineQuery.data?.events ?? [], [timelineQuery.data]);
  const filteredEvents = useMemo(() => {
    const q = eventFilter.trim().toLowerCase();
    const list = q
      ? events.filter(
          (event) =>
            event.description.toLowerCase().includes(q) ||
            (event.dateText && event.dateText.toLowerCase().includes(q)) ||
            (event.sourceExcerpt && event.sourceExcerpt.toLowerCase().includes(q)) ||
            formatTimelineDate(event.eventDate, event.dateText).toLowerCase().includes(q),
        )
      : events;
    return sortOrder === 'asc' ? list : [...list].reverse();
  }, [events, eventFilter, sortOrder]);

  const dateSpan = useMemo(() => {
    const dated = events.filter((e) => e.eventDate);
    if (dated.length === 0) return null;
    const first = formatTimelineDate(dated[0]!.eventDate, dated[0]!.dateText);
    const last = formatTimelineDate(dated[dated.length - 1]!.eventDate, dated[dated.length - 1]!.dateText);
    return first === last ? first : `${first} – ${last}`;
  }, [events]);

  const isBuilding = timelineQuery.isLoading || extract.isPending;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Legal timeline"
        description="Chronology of dates, procedural milestones, and events stated in the judgment, linked to exact pages."
        breadcrumbs={[{ label: 'Analysis' }, { label: 'Legal Timeline' }]}
      />

      <JudgmentSelectBar
        documentId={documentId}
        onChange={setDocumentId}
        fallbackTitle={timelineQuery.data?.documentTitle}
        hint="Select a single processed judgment from the dropdown to inspect or rebuild its chronological event timeline."
        actions={
          documentId ? (
            <Button
              size="pill-sm"
              variant="outline"
              onClick={() => extract.mutate()}
              loading={extract.isPending}
              disabled={timelineQuery.isLoading}
            >
              {timelineQuery.data?.generated ? <RefreshCw /> : <ListChecks />}{' '}
              {timelineQuery.data?.generated ? 'Refresh timeline' : 'Build timeline'}
            </Button>
          ) : undefined
        }
      />

      {!documentId ? (
        <EmptyState
          title="Select a judgment"
          description="Choose a single processed judgment from the dropdown above to build its chronological event timeline."
          icon={<Clock3 className="size-5" />}
        />
      ) : isBuilding && !timelineQuery.data ? (
        <Card>
          <CardContent className="space-y-4 py-6">
            <div className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
              <Spinner />
              <span>Extracting chronological events and dates from judgment passages...</span>
            </div>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <CardTitle className="truncate">{timelineQuery.data?.documentTitle ?? 'Judgment'}</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                {quantity(events.length, 'dated event')} recorded
                {dateSpan ? ` · ${dateSpan}` : ''}
              </p>
            </div>
            {events.length > 1 ? (
              <div className="flex flex-wrap items-center gap-2">
                <SearchField
                  pill
                  value={eventFilter}
                  onChange={setEventFilter}
                  placeholder="Filter events or dates..."
                  containerClassName="min-w-0 flex-1 sm:w-64 sm:flex-initial"
                  className="h-8.5 text-[12px]"
                  aria-label="Filter timeline events"
                />
                <Button
                  type="button"
                  size="pill-sm"
                  variant="outline"
                  className="h-8.5 gap-1.5 text-[12px]"
                  onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                >
                  <ArrowUpDown className="size-3.5" />
                  {sortOrder === 'asc' ? 'Oldest first' : 'Newest first'}
                </Button>
              </div>
            ) : null}
          </CardHeader>

          <CardContent className="pt-5">
            {timelineQuery.isError ? (
              <Alert variant="warning" title="Timeline unavailable">
                {errorText(timelineQuery.error, 'The timeline could not be loaded from the stored passages.')}
              </Alert>
            ) : events.length === 0 ? (
              timelineQuery.data?.generated ? (
                <EmptyState
                  title="No dated events found"
                  description="No explicit calendar dates or dated milestones were identified in the judgment text. Click Refresh timeline above to check again."
                  icon={<Clock3 className="size-5" />}
                />
              ) : (
                <EmptyState
                  title="No dated events yet"
                  description="Build a chronological list of key dates mentioned in this judgment. Click Build timeline above to start."
                  icon={<Clock3 className="size-5" />}
                />
              )
            ) : filteredEvents.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-[12.5px] text-muted-foreground">No timeline events matched “{eventFilter}”.</p>
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => setEventFilter('')}>
                  Clear filter
                </Button>
              </div>
            ) : (
              <ol className="relative ml-2.5 space-y-4 border-l-2 border-border pl-6">
                {filteredEvents.map((event, index) => {
                  const rowKey = event.id ?? `${event.eventDate ?? event.dateText ?? 'ev'}-${event.pageNumber ?? index}`;
                  const displayDate = formatTimelineDate(event.eventDate, event.dateText);
                  return (
                    <li key={rowKey} className="relative">
                      <span className="absolute -left-[31px] top-4 size-3 rounded-full border-2 border-card bg-primary ring-4 ring-primary/10" />
                      <div className="rounded-2xl border border-border/75 bg-muted/35 p-4.5 transition-all hover:border-border hover:bg-card">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-0.5 text-[11.5px] font-semibold text-primary-foreground">
                              <Calendar className="size-3" />
                              {displayDate}
                            </span>
                            {!event.eventDate && event.dateText ? (
                              <span className="text-[11.5px] text-muted-foreground">({event.dateText})</span>
                            ) : null}
                          </div>
                          {event.pageNumber ? (
                            <Button
                              variant="outline"
                              size="pill-sm"
                              className="h-7 gap-1 px-2.5 text-[11.5px]"
                              onClick={() => navigate(`/judgments/${documentId}?tab=document&page=${event.pageNumber}`)}
                            >
                              Page {event.pageNumber} <ExternalLink className="size-3" />
                            </Button>
                          ) : null}
                        </div>
                        <p className="mt-2.5 break-words text-[13.5px] font-medium leading-relaxed text-foreground">
                          {event.description}
                        </p>
                        {event.sourceExcerpt ? (
                          <p className="mt-2.5 rounded-r-xl border-l-2 border-[var(--color-brand-sky)]/50 bg-muted/45 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
                            {event.sourceExcerpt}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardContent>
        </Card>
      )}
      <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <Search className="size-3.5" /> Timeline entries are extracted directly from the judgment text, not inferred from external sources.
      </p>
    </div>
  );
}
