import {
  Bell,
  BookOpen,
  Clock3,
  Columns3,
  FolderKanban,
  GitCompareArrows,
  History,
  LayoutDashboard,
  Library,
  ListChecks,
  type LucideIcon,
  MessageSquare,
  Plus,
  Scale,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  StickyNote,
  Upload,
  Users,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
  adminOnly?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export interface TopSection {
  label: string;
  to: string;
  matchPrefix: string;
}

export const TOP_SECTIONS: TopSection[] = [
  { label: 'Dashboard', to: '/', matchPrefix: '/' },
  { label: 'Library', to: '/judgments', matchPrefix: '/judgments' },
  { label: 'Search', to: '/search', matchPrefix: '/search' },
  { label: 'Assistant', to: '/assistant/new', matchPrefix: '/assistant' },
  { label: 'Analysis', to: '/analysis/summary', matchPrefix: '/analysis' },
  { label: 'Workspace', to: '/workspace/projects', matchPrefix: '/workspace' },
];

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ label: 'Dashboard', to: '/', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Judgment Library',
    items: [
      { label: 'All Judgments', to: '/judgments', icon: Library, end: true },
      { label: 'Upload Judgment', to: '/judgments/upload', icon: Upload },
      { label: 'Collections', to: '/judgments/collections', icon: FolderKanban },
      { label: 'Processing Status', to: '/judgments/processing', icon: ListChecks },
    ],
  },
  {
    label: 'Legal Research',
    items: [
      { label: 'Smart Search', to: '/search', icon: Search, end: true },
      { label: 'Advanced Search', to: '/search/advanced', icon: SlidersHorizontal },
      { label: 'Research History', to: '/search/history', icon: History },
    ],
  },
  {
    label: 'Research Assistant',
    items: [
      { label: 'New Conversation', to: '/assistant/new', icon: Plus },
      { label: 'Chat History', to: '/assistant', icon: MessageSquare, end: true },
    ],
  },
  {
    label: 'Analysis',
    items: [
      { label: 'Judgment Summary', to: '/analysis/summary', icon: BookOpen },
      { label: 'Judgment Comparison', to: '/analysis/compare', icon: GitCompareArrows },
      { label: 'Legal Entities', to: '/analysis/entities', icon: Users },
      { label: 'Legal Timeline', to: '/analysis/timeline', icon: Clock3 },
    ],
  },
  {
    label: 'Research Workspace',
    items: [
      { label: 'Projects', to: '/workspace/projects', icon: Columns3, end: true },
      { label: 'Saved Citations', to: '/workspace/citations', icon: Scale },
      { label: 'Research Notes', to: '/workspace/notes', icon: StickyNote },
    ],
  },
  {
    label: 'Account',
    items: [
      { label: 'Notifications', to: '/notifications', icon: Bell },
      { label: 'Settings', to: '/settings', icon: Settings },
      { label: 'Admin Panel', to: '/admin', icon: Shield, adminOnly: true },
    ],
  },
];
