import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Compass, FolderKanban } from 'lucide-react';
import { api } from '@/lib/api';
import { notify } from '@/lib/notify';
import { useAuth } from '@/contexts/auth';
import { Alert, Button, Card, Skeleton } from '@/components/ui/card';

interface InvitePreview {
  valid: boolean;
  status: 'pending' | 'accepted' | 'revoked' | 'expired' | 'invalid';
  projectId?: string;
  projectName?: string;
  projectQuestion?: string | null;
  inviterName?: string;
  role?: string;
  maskedEmail?: string;
  expiresAt?: string;
}

export function AcceptProjectInvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const { data, isLoading } = useQuery({
    queryKey: ['public', 'invite', token],
    queryFn: () => api<InvitePreview>(`/public/projects/invites/${encodeURIComponent(token)}`, { auth: false }),
    enabled: Boolean(token),
    retry: false,
  });

  const acceptMutation = useMutation({
    mutationFn: () =>
      api<{ projectId: string; projectName: string; role: string }>('/research/invites/accept', {
        method: 'POST',
        json: { token },
      }),
    onSuccess: (res) => {
      notify.success(`Joined "${res.projectName}"`);
      navigate(`/workspace/projects/${res.projectId}`, { replace: true });
    },
    onError: (err: Error) => notify.error(err),
  });

  const redirectParam = encodeURIComponent(`/share/invite/${token}`);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-md space-y-5 p-7">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)]">
            <Compass className="size-4" strokeWidth={2.2} />
          </div>
          <div>
            <p className="text-[14.5px] font-semibold tracking-tight text-foreground">Case Compass</p>
            <p className="text-[11px] text-muted-foreground">Project Collaboration Invite</p>
          </div>
        </div>

        {isLoading ? (
          <Skeleton className="h-36 w-full rounded-xl" />
        ) : !data || data.status === 'invalid' ? (
          <Alert variant="danger" title="Invitation not found">
            This project invitation link is invalid or no longer available.
          </Alert>
        ) : data.status === 'revoked' || data.status === 'expired' ? (
          <Alert variant="warning" title={data.status === 'revoked' ? 'Invitation revoked' : 'Invitation expired'}>
            Ask the owner of {data.projectName ? `"${data.projectName}"` : 'this project'} to send a fresh invitation.
          </Alert>
        ) : data.status === 'accepted' ? (
          <div className="space-y-4">
            <Alert variant="success" title="Already accepted">
              This invitation to “{data.projectName}” has already been claimed.
            </Alert>
            <Button size="pill" className="w-full" asChild>
              <Link to={data.projectId ? `/workspace/projects/${data.projectId}` : '/workspace/projects'}>
                Open project <ArrowRight />
              </Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-border/80 bg-muted/35 p-4 space-y-1.5">
              <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <FolderKanban className="size-3.5" /> {data.inviterName} invited you as{' '}
                <strong className="text-foreground">{data.role?.toLowerCase()}</strong>
              </p>
              <h1 className="text-[18px] font-semibold text-foreground">{data.projectName}</h1>
              {data.projectQuestion ? (
                <p className="text-[12.5px] leading-relaxed text-muted-foreground">{data.projectQuestion}</p>
              ) : null}
              {data.maskedEmail ? (
                <p className="pt-1 text-[11px] text-muted-foreground">Sent to {data.maskedEmail}</p>
              ) : null}
            </div>

            {user ? (
              <Button
                size="pill-lg"
                className="w-full"
                onClick={() => acceptMutation.mutate()}
                loading={acceptMutation.isPending}
              >
                <CheckCircle2 /> Accept & open project
              </Button>
            ) : (
              <div className="space-y-2.5">
                <Button size="pill-lg" className="w-full" asChild>
                  <Link to={`/auth/login?redirect=${redirectParam}`}>
                    Sign in to accept <ArrowRight />
                  </Link>
                </Button>
                <Button size="pill" variant="outline" className="w-full" asChild>
                  <Link to={`/auth/register?redirect=${redirectParam}`}>Create account to accept</Link>
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
