import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button, EmptyState } from '@/components/ui/card';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md">
        <EmptyState
          title="Page not found"
          description="The page you are looking for does not exist or you may not have access to it."
          icon={<Compass className="size-5" />}
          action={
            <div className="flex gap-2">
              <Button size="pill" asChild>
                <Link to="/">Go to dashboard</Link>
              </Button>
              <Button variant="outline" size="pill" asChild>
                <Link to="/judgments">Judgment library</Link>
              </Button>
            </div>
          }
        />
        <p className="mt-4 text-center text-[11.5px] font-medium text-muted-foreground tabular-nums">HTTP 404</p>
      </div>
    </div>
  );
}
