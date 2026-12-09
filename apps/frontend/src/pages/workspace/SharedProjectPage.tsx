import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Calendar,
  Compass,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  KeyRound,
  Moon,
  Scale,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { api, apiUrl } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { notify, quantity } from '@/lib/notify';
import { downloadBlob, formatDate, relativeTime } from '@/lib/utils';
import { useTheme } from '@/contexts/theme';
import type { PublicProjectDossierResponse } from '@/types/api';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/overlays';
import { Drawer, DrawerBody, DrawerContent, DrawerHeader } from '@/components/ui/drawer';

type PublicCitation = NonNullable<PublicProjectDossierResponse['project']['citations']>[number];

export function SharedProjectPage() {
  const { slug = '' } = useParams();
  const queryClient = useQueryClient();
  const { theme, toggle } = useTheme();
  const [pin, setPin] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<PublicCitation | null>(null);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['public', 'project', slug],
    queryFn: () => api<PublicProjectDossierResponse>(`/public/projects/${encodeURIComponent(slug)}`, { auth: false }),
    enabled: Boolean(slug),
    retry: false,
  });

  const unlockMutation = useMutation({
    mutationFn: () =>
      api(`/public/projects/${encodeURIComponent(slug)}/unlock`, {
        method: 'POST',
        json: { pin: pin.trim() },
        auth: false,
      }),
    onSuccess: () => {
      setPin('');
      void queryClient.invalidateQueries({ queryKey: ['public', 'project', slug] });
    },
    onError: (err: Error) => notify.error(err, 'Incorrect passcode'),
  });

  const downloadExport = async (format: 'pdf' | 'docx' | 'csv') => {
    if (!data?.project.name) return;
    setExporting(format);
    try {
      const response = await fetch(apiUrl(`/public/projects/${encodeURIComponent(slug)}/export?format=${format}`), {
        credentials: 'include',
      });
      if (!response.ok) throw new Error('Export unavailable for this shared dossier');
      const blob = await response.blob();
      const safe = data.project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dossier';
      downloadBlob(blob, format === 'csv' ? `${safe}-citations.csv` : `${safe}.${format}`);
    } catch (err) {
      notify.error(err);
    } finally {
      setExporting(null);
    }
  };

  const downloadSourcePdf = async (documentId: string, title: string) => {
    try {
      const response = await fetch(
        apiUrl(`/public/projects/${encodeURIComponent(slug)}/documents/${documentId}/download`),
        { credentials: 'include' },
      );
      if (!response.ok) throw new Error('Source download unavailable');
      const blob = await response.blob();
      const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'judgment';
      downloadBlob(blob, `${safe}.pdf`);
    } catch (err) {
      notify.error(err);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b border-border/80 bg-card/90 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-full bg-[var(--color-brand-lime)] text-[var(--color-brand-lime-foreground)]">
              <Compass className="size-4" strokeWidth={2.2} />
            </div>
            <div>
              <p className="text-[14.5px] font-semibold tracking-tight text-foreground">Case Compass</p>
              <p className="text-[11px] text-muted-foreground">Verified Case Room</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {data && !data.locked && data.project.permissions?.allowExport ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="pill-sm" loading={Boolean(exporting)}>
                    <Download /> Export brief
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={() => void downloadExport('pdf')}>
                    <FileDown /> PDF report
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void downloadExport('docx')}>
                    <FileDown /> Word document
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void downloadExport('csv')}>
                    <FileDown /> Citations CSV
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Button variant="ghost" size="icon-pill" onClick={toggle} aria-label="Toggle theme">
              {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-7">
        {isLoading ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : isError || !data ? (
          <Card className="mx-auto max-w-lg p-6">
            <Alert variant="warning" title="Shared project unavailable">
              {errorText(error, 'This shared project link is disabled, invalid, or has expired.')}
            </Alert>
          </Card>
        ) : data.locked ? (
          <Card className="mx-auto max-w-md p-6">
            <div className="space-y-4 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-foreground">
                <KeyRound className="size-5" />
              </div>
              <div>
                <h1 className="text-[18px] font-semibold text-foreground">{data.project.name}</h1>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  Shared by {data.project.ownerName}. Enter the passcode to open this verified case dossier.
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  unlockMutation.mutate();
                }}
                className="space-y-3"
              >
                <Input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Enter access passcode..."
                  aria-label="Share passcode"
                />
                <Button type="submit" size="pill" className="w-full" loading={unlockMutation.isPending} disabled={pin.trim().length < 4}>
                  Unlock Case Room
                </Button>
              </form>
            </div>
          </Card>
        ) : (
          <>
            <Card className="p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <ShieldCheck className="size-3.5 text-emerald-600" /> Shared by {data.project.ownerName}
                    </span>
                    {data.project.updatedAt ? <span>· Updated {relativeTime(data.project.updatedAt)}</span> : null}
                  </div>
                  <h1 className="text-[22px] font-semibold tracking-tight text-foreground">{data.project.name}</h1>
                  {data.project.question ? (
                    <p className="text-[13.5px] leading-relaxed text-foreground/90">{data.project.question}</p>
                  ) : null}
                  {data.project.description ? (
                    <p className="text-[12.5px] leading-relaxed text-muted-foreground">{data.project.description}</p>
                  ) : null}
                </div>
              </div>
            </Card>

            <Tabs defaultValue={data.project.permissions?.showCitations ? 'citations' : 'judgments'} className="space-y-4">
              <TabsList className="flex-wrap">
                {data.project.permissions?.showCitations ? (
                  <TabsTrigger value="citations">
                    Verified Citations ({data.project.citations?.length ?? 0})
                  </TabsTrigger>
                ) : null}
                {data.project.permissions?.showNotes ? (
                  <TabsTrigger value="notes">Research Notes ({data.project.notes?.length ?? 0})</TabsTrigger>
                ) : null}
                {data.project.permissions?.showJudgments ? (
                  <TabsTrigger value="judgments">Judgments ({data.project.documents?.length ?? 0})</TabsTrigger>
                ) : null}
                {data.project.permissions?.showTimeline ? (
                  <TabsTrigger value="timeline">
                    Timeline & Precedents ({(data.project.timelineEvents?.length ?? 0) + (data.project.precedents?.length ?? 0)})
                  </TabsTrigger>
                ) : null}
              </TabsList>

              {data.project.permissions?.showCitations ? (
                <TabsContent value="citations" className="space-y-3">
                  {(data.project.citations?.length ?? 0) === 0 ? (
                    <EmptyState title="No citations published" description="No passages were added to this shared dossier." />
                  ) : (
                    <div className="grid gap-3 md:grid-cols-2">
                      {data.project.citations?.map((c, idx) => (
                        <Card key={c.id} className="flex flex-col justify-between p-4.5">
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-[13px] font-semibold text-foreground">
                                [{idx + 1}] {c.documentTitle}
                              </p>
                              <Button
                                size="pill-sm"
                                variant="outline"
                                onClick={() => setActiveCitation(c)}
                              >
                                <ExternalLink className="size-3" /> Verify source
                              </Button>
                            </div>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {c.court ?? 'Court unrecorded'} · Page {c.pageNumber ?? 'n/a'}
                              {c.paragraphNumber ? ` · Para ${c.paragraphNumber}` : ''}
                            </p>
                            <p className="mt-2.5 line-clamp-4 border-l-2 border-[var(--color-brand-sky)]/50 pl-3 text-[12px] leading-relaxed text-muted-foreground">
                              {c.excerpt}
                            </p>
                            {c.note ? (
                              <p className="mt-2 rounded-xl bg-muted/45 px-3 py-1.5 text-[11.5px] italic text-muted-foreground">
                                Note: {c.note}
                              </p>
                            ) : null}
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
                </TabsContent>
              ) : null}

              {data.project.permissions?.showNotes ? (
                <TabsContent value="notes" className="grid gap-3.5 md:grid-cols-2">
                  {(data.project.notes?.length ?? 0) === 0 ? (
                    <div className="md:col-span-2">
                      <EmptyState title="No notes published" description="No research notes are shared here." />
                    </div>
                  ) : (
                    data.project.notes?.map((n) => (
                      <Card key={n.id} className="p-5">
                        <h2 className="text-[14px] font-semibold text-foreground">{n.title}</h2>
                        <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-muted-foreground">
                          {n.content}
                        </p>
                        <p className="mt-3 text-[11px] text-muted-foreground">Updated {relativeTime(n.updatedAt)}</p>
                      </Card>
                    ))
                  )}
                </TabsContent>
              ) : null}

              {data.project.permissions?.showJudgments ? (
                <TabsContent value="judgments" className="grid gap-3 md:grid-cols-2">
                  {(data.project.documents?.length ?? 0) === 0 ? (
                    <div className="md:col-span-2">
                      <EmptyState title="No judgments listed" description="No judgments are included in this shared link." />
                    </div>
                  ) : (
                    data.project.documents?.map((doc) => (
                      <Card key={doc.id} className="flex items-start justify-between gap-3 p-4.5">
                        <div className="min-w-0 space-y-1">
                          <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-foreground">
                            <FileText className="size-4 shrink-0 text-[var(--color-brand-sky)]" />
                            <span className="truncate">{doc.title}</span>
                          </p>
                          <p className="text-[11.5px] text-muted-foreground">
                            {doc.court ?? 'Court unrecorded'}
                            {doc.decisionDate ? ` · Decided ${formatDate(doc.decisionDate)}` : ''}
                            {` · ${quantity(doc.pageCount, 'page')}`}
                          </p>
                        </div>
                        {data.project.permissions?.allowSourceDownload ? (
                          <Button
                            size="pill-sm"
                            variant="outline"
                            onClick={() => void downloadSourcePdf(doc.id, doc.title)}
                          >
                            <Download className="size-3.5" /> PDF
                          </Button>
                        ) : null}
                      </Card>
                    ))
                  )}
                </TabsContent>
              ) : null}

              {data.project.permissions?.showTimeline ? (
                <TabsContent value="timeline" className="grid gap-4 lg:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <Calendar className="size-4 text-[var(--color-brand-sky)]" /> Matter Timeline
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {(data.project.timelineEvents?.length ?? 0) === 0 ? (
                        <p className="text-[12px] text-muted-foreground">No timeline events extracted yet.</p>
                      ) : (
                        data.project.timelineEvents?.map((ev) => (
                          <div key={ev.id} className="rounded-xl border border-border/75 bg-muted/30 p-3 text-[12px]">
                            <p className="font-semibold text-foreground">
                              {ev.dateText || (ev.eventDate ? formatDate(ev.eventDate) : 'Undated')} ·{' '}
                              <span className="font-normal text-muted-foreground">
                                {ev.documentTitle} {ev.pageNumber ? `(p. ${ev.pageNumber})` : ''}
                              </span>
                            </p>
                            <p className="mt-1 text-muted-foreground">{ev.description}</p>
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <Scale className="size-4 text-[var(--color-brand-sky)]" /> Precedent References
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2.5">
                      {(data.project.precedents?.length ?? 0) === 0 ? (
                        <p className="text-[12px] text-muted-foreground">No precedent relationships extracted yet.</p>
                      ) : (
                        data.project.precedents?.map((rel) => (
                          <div key={rel.id} className="rounded-xl border border-border/75 bg-muted/30 p-3 text-[12px]">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-medium text-foreground">
                                {rel.sourceDocumentTitle} → {rel.linkedDocumentTitle ?? rel.citedCaseName}
                              </p>
                              <Badge variant={rel.relationshipType === 'OVERRULES' || rel.relationshipType === 'DISTINGUISHES' ? 'danger' : 'outline'}>
                                {rel.relationshipType}
                              </Badge>
                            </div>
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
              ) : null}
            </Tabs>
          </>
        )}
      </main>

      <Drawer open={Boolean(activeCitation)} onOpenChange={(open) => !open && setActiveCitation(null)}>
        <DrawerContent side="right" className="max-w-lg">
          <DrawerHeader
            title="Verified Passage Proof"
            description="Verbatim judgment passage retrieved directly from indexed source records."
          />
          {activeCitation ? (
            <DrawerBody className="space-y-4">
              <div className="rounded-2xl border border-border/80 bg-muted/35 p-4 text-[12.5px]">
                <p className="flex items-center gap-1.5 font-semibold text-foreground">
                  <BookOpen className="size-4 text-[var(--color-brand-sky)]" /> {activeCitation.documentTitle}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {activeCitation.court ?? 'Court unrecorded'}
                  {activeCitation.caseNumber ? ` · ${activeCitation.caseNumber}` : ''}
                </p>
                <p className="mt-1 font-medium text-foreground">
                  Page {activeCitation.pageNumber ?? 'n/a'}
                  {activeCitation.paragraphNumber ? ` · Paragraph ${activeCitation.paragraphNumber}` : ''}
                </p>
              </div>
              <div className="rounded-2xl border-l-4 border-[var(--color-brand-sky)] bg-card p-4 text-[13px] leading-relaxed text-foreground">
                “{activeCitation.excerpt}”
              </div>
              {activeCitation.note ? (
                <div className="rounded-xl bg-muted/45 p-3 text-[12px] text-muted-foreground">
                  <strong className="text-foreground">Counsel Note:</strong> {activeCitation.note}
                </div>
              ) : null}
            </DrawerBody>
          ) : null}
        </DrawerContent>
      </Drawer>
    </div>
  );
}
