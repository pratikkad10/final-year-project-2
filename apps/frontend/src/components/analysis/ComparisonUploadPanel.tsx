import { useCallback, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Loader2, RotateCcw, Search, Square, Trash2, UploadCloud, X } from 'lucide-react';
import { api } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { notify, quantity } from '@/lib/notify';
import { cn, formatDate, friendlyProcessingStage } from '@/lib/utils';
import type { DocumentSummary } from '@/types/api';
import { Button, Skeleton, StatusBadge } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/overlays';

interface UploadOutcome {
  uploaded: Array<{ id: string; title: string; fileName: string }>;
  duplicates: Array<{ fileName: string; documentId?: string; title?: string; message: string }>;
  failed: Array<{ fileName: string; message: string }>;
  total: number;
}

interface ComparisonUploadPanelProps {
  documents: DocumentSummary[];
  isLoading: boolean;
  selected: string[];
  onChange: (ids: string[]) => void;
  max?: number;
  disabled?: boolean;
  onUploaded: (documentIds: string[]) => void;
  onRetryDoc: (id: string) => void;
  onCancelDoc: (id: string) => void;
  onDeleteDoc: (doc: DocumentSummary) => void;
  retryingId?: string | null;
  cancellingId?: string | null;
  deletingId?: string | null;
}

