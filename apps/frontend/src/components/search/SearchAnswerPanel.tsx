import { useNavigate } from 'react-router-dom';
import { BookOpen, MessageSquare, Scale, ShieldCheck, Square } from 'lucide-react';
import type { CitationItem } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, Spinner } from '@/components/ui/card';
import { AnswerMarkdown, cleanAnswerText } from '@/components/AnswerMarkdown';
import { CitationList, openCitation } from '@/components/CitationList';

export interface SearchAnswerState {
  status: 'idle' | 'streaming' | 'complete' | 'error';
  content: string;
  citations: CitationItem[];
  insufficientEvidence: boolean;
  evidenceQuality: string | null;
  error: string | null;
  usedDocumentIds: string[];
}

export const INITIAL_ANSWER_STATE: SearchAnswerState = {
  status: 'idle',
  content: '',
  citations: [],
  insufficientEvidence: false,
  evidenceQuality: null,
  error: null,
  usedDocumentIds: [],
};

export function SearchAnswerPanel({
  query,
  answerState,
  onRunAnswer,
  onStopAnswer,
  onPromoteToChat,
  promoting,
}: {
  query: string;
  answerState: SearchAnswerState;
  onRunAnswer: () => void;
  onStopAnswer: () => void;
  onPromoteToChat: () => void;
  promoting: boolean;
}) {
  const navigate = useNavigate();

  if (query.trim().length < 3) return null;

  if (answerState.status === 'idle') {
    return (
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
            <BookOpen className="size-4 shrink-0 text-[var(--color-brand-sky)]" />
            <span>Synthesise a grounded answer with page-verified citations from these matching passages?</span>
          </div>
          <Button size="pill-sm" variant="outline" onClick={onRunAnswer}>
            <Scale /> Summarise answer
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-border/85">
      <CardContent className="p-6">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400">
              <Scale className="size-4" />
            </span>
            <span className="text-[14px] font-semibold tracking-tight text-foreground">Research Answer</span>
            {answerState.status === 'streaming' ? (
              <Badge variant="primary" dot>
                Preparing answer...
              </Badge>
            ) : !answerState.insufficientEvidence && answerState.evidenceQuality === 'limited' ? (
              <Badge variant="warning" dot>
                Limited evidence
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {answerState.status === 'streaming' ? (
              <Button size="pill-sm" variant="outline" onClick={onStopAnswer}>
                <Square /> Stop
              </Button>
            ) : answerState.status === 'complete' && !answerState.insufficientEvidence && answerState.content ? (
              <Button size="pill-sm" variant="outline" loading={promoting} onClick={onPromoteToChat}>
                <MessageSquare /> Continue in Assistant
              </Button>
            ) : null}
          </div>
        </div>

        {answerState.status === 'error' ? (
          <Alert variant="danger" title="Could not prepare an answer">
            {answerState.error ?? 'Unable to complete the answer right now.'}{' '}
            <button type="button" className="font-medium underline" onClick={onRunAnswer}>
              Retry
            </button>
          </Alert>
        ) : answerState.status === 'complete' && answerState.insufficientEvidence ? (
          <Alert variant="warning" title="No relevant judgment evidence found">
            {answerState.content}
          </Alert>
        ) : answerState.content ? (
          <>
            <AnswerMarkdown
              content={
                answerState.status === 'streaming' ? cleanAnswerText(answerState.content) : answerState.content
              }
              citations={answerState.citations}
              onCitationClick={(citation) => openCitation(navigate, citation)}
            />
            {answerState.status === 'complete' ? (
              <>
                <CitationList citations={answerState.citations} />
                <p className="mt-3 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <ShieldCheck className="size-3.5 text-emerald-600" />
                  Based on your uploaded judgments. Click any source citation to verify the exact page.
                </p>
              </>
            ) : null}
          </>
        ) : (
          <div className="flex items-center gap-2.5 py-2 text-[13px] text-muted-foreground">
            <Spinner /> Reviewing relevant passages to prepare your answer...
          </div>
        )}
      </CardContent>
    </Card>
  );
}
