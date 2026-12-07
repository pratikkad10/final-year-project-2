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
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  scopeSummary: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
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
        placeholder="Ask a legal question about the selected judgments..."
        rows={2}
        disabled={streaming}
        className="min-h-[56px] resize-none border-0 bg-transparent px-1 py-1 text-[13.5px] shadow-none focus-visible:border-0"
        aria-label="Question"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-2 py-0.5 font-medium text-foreground/85">
            <BookOpen className="size-3" /> {scopeSummary}
          </span>
          <span className="hidden sm:inline">Enter to send · Shift+Enter for new line</span>
        </div>
        <div className="flex items-center gap-1.5">
          {streaming ? (
            <Button variant="outline" size="sm" onClick={onStop}>
              <Square /> Stop
            </Button>
          ) : null}
          <Button size="sm" onClick={onSend} disabled={streaming || value.trim().length < 3}>
            <ArrowUp /> Ask
          </Button>
        </div>
      </div>
    </div>
  );
}
