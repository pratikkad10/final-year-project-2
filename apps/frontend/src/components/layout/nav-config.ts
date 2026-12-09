export interface NavItem {
  label: string;
  to: string;
  shortLabel: string;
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
  { label: 'Documents', to: '/judgments', matchPrefix: '/judgments' },
  { label: 'Search', to: '/search', matchPrefix: '/search' },
  { label: 'Assistant', to: '/assistant/new', matchPrefix: '/assistant' },
  { label: 'Analysis', to: '/analysis/summary', matchPrefix: '/analysis' },
  { label: 'Workspace', to: '/workspace/projects', matchPrefix: '/workspace' },
];

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'HOME',
    items: [{ label: 'Dashboard', to: '/', shortLabel: 'H', end: true }],
  },
  {
    label: 'DOCUMENTS',
    items: [
      { label: 'All Documents', to: '/judgments', shortLabel: 'D', end: true },
      { label: 'Upload Document', to: '/judgments/upload', shortLabel: 'U' },
      { label: 'Collections', to: '/judgments/collections', shortLabel: 'C' },
    ],
  },
  {
    label: 'RESEARCH',
    items: [
      { label: 'Search Judgments', to: '/search', shortLabel: 'S', end: true },
      { label: 'Research History', to: '/search/history', shortLabel: 'R' },
    ],
  },
  {
    label: 'AI ASSISTANT',
    items: [
      { label: 'New Conversation', to: '/assistant/new', shortLabel: 'N' },
      { label: 'Chat History', to: '/assistant', shortLabel: 'A', end: true },
    ],
  },
  {
    label: 'WORKSPACE',
    items: [{ label: 'Research Projects', to: '/workspace/projects', shortLabel: 'P', end: true }],
  },
];
