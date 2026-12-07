import { Link, useNavigate } from 'react-router-dom';
import { BookOpen, ExternalLink, FileText, Scale, Settings2 } from 'lucide-react';
import { quantity } from '@/lib/notify';
import type { CitationItem, DocumentStatus } from '@/types/api';
import { Button, Card, CardContent, CardHeader, CardTitle, StatusBadge } from '@/components/ui/card';
import { openCitation } from '@/components/CitationList';

export function ChatScopeRail({
  documents,
  citations,
  onEditScope,
}: {
  documents: Array<{ id: string; title: string; status: DocumentStatus }>;
  citations: CitationItem[];
  onEditScope: () => void;
}) {
  const navigate = useNavigate();

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2 py-3.5">
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="size-4 text-primary" /> Selected judgments
          </CardTitle>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-[11.5px]" onClick={onEditScope}>
            <Settings2 className="size-3.5" /> Edit
          </Button>
        </CardHeader>
        <CardContent className="p-4">
          {documents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/25 p-3 text-[12px] text-muted-foreground">
              Searching across your <span className="font-medium text-foreground">entire library</span>. Click Edit above to scope this conversation to specific cases.
            </div>
          ) : (
            <ul className="space-y-2">
              {documents.map((doc) => (
                <li key={doc.id} className="rounded-lg border border-border/80 bg-background/50 p-2.5">
                  <Link
                    to={`/judgments/${doc.id}`}
                    className="flex items-start gap-2 text-[12.5px] font-medium text-foreground hover:text-primary hover:underline"
                  >
                    <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    <span className="line-clamp-2 min-w-0 flex-1">{doc.title}</span>
                  </Link>
                  {doc.status !== 'PROCESSED' ? (
                    <div className="mt-1.5">
                      <StatusBadge status={doc.status} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2 py-3.5">
          <CardTitle className="flex items-center gap-2">
            <Scale className="size-4 text-primary" /> Thread citations
          </CardTitle>
          <span className="text-[11.5px] tabular-nums text-muted-foreground">
            {quantity(citations.length, 'source')}
          </span>
        </CardHeader>
        <CardContent className="p-4">
          {citations.length === 0 ? (
            <p className="text-[12px] text-muted-foreground">
              Verified judgment citations from answers in this conversation appear here for quick reference.
            </p>
          ) : (
            <ul className="space-y-2">
              {citations.slice(0, 12).map((citation, index) => (
                <li key={`${citation.chunkId ?? citation.documentId}-${citation.pageNumber ?? index}`}>
                  <button
                    type="button"
                    onClick={() => openCitation(navigate, citation)}
                    className="group flex w-full items-start justify-between gap-2 rounded-lg border border-border/80 bg-background/50 px-2.5 py-2 text-left transition-colors hover:border-primary/35 hover:bg-muted/40"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium text-foreground group-hover:text-primary">
                        {citation.documentTitle ?? 'Judgment'}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {citation.pageNumber ? `Page ${citation.pageNumber}` : 'Page n/a'}
                        {citation.paragraphNumber ? ` · ¶ ${citation.paragraphNumber}` : ''}
                      </p>
                    </div>
                    <ExternalLink className="mt-0.5 size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
