import { Link } from 'react-router-dom';
import { relativeTime, titleCase } from '@/lib/utils';
import type { DashboardData } from '@/types/api';
import { Button } from '@/components/ui/button';

interface ResearchProjectsCardProps {
  projects: DashboardData['projects'];
}

export function ResearchProjectsCard({ projects }: ResearchProjectsCardProps) {
  return (
    <section className="flex flex-col rounded-xl border border-border/80 bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border/60 px-5 py-4 sm:px-6">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Research Projects</h2>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">Organise cases, questions, and findings</p>
        </div>
        <Link
          to="/workspace/projects"
          className="shrink-0 text-[12.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          View all
        </Link>
      </div>

      <div className="p-5 sm:p-6">
        {projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/25 px-5 py-9 text-center">
            <h3 className="text-[14.5px] font-semibold tracking-tight text-foreground">
              Keep your legal research organized.
            </h3>
            <p className="mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-muted-foreground">
              Create a project to collect judgments, questions, and important findings in one place.
            </p>
            <Button size="sm" className="mt-4 rounded-lg px-4" asChild>
              <Link to="/workspace/projects?new=1">Create Your First Project</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {projects.map((project) => (
              <Link
                key={project.id}
                to={`/workspace/projects/${project.id}`}
                className="group block rounded-lg border border-border/75 bg-muted/25 px-4 py-3 transition-colors hover:border-input hover:bg-muted/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[13.5px] font-medium text-foreground group-hover:text-[var(--color-link)]">
                    {project.name}
                  </p>
                  {project.status !== 'ACTIVE' ? (
                    <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                      {titleCase(project.status)}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      Updated {relativeTime(project.updatedAt)}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[12px] text-muted-foreground tabular-nums">
                  {project.documentCount} {project.documentCount === 1 ? 'judgment' : 'judgments'} ·{' '}
                  {project.citationCount} {project.citationCount === 1 ? 'citation' : 'citations'} ·{' '}
                  {project.noteCount} {project.noteCount === 1 ? 'note' : 'notes'}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