export function ComparisonUploadPanel({
  documents,
  isLoading,
  selected,
  onChange,
  max = 10,
  disabled = false,
  onUploaded,
  onRetryDoc,
  onCancelDoc,
  onDeleteDoc,
  retryingId = null,
  cancellingId = null,
  deletingId = null,
}: ComparisonUploadPanelProps) {
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const form = new FormData();
      files.forEach((file) => form.append('files', file, file.name));
      return api<UploadOutcome>('/documents/bulk?scope=COMPARISON', { method: 'POST', body: form });
    },
    onSuccess: (result) => {
      const ids = [
        ...result.uploaded.map((item) => item.id),
        ...result.duplicates.map((item) => item.documentId).filter((id): id is string => Boolean(id)),
      ];
      if (ids.length > 0) onUploaded(ids);
      if (result.uploaded.length > 0) {
        notify.success(`${quantity(result.uploaded.length, 'comparison judgment')} added`, {
          description: 'Preparing passages automatically. They will become selectable as soon as ready.',
        });
      }
      if (result.duplicates.length > 0) {
        notify.info(`${quantity(result.duplicates.length, 'already uploaded PDF')} selected for comparison`);
      }
      if (result.failed.length > 0) {
        notify.error(`${quantity(result.failed.length, 'file')} could not be added`);
      }
    },
    onError: (err: Error) => {
      notify.error(errorText(err, 'Could not upload comparison PDFs'));
    },
  });

  const handleFiles = useCallback(
    (incoming: FileList | File[]) => {
      const valid: File[] = [];
      for (const file of Array.from(incoming)) {
        if (!file.name.toLowerCase().endsWith('.pdf')) {
          notify.error(`${file.name} is not a PDF`);
          continue;
        }
        if (file.size > 50 * 1024 * 1024) {
          notify.error(`${file.name} exceeds the 50 MB limit`);
          continue;
        }
        valid.push(file);
        if (valid.length >= 10) break;
      }
      if (valid.length > 0) upload.mutate(valid);
    },
    [upload],
  );

  const toggle = useCallback(
    (id: string, checked: boolean) => {
      if (checked) {
        if (selected.length >= max || selected.includes(id)) return;
        onChange([...selected, id]);
      } else {
        onChange(selected.filter((item) => item !== id));
      }
    },
    [max, onChange, selected],
  );

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return documents;
    return documents.filter(
      (doc) =>
        doc.title.toLowerCase().includes(trimmed) ||
        (doc.metadata?.court ?? '').toLowerCase().includes(trimmed) ||
        (doc.metadata?.caseNumber ?? '').toLowerCase().includes(trimmed),
    );
  }, [documents, query]);

  return (
    <div className="w-full min-w-0 space-y-2.5">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!disabled && !upload.isPending) handleFiles(event.dataTransfer.files);
        }}
        className={cn(
          'w-full min-w-0 rounded-2xl border border-dashed px-3.5 py-3.5 text-center transition-colors',
          dragging ? 'border-primary bg-muted/65' : 'border-border bg-muted/30 hover:bg-muted/45',
        )}
      >
        <div className="flex w-full min-w-0 flex-col items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="pill-sm"
            className="w-full min-w-0 px-3 text-[12.5px]"
            disabled={disabled || upload.isPending}
            loading={upload.isPending}
            onClick={() => inputRef.current?.click()}
            aria-label="Upload PDFs for comparison"
          >
            {!upload.isPending ? <UploadCloud className="size-3.5" /> : null}
            <span className="truncate">{upload.isPending ? 'Uploading PDFs...' : 'Upload PDFs to compare'}</span>
          </Button>
          <p className="w-full break-words text-[10.5px] leading-snug text-muted-foreground">
            Kept separate from your library (up to 10 PDFs).
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files) handleFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </div>

      {documents.length > 4 || query.trim().length > 0 ? (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter comparison uploads"
            className="h-8.5 rounded-full pl-8.5 pr-7 text-[12px]"
            aria-label="Filter comparison uploads"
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
      ) : null}

      <div className="scrollbar-thin max-h-52 overflow-y-auto rounded-2xl border border-border/80 bg-card">
        {isLoading ? (
          <div className="space-y-1 p-2">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-9 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-3 py-5 text-center text-[11.5px] text-muted-foreground">
            {query.trim()
              ? `No comparison uploads matched "${query.trim()}".`
              : 'No comparison PDFs yet. Upload judgments above to compare them independently.'}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((doc) => {
              const isReady = doc.status === 'PROCESSED' || (doc.status === 'ARCHIVED' && Boolean(doc.processedAt));
              const isPreparing = ['QUEUED', 'PROCESSING', 'PENDING', 'UPLOADED'].includes(doc.status);
              const checked = selectedSet.has(doc.id);
              return (
                <li
                  key={doc.id}
                  className={cn(
                    'flex items-start gap-2 px-2.5 py-2 transition-colors',
                    isReady && 'hover:bg-muted/50',
                    checked && 'bg-accent/50',
                  )}
                >
                  <span className={cn('pt-0.5', disabled && 'pointer-events-none opacity-50')}>
                    {isReady ? (
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => {
                          if (!disabled) toggle(doc.id, value);
                        }}
                        ariaLabel={`Select ${doc.title}`}
                      />
                    ) : isPreparing ? (
                      <Loader2 className="size-4 animate-spin text-[var(--color-brand-sky)]" />
                    ) : null}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[12px] font-medium text-foreground" title={doc.title}>
                        {doc.title}
                      </span>
                      {doc.status !== 'PROCESSED' ? <StatusBadge status={doc.status} className="shrink-0" /> : null}
                    </div>
                    <p className="mt-0.5 flex flex-wrap gap-x-2 text-[10.5px] text-muted-foreground">
                      {isPreparing ? (
                        <span>
                          {doc.latestJob ? friendlyProcessingStage(doc.latestJob.stage) : 'Preparing...'}
                          {doc.latestJob ? ` (${doc.latestJob.progress}%)` : ''}
                        </span>
                      ) : doc.status === 'FAILED' || doc.status === 'OCR_REQUIRED' ? (
                        <span className="line-clamp-1 text-destructive">
                          {doc.processingError ?? 'Could not prepare this PDF.'}
                        </span>
                      ) : (
                        <>
                          {doc.metadata?.court ? <span className="truncate">{doc.metadata.court}</span> : null}
                          {doc.metadata?.decisionDate ? <span>{formatDate(doc.metadata.decisionDate)}</span> : null}
                          <span>{doc.pageCount} pages</span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {isPreparing ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={disabled || cancellingId === doc.id}
                        onClick={() => onCancelDoc(doc.id)}
                        aria-label={`Cancel preparing ${doc.title}`}
                      >
                        <Square className="size-3.5" />
                      </Button>
                    ) : null}
                    {doc.status === 'FAILED' || doc.status === 'OCR_REQUIRED' ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={disabled || retryingId === doc.id}
                        onClick={() => onRetryDoc(doc.id)}
                        aria-label={`Retry preparing ${doc.title}`}
                      >
                        <RotateCcw className="size-3.5" />
                      </Button>
                    ) : null}
                    {!isPreparing ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        disabled={disabled || deletingId === doc.id}
                        onClick={() => onDeleteDoc(doc)}
                        aria-label={`Remove ${doc.title}`}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
