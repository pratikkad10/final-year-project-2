import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Globe, KeyRound, Mail, RefreshCw, ShieldAlert, Trash2, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { notify } from '@/lib/notify';
import { relativeTime } from '@/lib/utils';
import type { ProjectPublicAccess, ProjectShareRole, ProjectSharingSettings } from '@/types/api';
import { Alert, Button, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/overlays';

interface InviteSendResult {
  results: Array<{
    email: string;
    role: ProjectShareRole;
    status: 'invited' | 'member_updated';
    delivered: boolean;
    inviteUrl?: string;
  }>;
}

export function ShareProjectDialog({
  projectId,
  projectName,
  open,
  onOpenChange,
}: {
  projectId: string;
  projectName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [emailsInput, setEmailsInput] = useState('');
  const [inviteRole, setInviteRole] = useState<ProjectShareRole>('VIEWER');
  const [recentLinks, setRecentLinks] = useState<Array<{ email: string; inviteUrl: string; delivered: boolean }>>([]);
  const [pinDraft, setPinDraft] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['projects', projectId, 'sharing'],
    queryFn: () => api<ProjectSharingSettings>(`/research/projects/${projectId}/sharing`),
    enabled: open && Boolean(projectId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'sharing'] });
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  const inviteMutation = useMutation({
    mutationFn: () => {
      const emails = emailsInput
        .split(/[\s,;]+/)
        .map((e) => e.trim())
        .filter(Boolean);
      return api<InviteSendResult>(`/research/projects/${projectId}/invites`, {
        method: 'POST',
        json: { emails, role: inviteRole },
      });
    },
    onSuccess: (res) => {
      setEmailsInput('');
      const urls = res.results
        .filter((r) => r.inviteUrl)
        .map((r) => ({ email: r.email, inviteUrl: r.inviteUrl ?? '', delivered: r.delivered }));
      setRecentLinks(urls);
      notify.success(`Sent ${res.results.length} collaboration invite${res.results.length === 1 ? '' : 's'}`);
      invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const updateMemberMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: ProjectShareRole }) =>
      api(`/research/projects/${projectId}/members/${memberId}`, { method: 'PATCH', json: { role } }),
    onSuccess: () => {
      notify.success('Collaborator role updated');
      invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberId: string) =>
      api(`/research/projects/${projectId}/members/${memberId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Collaborator removed');
      invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (inviteId: string) =>
      api(`/research/projects/${projectId}/invites/${inviteId}`, { method: 'DELETE' }),
    onSuccess: () => {
      notify.success('Invitation revoked');
      invalidate();
    },
    onError: (err: Error) => notify.error(err),
  });

  const updatePublicMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api<ProjectSharingSettings>(`/research/projects/${projectId}/sharing/public`, {
        method: 'PATCH',
        json: payload,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['projects', projectId, 'sharing'], updated);
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      setPinDraft('');
    },
    onError: (err: Error) => notify.error(err),
  });

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrl(true);
      notify.success('Link copied');
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      notify.error('Could not copy automatically');
    }
  };

  const applyExpiryDays = (days: number | null) => {
    if (days === null) {
      updatePublicMutation.mutate({ expiresAt: null });
      return;
    }
    const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    updatePublicMutation.mutate({ expiresAt: target });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader
          title={`Share "${projectName}"`}
          description="Invite co-counsel or partners by email, or publish a verified Case Room link."
        />

        {isLoading || !data ? (
          <Skeleton className="h-64 w-full rounded-xl" />
        ) : (
          <Tabs defaultValue="email" className="space-y-4">
            <TabsList>
              <TabsTrigger value="email">
                <Users className="size-3.5" /> People ({data.members.length})
              </TabsTrigger>
              <TabsTrigger value="public">
                <Globe className="size-3.5" /> Public Link
              </TabsTrigger>
            </TabsList>

            <TabsContent value="email" className="space-y-4">
              <div className="grid gap-2.5 sm:grid-cols-[1fr_140px_auto]">
                <Input
                  value={emailsInput}
                  onChange={(e) => setEmailsInput(e.target.value)}
                  placeholder="Enter email(s), separated by commas..."
                  aria-label="Collaborator email addresses"
                />
                <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as ProjectShareRole)}>
                  <SelectTrigger aria-label="Collaborator role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="VIEWER">Viewer</SelectItem>
                    <SelectItem value="REVIEWER">Reviewer</SelectItem>
                    <SelectItem value="EDITOR">Editor</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  size="pill"
                  onClick={() => inviteMutation.mutate()}
                  loading={inviteMutation.isPending}
                  disabled={!emailsInput.trim()}
                >
                  <Mail /> Invite
                </Button>
              </div>

              {recentLinks.length > 0 ? (
                <div className="space-y-2 rounded-2xl border border-border/80 bg-muted/40 p-3.5">
                  <p className="text-[11.5px] font-medium text-foreground">
                    Invite links {recentLinks.some((r) => !r.delivered) ? '(copy and send directly)' : '(emailed & copyable)'}
                  </p>
                  {recentLinks.map((item) => (
                    <div key={item.email} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="truncate text-muted-foreground">{item.email}</span>
                      <Button variant="outline" size="pill-sm" onClick={() => void copyText(item.inviteUrl)}>
                        <Copy className="size-3" /> Copy invite
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="space-y-2">
                <p className="text-[12px] font-semibold text-foreground">Collaborators</p>
                {data.members.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-3 text-[12px] text-muted-foreground">
                    Only you have direct account access right now.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-2xl border border-border/80">
                    {data.members.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-foreground">{m.fullName}</p>
                          <p className="truncate text-[11px] text-muted-foreground">{m.email}</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Select
                            value={m.role}
                            onValueChange={(v) =>
                              updateMemberMutation.mutate({ memberId: m.id, role: v as ProjectShareRole })
                            }
                          >
                            <SelectTrigger className="h-8 w-[112px] text-[12px]" aria-label={`Role for ${m.email}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="VIEWER">Viewer</SelectItem>
                              <SelectItem value="REVIEWER">Reviewer</SelectItem>
                              <SelectItem value="EDITOR">Editor</SelectItem>
                            </SelectContent>
                          </Select>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${m.email}`}
                            onClick={() => removeMemberMutation.mutate(m.id)}
                          >
                            <Trash2 className="text-destructive" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {data.invites.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-[12px] font-semibold text-foreground">Pending invitations</p>
                  <ul className="divide-y divide-border rounded-2xl border border-border/80">
                    {data.invites.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-2 px-3.5 py-2 text-[12px]">
                        <div className="min-w-0">
                          <span className="truncate font-medium text-foreground">{inv.email}</span>
                          <span className="ml-2 text-muted-foreground">({inv.role.toLowerCase()})</span>
                        </div>
                        <Button
                          variant="ghost"
                          size="pill-sm"
                          className="text-destructive"
                          onClick={() => revokeInviteMutation.mutate(inv.id)}
                        >
                          Revoke
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="public" className="space-y-4">
              <Alert variant="warning" title="Legal privilege & public sharing">
                Anyone with an active link can inspect enabled sections. Private judgments outside this project remain strictly hidden.
              </Alert>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 bg-muted/35 p-3.5">
                <div>
                  <p className="text-[13px] font-semibold text-foreground">Public Case Room link</p>
                  <p className="text-[11.5px] text-muted-foreground">
                    {data.publicAccess === 'DISABLED'
                      ? 'Disabled — private to you and email collaborators.'
                      : data.publicViewCount > 0
                        ? `Active · Opened ${data.publicViewCount} times${data.publicLastViewedAt ? ` (${relativeTime(data.publicLastViewedAt)})` : ''}`
                        : 'Active · Verifiable read-only dossier ready to share.'}
                  </p>
                </div>
                <Select
                  value={data.publicAccess}
                  onValueChange={(value) => {
                    const mode = value as ProjectPublicAccess;
                    if (mode === 'LINK_WITH_PIN' && !data.hasPin && pinDraft.trim().length < 4) {
                      notify.warning('Enter a passcode below (min 4 characters) to enable PIN protection');
                      return;
                    }
                    updatePublicMutation.mutate({
                      publicAccess: mode,
                      ...(mode === 'LINK_WITH_PIN' && pinDraft.trim().length >= 4 ? { pin: pinDraft.trim() } : {}),
                    });
                  }}
                >
                  <SelectTrigger className="w-[180px]" aria-label="Public access mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DISABLED">Off (Private)</SelectItem>
                    <SelectItem value="LINK">Anyone with link</SelectItem>
                    <SelectItem value="LINK_WITH_PIN">Link + Passcode</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {data.publicAccess !== 'DISABLED' && data.shareUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input value={data.shareUrl} readOnly aria-label="Public share link" className="flex-1 text-[12px]" />
                  <Button variant="outline" size="pill-sm" onClick={() => void copyText(data.shareUrl ?? '')}>
                    {copiedUrl ? <Check className="text-emerald-600" /> : <Copy />} Copy link
                  </Button>
                  <Button
                    variant="ghost"
                    size="pill-sm"
                    onClick={() => updatePublicMutation.mutate({ regenerateLink: true })}
                    loading={updatePublicMutation.isPending}
                  >
                    <RefreshCw /> Rotate link
                  </Button>
                </div>
              ) : null}

              <div className="grid gap-3 rounded-2xl border border-border/80 p-3.5 sm:grid-cols-2">
                <Field label={data.hasPin ? 'Change passcode (4–20 chars)' : 'Optional passcode (4–20 chars)'}>
                  <div className="flex gap-1.5">
                    <Input
                      type="password"
                      value={pinDraft}
                      onChange={(e) => setPinDraft(e.target.value)}
                      placeholder={data.hasPin ? 'Passcode set (enter to change)' : 'e.g. 4829'}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pinDraft.trim().length < 4}
                      onClick={() =>
                        updatePublicMutation.mutate({
                          publicAccess: 'LINK_WITH_PIN',
                          pin: pinDraft.trim(),
                        })
                      }
                    >
                      <KeyRound /> Set PIN
                    </Button>
                  </div>
                </Field>

                <Field label="Expiration window">
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="outline" size="pill-sm" onClick={() => applyExpiryDays(null)}>
                      Never
                    </Button>
                    <Button variant="outline" size="pill-sm" onClick={() => applyExpiryDays(7)}>
                      7d
                    </Button>
                    <Button variant="outline" size="pill-sm" onClick={() => applyExpiryDays(30)}>
                      30d
                    </Button>
                    <Button variant="outline" size="pill-sm" onClick={() => applyExpiryDays(90)}>
                      90d
                    </Button>
                  </div>
                  {data.publicExpiresAt ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Expires {new Date(data.publicExpiresAt).toLocaleDateString()}
                    </p>
                  ) : null}
                </Field>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {(
                  [
                    ['publicShowCitations', 'Verified citations & excerpts'],
                    ['publicShowNotes', 'Research notes'],
                    ['publicShowJudgments', 'Attached judgments list'],
                    ['publicShowTimeline', 'Timeline & precedents'],
                    ['publicShowComparisons', 'Pinned comparisons'],
                    ['publicAllowExport', 'Allow PDF / DOCX / CSV export'],
                    ['publicAllowSourceDownload', 'Allow raw source PDF downloads'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field} className="flex items-center justify-between rounded-xl border border-border/75 px-3 py-2 text-[12px]">
                    <span className="flex items-center gap-1.5 text-foreground">
                      {field === 'publicAllowSourceDownload' ? <ShieldAlert className="size-3.5 text-amber-500" /> : null}
                      {label}
                    </span>
                    <Switch
                      checked={Boolean(data[field])}
                      disabled={updatePublicMutation.isPending}
                      onCheckedChange={(checked) => updatePublicMutation.mutate({ [field]: checked })}
                    />
                  </div>
                ))}
              </div>
            </TabsContent>
          </Tabs>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
