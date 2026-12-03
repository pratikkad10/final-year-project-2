import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, Loader2, ShieldCheck, UploadCloud, X, XCircle } from 'lucide-react';
import { notify, quantity } from '@/lib/notify';
import { api } from '@/lib/api';
import { errorText, safeDetail } from '@/lib/errors';
import { formatBytes } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, PageHeader } from '@/components/ui/card';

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
    mutationFn: async () => {
      const form = new FormData();
      for (const item of files) form.append('files', item.file, item.file.name);
      return api<UploadOutcome>('/documents/bulk', { method: 'POST', body: form });
    },
    onSuccess: (result) => {
      setOutcome(result);
      setFiles([]);
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (result.uploaded.length > 0) {
        notify.success(`${quantity(result.uploaded.length, 'judgment')} queued for processing`, {
          description:
            result.failed.length > 0
              ? `${quantity(result.failed.length, 'other file')} could not be added. See the details below.`
              : 'Extraction and indexing start automatically.',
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
    onError: (err) => {
      setError(errorText(err, 'Upload failed. Please try again.'));
    },
  });

  return (
    <div>
      <PageHeader
        title="Upload judgments"
        description="PDFs are validated, hashed for duplicate detection, stored privately and queued for extraction, chunking and embedding."
        breadcrumbs={[{ label: 'Judgment Library', href: '/judgments' }, { label: 'Upload Judgment' }]}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/judgments">Back to library</Link>
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Select PDF files</CardTitle>
          </CardHeader>
          <CardContent>
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                addFiles(event.dataTransfer.files);
              }}
              className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
                dragging ? 'border-primary bg-accent/60' : 'border-border bg-muted/20'
              }`}
            >
              <div className="flex size-11 items-center justify-center rounded-full bg-card text-primary shadow-sm">
                <UploadCloud className="size-5" />
              </div>
              <p className="mt-3 text-sm font-medium">Drag and drop judgment PDFs</p>
              <p className="mt-1 text-xs text-muted-foreground">Up to 10 files · PDF only · maximum 50 MB per file</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => inputRef.current?.click()}>
                Browse files
              </Button>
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
              <div className="mt-4 space-y-2">
                {files.map((item) => (
                  <div key={item.id} className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium">{item.file.name}</p>
                      <p className="text-[11px] text-muted-foreground">{formatBytes(item.file.size)}</p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() => setFiles((current) => current.filter((value) => value.id !== item.id))}
                      disabled={upload.isPending}
                    >
                      <X />
                    </Button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-muted-foreground">{files.length} file(s) ready</p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setFiles([])} disabled={upload.isPending}>
                      Clear
                    </Button>
                    <Button size="sm" onClick={() => upload.mutate()} loading={upload.isPending}>
                      {upload.isPending ? 'Uploading…' : 'Upload and process'}
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}

            {error ? (
              <div className="mt-4">
                <Alert variant="danger" title="Upload failed">
                  {error}
                </Alert>
              </div>
            ) : null}

            {outcome ? (
              <div className="mt-4 space-y-3">
                {outcome.uploaded.length > 0 ? (
                  <Alert variant="success" title={`${outcome.uploaded.length} file(s) accepted`}>
                    <ul className="mt-1 space-y-1">
                      {outcome.uploaded.map((item) => (
                        <li key={item.id} className="flex items-center gap-1.5">
                          <CheckCircle2 className="size-3.5" />
                          <Link to={`/judgments/${item.id}`} className="underline">
                            {item.title}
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
                          {item.fileName}
                          {item.documentId ? (
                            <>
                              {' '}
                              — already in your library:{' '}
                              <Link className="underline" to={`/judgments/${item.documentId}`}>
                                open
                              </Link>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
                {outcome.failed.length > 0 ? (
                  <Alert variant="danger" title={`${outcome.failed.length} file(s) failed`}>
                    <ul className="mt-1 space-y-1">
                      {outcome.failed.map((item) => (
                        <li key={item.fileName}>
                          {item.fileName} — {safeDetail(item.message) ?? 'this file could not be accepted'}
                        </li>
                      ))}
                    </ul>
                  </Alert>
                ) : null}
                {outcome.uploaded.length > 0 ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/judgments/processing">
                      <Loader2 className="animate-spin" /> Watch processing status
                    </Link>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>What happens next</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-3 text-[12px] text-muted-foreground">
                {[
                  ['Validation', 'PDF signature, size and integrity checks.'],
                  ['Deduplication', 'SHA-256 fingerprint, so the same judgment is never processed twice.'],
                  ['Private storage', 'Objects stay private; access is only through short-lived signed URLs.'],
                  ['Extraction', 'Page-accurate text via PyMuPDF with a pdfplumber fallback.'],
                  ['Chunking', 'Paragraph-aware passages that never cross page boundaries.'],
                  ['Embeddings', 'Hosted embedding API with dimension validation (1536).'],
                  ['Indexing', 'pgvector HNSW index plus PostgreSQL full-text search.'],
                ].map(([title, description], index) => (
                  <li key={title} className="flex gap-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground">
                      {index + 1}
                    </span>
                    <span>
                      <span className="font-medium text-foreground">{title}</span> — {description}
                    </span>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2">
              <p className="flex items-center gap-1.5 text-[12px] font-medium">
                <ShieldCheck className="size-4 text-emerald-600" /> Your documents stay private
              </p>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                Judgments are scoped to your account. Retrieval always filters by ownership before evidence reaches an
                AI provider, and only the retrieved excerpts are sent.
              </p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge variant="outline">Scanned PDFs need OCR</Badge>
                <Badge variant="outline">Duplicate detection</Badge>
                <Badge variant="outline">Retry supported</Badge>
              </div>
            </CardContent>
          </Card>

          {outcome?.failed.length ? (
            <Card>
              <CardContent className="flex items-start gap-2 text-[11.5px] text-muted-foreground">
                <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                Failed files are never marked as processed. Fix the PDF or retry from Processing Status.
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
