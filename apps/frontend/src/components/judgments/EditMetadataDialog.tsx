import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { notify } from '@/lib/notify';
import { api } from '@/lib/api';
import type { DocumentDetail, Tag } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Field, Input, Label } from '@/components/ui/input';
import { Checkbox, Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/overlays';

export function EditMetadataDialog({
  open,
  onOpenChange,
  doc,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  doc: DocumentDetail;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(doc.title);
  const [court, setCourt] = useState(doc.metadata?.court ?? '');
  const [caseNumber, setCaseNumber] = useState(doc.metadata?.caseNumber ?? '');
  const [decisionDate, setDecisionDate] = useState(
    doc.metadata?.decisionDate ? doc.metadata.decisionDate.slice(0, 10) : '',
  );
  const [judges, setJudges] = useState((doc.metadata?.judges ?? []).join(', '));
  const [sections, setSections] = useState((doc.metadata?.sections ?? []).join(', '));
  const [acts, setActs] = useState((doc.metadata?.acts ?? []).join(', '));
  const [keywords, setKeywords] = useState((doc.metadata?.keywords ?? []).join(', '));
  const [tagIds, setTagIds] = useState<string[]>(doc.tags.map((tag) => tag.id));
  const [newTag, setNewTag] = useState('');

  const { data: tags } = useQuery({
    queryKey: ['tags'],
    queryFn: () => api<{ items: Tag[] }>('/tags'),
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    setTitle(doc.title);
    setCourt(doc.metadata?.court ?? '');
    setCaseNumber(doc.metadata?.caseNumber ?? '');
    setDecisionDate(doc.metadata?.decisionDate ? doc.metadata.decisionDate.slice(0, 10) : '');
    setJudges((doc.metadata?.judges ?? []).join(', '));
    setSections((doc.metadata?.sections ?? []).join(', '));
    setActs((doc.metadata?.acts ?? []).join(', '));
    setKeywords((doc.metadata?.keywords ?? []).join(', '));
    setTagIds(doc.tags.map((tag) => tag.id));
  }, [open, doc]);

  const split = (value: string) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

  const save = useMutation({
    mutationFn: async () => {
      let finalTagIds = [...tagIds];
      if (newTag.trim()) {
        const created = await api<{ id: string }>('/tags', { method: 'POST', json: { name: newTag.trim() } });
        finalTagIds = [...new Set([...finalTagIds, created.id])];
      }
      return api(`/documents/${doc.id}`, {
        method: 'PATCH',
        json: {
          title: title.trim(),
          court: court.trim() || null,
          caseNumber: caseNumber.trim() || null,
          decisionDate: decisionDate ? new Date(`${decisionDate}T00:00:00.000Z`).toISOString() : null,
          judges: split(judges),
          sections: split(sections),
          acts: split(acts),
          keywords: split(keywords),
          tagIds: finalTagIds,
        },
      });
    },
    onSuccess: () => {
      notify.success('Metadata updated');
      void queryClient.invalidateQueries({ queryKey: ['document', doc.id] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      void queryClient.invalidateQueries({ queryKey: ['tags'] });
      onOpenChange(false);
    },
    onError: (err: Error) => notify.error(err),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader
          title="Edit judgment metadata"
          description="Correct extracted values. These fields drive filtering and citations."
        />
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          <Field label="Court">
            <Input
              value={court}
              onChange={(event) => setCourt(event.target.value)}
              placeholder="Supreme Court of India"
            />
          </Field>
          <Field label="Case number">
            <Input value={caseNumber} onChange={(event) => setCaseNumber(event.target.value)} />
          </Field>
          <Field label="Decision date">
            <Input type="date" value={decisionDate} onChange={(event) => setDecisionDate(event.target.value)} />
          </Field>
          <Field label="Judges (comma separated)">
            <Input value={judges} onChange={(event) => setJudges(event.target.value)} />
          </Field>
          <Field label="Acts (comma separated)" className="sm:col-span-2">
            <Input value={acts} onChange={(event) => setActs(event.target.value)} />
          </Field>
          <Field label="Sections / provisions (comma separated)" className="sm:col-span-2">
            <Input value={sections} onChange={(event) => setSections(event.target.value)} />
          </Field>
          <Field label="Keywords (comma separated)" className="sm:col-span-2">
            <Input value={keywords} onChange={(event) => setKeywords(event.target.value)} />
          </Field>
        </div>

        <div className="mt-4 space-y-2.5">
          <Label>Tags</Label>
          <div className="flex flex-wrap gap-3">
            {(tags?.items ?? []).map((tag) => (
              <Checkbox
                key={tag.id}
                label={`${tag.name} (${tag.documentCount})`}
                checked={tagIds.includes(tag.id)}
                onCheckedChange={(checked) =>
                  setTagIds((current) => (checked ? [...current, tag.id] : current.filter((id) => id !== tag.id)))
                }
              />
            ))}
            {!tags?.items.length ? (
              <p className="text-[12px] text-muted-foreground">No tags yet. Create one below.</p>
            ) : null}
          </div>
          <Input
            value={newTag}
            onChange={(event) => setNewTag(event.target.value)}
            placeholder="Create a new tag"
            className="max-w-xs"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            <Save /> Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
