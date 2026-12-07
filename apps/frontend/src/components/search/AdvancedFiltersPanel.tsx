import { RotateCcw, Tags, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import {
  Checkbox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/overlays';

interface FacetsData {
  courts: Array<{ value: string; count: number }>;
  judges: Array<{ value: string; count: number }>;
  tags: Array<{ id: string; value: string; count: number }>;
}

interface AdvancedFiltersPanelProps {
  mode: 'hybrid' | 'semantic' | 'keyword';
  onModeChange: (mode: 'hybrid' | 'semantic' | 'keyword') => void;
  court: string;
  onCourtChange: (value: string) => void;
  judge: string;
  onJudgeChange: (value: string) => void;
  provision: string;
  onProvisionChange: (value: string) => void;
  decisionFrom: string;
  onDecisionFromChange: (value: string) => void;
  decisionTo: string;
  onDecisionToChange: (value: string) => void;
  tagNames: string[];
  onTagNamesChange: (tags: string[]) => void;
  facets?: FacetsData;
  onReset: () => void;
}

/** Structured Advanced Search filters grouped cleanly into logical legal facets. */
export function AdvancedFiltersPanel({
  mode,
  onModeChange,
  court,
  onCourtChange,
  judge,
  onJudgeChange,
  provision,
  onProvisionChange,
  decisionFrom,
  onDecisionFromChange,
  decisionTo,
  onDecisionToChange,
  tagNames,
  onTagNamesChange,
  facets,
  onReset,
}: AdvancedFiltersPanelProps) {
  const activeCount = [
    court,
    judge,
    provision,
    decisionFrom && `From ${decisionFrom}`,
    decisionTo && `To ${decisionTo}`,
    ...tagNames,
  ].filter(Boolean).length;

  return (
    <div className="space-y-4 border-t border-border/80 pt-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="space-y-2.5 rounded-2xl border border-border/70 bg-muted/35 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
            Jurisdiction & Bench
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="search-court" className="block text-[11.5px] font-medium text-foreground/85">
                Court
              </label>
              <Select value={court || 'all'} onValueChange={(value) => onCourtChange(value === 'all' ? '' : value)}>
                <SelectTrigger id="search-court">
                  <SelectValue placeholder="Any court" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any court</SelectItem>
                  {(facets?.courts ?? []).map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label htmlFor="search-judge" className="block text-[11.5px] font-medium text-foreground/85">
                Judge
              </label>
              <Select value={judge || 'all'} onValueChange={(value) => onJudgeChange(value === 'all' ? '' : value)}>
                <SelectTrigger id="search-judge">
                  <SelectValue placeholder="Any judge" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any judge</SelectItem>
                  {(facets?.judges ?? []).map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 rounded-2xl border border-border/70 bg-muted/35 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
            Statute & Match Type
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="search-provision" className="block text-[11.5px] font-medium text-foreground/85">
                Section / Act
              </label>
              <Input
                id="search-provision"
                value={provision}
                onChange={(event) => onProvisionChange(event.target.value)}
                placeholder="e.g. Section 138 NI Act"
                aria-label="Provision filter"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="search-mode" className="block text-[11.5px] font-medium text-foreground/85">
                Match type
              </label>
              <Select value={mode} onValueChange={(value) => onModeChange(value as typeof mode)}>
                <SelectTrigger id="search-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hybrid">Best match</SelectItem>
                  <SelectItem value="semantic">By legal meaning</SelectItem>
                  <SelectItem value="keyword">Exact wording</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 rounded-2xl border border-border/70 bg-muted/35 p-4 md:col-span-2 xl:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
            Decision Date Range
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="search-from" className="block text-[11.5px] font-medium text-foreground/85">
                Decision from
              </label>
              <Input
                id="search-from"
                type="date"
                value={decisionFrom}
                onChange={(event) => onDecisionFromChange(event.target.value)}
                aria-label="Decision from"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="search-to" className="block text-[11.5px] font-medium text-foreground/85">
                Decision to
              </label>
              <Input
                id="search-to"
                type="date"
                value={decisionTo}
                onChange={(event) => onDecisionToChange(event.target.value)}
                aria-label="Decision to"
              />
            </div>
          </div>
        </div>
      </div>

      {(facets?.tags.length ?? 0) > 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border/70 bg-muted/30 px-4 py-2.5">
          <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
            <Tags className="size-3.5" /> Tags:
          </span>
          {(facets?.tags ?? []).map((tag) => (
            <Checkbox
              key={tag.id}
              label={`${tag.value} (${tag.count})`}
              checked={tagNames.includes(tag.value)}
              onCheckedChange={(checked) =>
                onTagNamesChange(checked ? [...tagNames, tag.value] : tagNames.filter((name) => name !== tag.value))
              }
            />
          ))}
        </div>
      ) : null}

      {activeCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>{activeCount} active filter(s):</span>
            {court ? (
              <button
                type="button"
                onClick={() => onCourtChange('')}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
              >
                {court} <X className="size-3" />
              </button>
            ) : null}
            {judge ? (
              <button
                type="button"
                onClick={() => onJudgeChange('')}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
              >
                {judge} <X className="size-3" />
              </button>
            ) : null}
            {provision ? (
              <button
                type="button"
                onClick={() => onProvisionChange('')}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-foreground hover:bg-muted"
              >
                {provision} <X className="size-3" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 font-medium text-[var(--color-link)] hover:underline"
          >
            <RotateCcw className="size-3" /> Reset filters
          </button>
        </div>
      ) : null}
    </div>
  );
}
