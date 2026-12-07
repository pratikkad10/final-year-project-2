import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, Download, Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { downloadBlob } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';

pdfjsLib.GlobalWorkerOptions.workerSrc = `${workerSrc}${workerSrc.includes('?') ? '&' : '?'}v=2`;

interface HighlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Props {
  url?: string;
  blob?: Blob;
  page: number;
  onPageChange: (page: number) => void;
  onDownload?: () => void;
  highlight?: string;
  fileName?: string;
}

/**
 * Canvas PDF viewer. The highlight overlay is a best-effort word-level match of
 * the cited excerpt on the page; the exact passage text is always shown in the
 * evidence panel by the caller, so the citation remains readable either way.
 */
export function PdfViewer({ url, blob, page, onPageChange, onDownload, highlight, fileName }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef(page);
  const onPageChangeRef = useRef(onPageChange);
  pageRef.current = page;
  onPageChangeRef.current = onPageChange;

  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const [rects, setRects] = useState<HighlightRect[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoading(true);
    setError(null);
    setDoc(null);

    (async () => {
      try {
        const source = blob
          ? { data: new Uint8Array(await blob.arrayBuffer()) }
          : url
            ? { url, withCredentials: false }
            : null;
        if (!source || cancelled) return;
        task = pdfjsLib.getDocument(source);
        const loaded = await task.promise;
        if (cancelled) {
          void loaded.destroy();
          return;
        }
        loadedDoc = loaded;
        setDoc(loaded);
        setNumPages(loaded.numPages);
        if (pageRef.current > loaded.numPages) onPageChangeRef.current(1);
      } catch {
        // pdf.js messages describe internals; show copy that helps instead.
        if (!cancelled) setError('This document could not be displayed. Try downloading it instead.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (loadedDoc) void loadedDoc.destroy();
      else if (task) void task.destroy();
    };
  }, [blob, url]);

  useEffect(() => {
    if (!doc) return;
    let cancelled = false;

    (async () => {
      try {
        const safePage = Math.min(Math.max(page, 1), doc.numPages);
        const pdfPage = await doc.getPage(safePage);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const context = canvas.getContext('2d');
        if (!context) return;
        await pdfPage.render({
          canvasContext: context,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
        }).promise;
        if (cancelled) return;

        const words = new Set(
          (highlight ?? '')
            .toLowerCase()
            .match(/[a-z0-9]{5,}/g)
            ?.slice(0, 250) ?? [],
        );
        if (words.size === 0) {
          setRects([]);
          return;
        }
        const content = await pdfPage.getTextContent();
        const next: HighlightRect[] = [];
        for (const item of content.items) {
          if (!('str' in item) || !('transform' in item)) continue;
          const text = String(item.str).toLowerCase().replace(/[^a-z0-9]/g, '');
          if (text.length < 5 || !words.has(text)) continue;
          const transform = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const height = (item.height || 10) * scale;
          next.push({
            left: transform[4],
            top: transform[5] - height,
            width: (item.width || 10) * scale,
            height: height * 1.3,
          });
        }
        if (!cancelled) setRects(next);
      } catch (err) {
        if (!cancelled) setError('This page could not be drawn. Try another page or download the file.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [doc, page, scale, highlight]);

  const go = useCallback(
    (target: number) => {
      if (!numPages) return;
      onPageChange(Math.min(Math.max(target, 1), numPages));
    },
    [numPages, onPageChange],
  );

  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_4px_20px_-10px_rgba(15,23,42,0.08)] dark:shadow-none">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/70 bg-muted/35 px-4 py-2.5">
        <Button variant="outline" size="icon-sm" className="rounded-full" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous PDF page">
          <ChevronLeft />
        </Button>
        <span className="min-w-[92px] text-center text-[12px] text-muted-foreground tabular-nums">
          Page
          <input
            type="number"
            value={page}
            min={1}
            max={numPages || 1}
            onChange={(event) => go(Number(event.target.value))}
            className="mx-1.5 w-12 rounded-full border border-border bg-card px-2 py-0.5 text-center text-[12px] text-foreground"
            aria-label="PDF page number"
          />
          of {numPages || '-'}
        </span>
        <Button variant="outline" size="icon-sm" className="rounded-full" onClick={() => go(page + 1)} disabled={page >= numPages} aria-label="Next PDF page">
          <ChevronRight />
        </Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={() => setScale((value) => Math.max(0.6, value - 0.15))} aria-label="Zoom out">
          <ZoomOut />
        </Button>
        <span className="w-10 text-center text-[11px] font-medium text-muted-foreground tabular-nums">{Math.round(scale * 100)}%</span>
        <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={() => setScale((value) => Math.min(2.5, value + 0.15))} aria-label="Zoom in">
          <ZoomIn />
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {highlight ? (
            <span className="hidden text-[11px] text-muted-foreground sm:block">Cited excerpt highlighted</span>
          ) : null}
          {onDownload || blob ? (
            <Button
              variant="outline"
              size="pill-sm"
              onClick={() => {
                if (onDownload) onDownload();
                else if (blob) downloadBlob(blob, fileName ?? 'judgment.pdf');
              }}
            >
              <Download /> PDF
            </Button>
          ) : url ? (
            <Button variant="outline" size="pill-sm" asChild>
              <a href={url} download={fileName ?? 'judgment.pdf'} target="_blank" rel="noreferrer">
                <Download /> PDF
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      <div ref={wrapRef} className="relative max-h-[70vh] overflow-auto bg-muted/60 p-4 dark:bg-zinc-950">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading judgment
          </div>
        ) : null}
        {error ? (
          <div className="p-4">
            <Alert variant="danger" title="PDF unavailable">
              {error}
            </Alert>
          </div>
        ) : null}
        <div className="pdf-canvas-wrap relative mx-auto w-fit">
          <canvas ref={canvasRef} className="rounded-sm bg-white shadow-sm" />
          <div className="pointer-events-none absolute inset-0">
            {rects.map((rect, index) => (
              <span
                key={index}
                className="absolute rounded-[1px] bg-amber-300/45 ring-1 ring-amber-400/60 dark:bg-amber-400/30"
                style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
