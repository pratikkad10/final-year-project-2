import type { RefObject } from 'react';
import { ArrowUp, BookOpen, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';

export function ConversationComposer({
  textareaRef,
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  scopeSummary,
  onOpenScope,
  hasSelection = true,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  scopeSummary: string;
  onOpenScope?: () => void;
  hasSelection?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-border/80 bg-card p-3.5 shadow-[0_8px_24px_-14px_rgba(15,23,42,0.1)] dark:shadow-none">
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onSend();
          }
        }}
        placeholder={
          hasSelection
            ? 'Ask a legal question about the selected judgments...'
            : 'Select at least one judgment to ask a question...'
        }
        rows={2}
        disabled={streaming}
        className="min-h-[56px] resize-none border-0 bg-transparent px-1 py-1 text-[13.5px] shadow-none focus-visible:border-0"
        aria-label="Question"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/65 pt-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          {onOpenScope ? (
            <button
              type="button"
              onClick={onOpenScope}
              className={
                hasSelection
                  ? 'inline-flex items-center gap-1 rounded-full bg-muted/75 px-2.5 py-0.5 font-medium text-foreground/85 transition-colors hover:bg-muted'
                  : 'inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-medium text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-300'
              }
            >
              <BookOpen className="size-3" /> {scopeSummary}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted/75 px-2.5 py-0.5 font-medium text-foreground/85">
              <BookOpen className="size-3" /> {scopeSummary}
            </span>
          )}
          <span className="hidden sm:inline">Enter to send · Shift+Enter for new line</span>
        </div>
        <div className="flex items-center gap-1.5">
          {streaming ? (
            <Button variant="outline" size="pill-sm" onClick={onStop}>
              <Square /> Stop
            </Button>
          ) : null}
          <Button size="pill-sm" onClick={onSend} disabled={streaming || value.trim().length < 3}>
            <ArrowUp /> Ask
          </Button>
        </div>
      </div>
    </div>
  );
}
