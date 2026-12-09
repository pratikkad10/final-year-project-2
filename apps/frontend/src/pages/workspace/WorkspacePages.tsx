import { Link } from 'react-router-dom';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';

export { ProjectsPage } from './ProjectsPage';
export { ProjectDetailPage } from './ProjectDetailPage';
export { CitationsPage } from './CitationsPage';
export { NotesPage } from './NotesPage';
export { SharedProjectPage } from './SharedProjectPage';
export { AcceptProjectInvitePage } from './AcceptProjectInvitePage';

export function UploadShortcut() {
  return (
    <Button variant="outline" size="pill-sm" asChild>
      <Link to="/judgments/upload">
        <Upload /> Upload judgment
      </Link>
    </Button>
  );
}
