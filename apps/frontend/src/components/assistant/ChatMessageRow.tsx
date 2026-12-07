import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, RotateCcw, Scale, ShieldCheck, UserRound } from 'lucide-react';
import { quantity } from '@/lib/notify';
import { formatDateTime } from '@/lib/utils';
import type { ChatMessageItem } from '@/types/api';
import { Alert, Badge, Button, Spinner } from '@/components/ui/card';
import { AnswerMarkdown, cleanAnswerText } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';

export interface StreamingMeta {
  retrievalNotes?: string[];
  insufficientEvidence?: boolean;
  evidenceQuality?: string | null;
}

export type LocalChatMessage = ChatMessageItem & StreamingMeta;

export function ChatMessageRow({
  message,
  streaming,
  onRetry,
}: {
  message: LocalChatMessage;
  streaming: boolean;
  onRetry: (message: LocalChatMessage) => void;
}) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(cleanAnswerText(message.content));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard permission may be denied */
    }
  };

  if (message.role === 'USER') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-xl border border-primary/15 bg-accent/70 px-4 py-2.5 text-[13.5px] leading-relaxed text-foreground sm:max-w-[70%]">
          <div className="mb-1 flex items-center justify-end gap-1.5 text-[10.5px] font-medium text-muted-foreground">
            <span>You</span>
            <UserRound className="size-3" />
          </div>
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="w-full max-w-3xl rounded-xl border border-border/80 bg-background/45 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-accent text-accent-foreground">
              <Scale className="size-3.5" />
            </span>
            <span className="text-[12.5px] font-semibold text-foreground">Research Assistant</span>
            {message.status === 'STREAMING' ? (
              <Badge variant="primary" dot>
                Drafting response
              </Badge>
            ) : message.evidenceQuality ? (
              <Badge variant={message.evidenceQuality === 'strong' ? 'success' : 'primary'} dot>
                {message.evidenceQuality === 'strong'
                  ? 'Strong evidence'
                  : message.evidenceQuality === 'moderate'
                    ? 'Grounded answer'
                    : 'Limited evidence'}
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            {message.createdAt ? <span>{formatDateTime(message.createdAt)}</span> : null}
            {message.status === 'COMPLETE' && message.content ? (
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label="Copy answer"
              >
                {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            ) : null}
          </div>
        </div>

        {message.status === 'FAILED' ? (
          <Alert variant="danger" title="The assistant could not complete this answer">
            {message.error ?? 'Could not complete this answer.'}
            <div className="mt-2.5">
              <Button variant="outline" size="sm" onClick={() => onRetry(message)} disabled={streaming}>
                <RotateCcw /> Retry
              </Button>
            </div>
          </Alert>
        ) : message.content ? (
          <AnswerMarkdown
            content={message.status === 'STREAMING' ? cleanAnswerText(message.content) : message.content}
            citations={message.citations}
            onCitationClick={(citation) => openCitation(navigate, citation)}
          />
        ) : (
          <div className="flex items-center gap-2.5 py-2 text-[12.5px] text-muted-foreground">
            <Spinner /> Reviewing your judgments to prepare an answer...
          </div>
        )}

        {message.status === 'COMPLETE' ? (
          <>
            <CitationList citations={message.citations} />
            <div className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <ShieldCheck className="size-3.5 shrink-0 text-emerald-600" />
              <span>
                {message.citations.length > 0
                  ? `Supported by ${quantity(message.citations.length, 'verified source')}. Verify before relying on it.`
                  : 'Generated from your selected judgments. Verify against the original pages before relying on it.'}
              </span>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
