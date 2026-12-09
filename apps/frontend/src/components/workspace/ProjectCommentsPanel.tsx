import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MessageSquareText, Send, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { notify } from '@/lib/notify';
import { relativeTime } from '@/lib/utils';
import { useAuth } from '@/contexts/auth';
import type { ProjectCommentItem, ProjectEffectiveRole } from '@/types/api';
import { Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Skeleton } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';

export function ProjectCommentsPanel({
  projectId,
  myRole,
}: {
  projectId: string;
  myRole: ProjectEffectiveRole;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');

  const canComment = myRole !== 'VIEWER';
  const isEditorOrOwner = myRole === 'OWNER' || myRole === 'EDITOR';

  const { data, isLoading } = useQuery({
    queryKey: ['projects', projectId, 'comments'],
    queryFn: () => api<{ items: ProjectCommentItem[] }>(`/research/projects/${projectId}/comments`),
    enabled: Boolean(projectId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'comments'] });
    void queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
  };

  const addMutation = useMutation({
    mutationFn: () =>
      api(`/research/projects/${projectId}/comments`, {
        method: 'POST',
        json: { body: body.trim(), targetType: 'PROJECT' },
      }),
    onSuccess: () => {
      setBody('');
      notify.success('Review comment added');
      invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const resolveMutation = useMutation({
    mutationFn: (commentId: string) =>
      api(`/research/projects/${projectId}/comments/${commentId}/resolve`, { method: 'PATCH' }),
    onSuccess: invalidate,
    onError: (err: Error) => notify.error(err),
  });

  const deleteMutation = useMutation({
    mutationFn: (commentId: string) =>
      api(`/research/projects/${projectId}/comments/${commentId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Comment deleted');
      invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const items = data?.items ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquareText className="size-4 text-[var(--color-brand-sky)]" /> Review & Team Comments
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {canComment ? (
          <div className="space-y-2">
            <Textarea
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Leave a review note or verification request for the team..."
              aria-label="New review comment"
            />
            <div className="flex justify-end">
              <Button
                size="pill-sm"
                onClick={() => addMutation.mutate()}
                loading={addMutation.isPending}
                disabled={!body.trim()}
              >
                <Send /> Post comment
              </Button>
            </div>
          </div>
        ) : null}

        {isLoading ? (
          <Skeleton className="h-24 w-full rounded-xl" />
        ) : items.length === 0 ? (
          <EmptyState
            title="No review comments yet"
            description="Reviewers, editors, and the owner can discuss citations and brief strategy here."
          />
        ) : (
          <ul className="space-y-2.5">
            {items.map((comment) => {
              const canManage = isEditorOrOwner || comment.authorId === user?.id;
              return (
                <li
                  key={comment.id}
                  className={
                    comment.resolvedAt
                      ? 'rounded-2xl border border-border/60 bg-muted/20 p-3.5 opacity-75'
                      : 'rounded-2xl border border-border/80 bg-muted/35 p-3.5'
                  }
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 text-[12px]">
                      <span className="font-semibold text-foreground">{comment.author.fullName}</span>
                      <span className="ml-2 text-muted-foreground">{relativeTime(comment.createdAt)}</span>
                      {comment.resolvedAt ? (
                        <span className="ml-2 font-medium text-emerald-600 dark:text-emerald-400">· Resolved</span>
                      ) : null}
                    </div>
                    {canManage ? (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="pill-sm"
                          onClick={() => resolveMutation.mutate(comment.id)}
                        >
                          <CheckCircle2 /> {comment.resolvedAt ? 'Reopen' : 'Resolve'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete comment"
                          onClick={() => deleteMutation.mutate(comment.id)}
                        >
                          <Trash2 className="text-destructive" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground/90">
                    {comment.body}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
