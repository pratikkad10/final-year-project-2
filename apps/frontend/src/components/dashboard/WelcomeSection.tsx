import { Link } from 'react-router-dom';
import { titleCase } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface WelcomeSectionProps {
  fullName?: string | null;
}

function getTimeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function WelcomeSection({ fullName }: WelcomeSectionProps) {
  const rawFirst = fullName?.trim().split(/\s+/)[0] ?? '';
  const firstName = rawFirst ? titleCase(rawFirst) : '';
  const greeting = getTimeGreeting();

  return (
    <section className="flex flex-col gap-4 border-b border-border/70 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-[24px] font-semibold tracking-tight text-foreground sm:text-[26px]">
          {firstName ? `${greeting}, ${firstName}.` : `${greeting}.`}
        </h1>
        <p className="max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground">
          Your workspace is ready. Pick up where you left off or start something new.
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2.5">
        <Button size="sm" className="h-9 rounded-lg px-4" asChild>
          <Link to="/judgments/upload">Upload Document</Link>
        </Button>
        <Button variant="outline" size="sm" className="h-9 rounded-lg px-4" asChild>
          <Link to="/assistant/new">Ask a Legal Question</Link>
        </Button>
      </div>
    </section>
  );
}
