import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  FileText,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText, safeDetail } from '@/lib/errors';
import { cn, formatBytes } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, PageHeader, Progress } from '@/components/ui/card';

interface UploadOutcome {
  uploaded: Array<{ id: string; title: string; fileName: string }>;
  duplicates: Array<{ fileName: string; documentId?: string; title?: string; message: string }>;
  failed: Array<{ fileName: string; message: string }>;
  total: number;
}

interface SelectedFile {
  file: File;
  id: string;
}

export function UploadPage() {
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [failedFilesCache, setFailedFilesCache] = useState<SelectedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [outcome, setOutcome] = useState<UploadOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const queryClient = useQueryClient();

  const addFiles = useCallback((incoming: FileList | File[]) => {
    const next: SelectedFile[] = [];
    for (const file of Array.from(incoming)) {
      if (!file.name.toLowerCase().endsWith('.pdf')) {
        notify.error(`${file.name} is not a PDF`);
        continue;
      }
      if (file.size > 50 * 1024 * 1024) {
        notify.error(`${file.name} exceeds the 50 MB limit`);
        continue;
      }
      next.push({ file, id: `${file.name}-${file.size}-${file.lastModified}` });
    }
    setFiles((current) => {
      const existing = new Set(current.map((item) => item.id));
      return [...current, ...next.filter((item) => !existing.has(item.id))].slice(0, 10);
    });
    setOutcome(null);
    setError(null);
  }, []);

  const upload = useMutation({
    mutationFn: async (targetFiles: SelectedFile[]) => {
      const form = new FormData();
      for (const item of targetFiles) form.append('files', item.file, item.file.name);
      return api<UploadOutcome>('/documents/bulk', { method: 'POST', body: form });
    },
    onSuccess: (result, submitted) => {
      setOutcome(result);
      const failedNames = new Set(result.failed.map((item) => item.fileName));
      setFailedFilesCache(submitted.filter((item) => failedNames.has(item.file.name)));
      setFiles([]);
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (result.uploaded.length > 0) {
        notify.success(`${quantity(result.uploaded.length, 'judgment')} added and being prepared`, {
          description:
            result.failed.length > 0
              ? `${quantity(result.failed.length, 'other file')} could not be added. See the details below.`
              : 'Pages and case details are prepared automatically.',
        });
      } else if (result.failed.length > 0) {
        notify.error('Upload failed', { description: 'None of the selected files could be added. See the details below.' });
      }
      if (result.duplicates.length > 0) {
        notify.warning(`${quantity(result.duplicates.length, 'duplicate file')} skipped`, {
          description: 'The same PDF is already in your library.',
        });
      }
    },
    onError: (err, submitted) => {
      setFailedFilesCache(submitted);
      setError(errorText(err, 'Upload failed. Please try again.'));
    },
  });

  const retryFailed = () => {
    if (failedFilesCache.length === 0 || upload.isPending) return;
    setError(null);
    setOutcome(null);
    setFiles(failedFilesCache);
  };

  const totalBytes = files.reduce((acc, item) => acc + item.file.size, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Upload judgments"
        description="Add court judgment PDFs to your private library for search, structured summaries, and citation-verified answers."
        breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Upload Judgment' }]}
        actions={
          <Button variant="outline" size="pill-sm" asChild>
            <Link to="/judgments">Back to library</Link>
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-7 xl:col-span-8">
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>Upload PDF documents</CardTitle>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Batch upload up to 10 text-based PDFs (maximum 50 MB each)
              </p>
            </div>
            {files.length > 0 ? (
              <Badge variant="primary" dot>
                {files.length}/10 queued · {formatBytes(totalBytes)}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (!upload.isPending) addFiles(event.dataTransfer.files);
              }}
              className={cn(
                'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors',
                dragging
                  ? 'border-primary bg-accent/65'
                  : 'border-border bg-muted/35 hover:border-muted-foreground/40 hover:bg-muted/50',
              )}
            >
              <div className="flex size-13 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)] shadow-xs">
                <UploadCloud className="size-5" />
              </div>
              <p className="mt-4 text-[14.5px] font-semibold text-foreground">Drag and drop judgment PDFs here</p>
              <p className="mt-1 max-w-sm text-[12.5px] text-muted-foreground">
                Select one or more court judgment files. SHA-256 duplicate checks prevent duplicate uploads automatically.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="pill-sm"
                  disabled={upload.isPending}
                  onClick={() => inputRef.current?.click()}
                >
                  Browse files
                </Button>
                <span className="text-[11.5px] text-muted-foreground">PDF only · Max 50 MB/file</span>
              </div>
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="hidden"
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </div>

            {files.length > 0 ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-foreground">Selected queue ({files.length})</span>
                  <button
                    type="button"
                    disabled={upload.isPending}
                    onClick={() => setFiles([])}
                    className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                  >
                    Clear all
                  </button>
                </div>

                {upload.isPending ? (
                  <div className="rounded-2xl border border-border/80 bg-muted/45 p-3.5">
                    <div className="mb-2 flex items-center justify-between text-[12px]">
                      <span className="flex items-center gap-2 font-medium text-foreground">
                        <Loader2 className="size-3.5 animate-spin text-[var(--color-brand-sky)]" /> Uploading and validating PDFs...
                      </span>
                      <span className="text-muted-foreground">{quantity(files.length, 'file')}</span>
                    </div>
                    <Progress value={65} tone="lime" />
                  </div>
                ) : null}

                <ul className="divide-y divide-border/70 rounded-2xl border border-border/80 bg-card">
                  {files.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                        <FileText className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-foreground">{item.file.name}</p>
                        <p className="text-[11.5px] tabular-nums text-muted-foreground">{formatBytes(item.file.size)}</p>
                      </div>
                      <Badge variant={upload.isPending ? 'primary' : 'outline'} dot={upload.isPending}>
                        {upload.isPending ? 'Uploading' : 'Queued'}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${item.file.name}`}
                        onClick={() => setFiles((current) => current.filter((value) => value.id !== item.id))}
                        disabled={upload.isPending}
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <Button size="pill" onClick={() => upload.mutate(files)} loading={upload.isPending}>
                    {upload.isPending ? 'Uploading...' : `Upload and process (${files.length})`}
                  </Button>
                </div>
              </div>
            ) : null}

            {error ? (
              <Alert
                variant="danger"
                title="Upload failed"
                action={
                  failedFilesCache.length > 0 ? (
                    <Button variant="outline" size="sm" onClick={retryFailed}>
                      <RotateCcw /> Retry
                    </Button>
                  ) : undefined
                }
              >
                {error}
              </Alert>
            ) : null}

            {outcome ? (
              <div className="space-y-3">
                {outcome.uploaded.length > 0 ? (
                  <Alert variant="success" title={`${outcome.uploaded.length} file(s) accepted`}>
                    <ul className="mt-1.5 space-y-1.5">
                      {outcome.uploaded.map((item) => (
                        <li key={item.id} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
                            <Link to={`/judgments/${item.id}`} className="truncate font-medium text-foreground underline-offset-2 hover:underline">
                              {item.title}
                            </Link>
                          </span>
                          <Link to={`/judgments/${item.id}`} className="shrink-0 text-[11.5px] font-medium text-[var(--color-link)] hover:underline">
                            Open
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
                {outcome.duplicates.length > 0 ? (
                  <Alert variant="warning" title={`${outcome.duplicates.length} duplicate(s) skipped`}>
                    <ul className="mt-1 space-y-1">
                      {outcome.duplicates.map((item) => (
                        <li key={item.fileName}>
                          <span className="font-medium text-foreground">{item.fileName}</span>
                          {item.documentId ? (
                            <>
                              {' '}
                              is already in your library —{' '}
                              <Link className="font-medium text-[var(--color-link)] underline" to={`/judgments/${item.documentId}`}>
                                open judgment
                              </Link>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
                {outcome.failed.length > 0 ? (
                  <Alert
                    variant="danger"
                    title={`${outcome.failed.length} file(s) failed`}
                    action={
                      failedFilesCache.length > 0 ? (
                        <Button variant="outline" size="sm" onClick={retryFailed}>
                          <RotateCcw /> Retry failed
                        </Button>
                      ) : undefined
                    }
                  >
                    <ul className="mt-1 space-y-1">
                      {outcome.failed.map((item) => (
                        <li key={item.fileName}>
                          <span className="font-medium text-foreground">{item.fileName}:</span>{' '}
                          {safeDetail(item.message) ?? 'this file could not be accepted'}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
                {outcome.uploaded.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" asChild>
                      <Link to="/judgments/processing">
                        <Loader2 className="animate-spin" /> View preparation status
                      </Link>
                    </Button>
                    <Button variant="ghost" size="sm" asChild>
                      <Link to="/judgments">
                        Go to library <ArrowRight />
                      </Link>
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <div className="space-y-4 lg:col-span-5 xl:col-span-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="size-4 text-[var(--color-brand-sky)]" /> What happens after upload
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-4 text-[12.5px]">
                {[
                  [
                    'Page-by-page extraction',
                    'Text is extracted per PDF page while detecting encrypted or scanned documents cleanly.',
                  ],
                  [
                    'Metadata & passage indexing',
                    'Courts, case numbers, dates, judges, acts, and page-bounded searchable passages are indexed.',
                  ],
                  [
                    'Citation-verified research',
                    'Ask questions, run hybrid search, generate summaries, or compare cases with exact page links.',
                  ],
                ].map(([title, description], index) => (
                  <li key={title} className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                      {index + 1}
                    </span>
                    <div>
                      <p className="font-medium text-foreground">{title}</p>
                      <p className="mt-0.5 leading-relaxed text-muted-foreground">{description}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCheck2 className="size-4 text-[var(--color-brand-sky)]" /> Document preparation checklist
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[12.5px] text-muted-foreground">
              <p>Use text-based PDFs where text is selectable; image-only scans are flagged as Scanned PDF.</p>
              <p>Keep individual files under 50 MB and upload up to 10 PDFs per batch.</p>
              <p>Want to compare cases without adding them to your main library? Use Comparison uploads in Analysis.</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2 p-4">
              <p className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <ShieldCheck className="size-4 text-emerald-600" /> Private to your account
              </p>
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                Uploaded judgments are stored privately and never shared across accounts. Every AI answer verifies citations against your stored source text.
              </p>
            </CardContent>
          </Card>

          {outcome?.failed.length ? (
            <Card>
              <CardContent className="flex items-start gap-2.5 p-4 text-[12px] text-muted-foreground">
                <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                <span>
                  Files that could not be read are excluded from search. Review the PDF or retry from Preparation Status.
                </span>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
