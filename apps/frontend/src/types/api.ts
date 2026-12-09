export type Role = 'USER' | 'RESEARCHER' | 'ADMIN' | 'SUPER_ADMIN';

export type DocumentScope = 'LIBRARY' | 'COMPARISON';

export type DocumentStatus =
  | 'PENDING'
  | 'UPLOADED'
  | 'QUEUED'
  | 'PROCESSING'
  | 'OCR_REQUIRED'
  | 'PROCESSED'
  | 'FAILED'
  | 'ARCHIVED';

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  status: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
  permissions: string[];
  twoFactorEnabled: boolean;
  hasPassword: boolean;
  oauthProviders: Array<'GOOGLE' | 'MICROSOFT'>;
  organization?: { id: string; name: string; slug: string } | null;
  counts?: { documents: number; chatSessions: number; researchProjects: number };
  lastLoginAt?: string | null;
  linkedAccounts?: Array<{ provider: 'GOOGLE' | 'MICROSOFT'; email: string; lastLoginAt: string | null }>;
}

export interface DocumentMetadata {
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  judges: string[];
  petitioners: string[];
  respondents: string[];
  advocates: string[];
  acts: string[];
  sections: string[];
  keywords: string[];
  extractedAt: string;
}

export interface ProcessingJobSummary {
  id: string;
  status: 'QUEUED' | 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  stage: string;
  progress: number;
  error: string | null;
  attempts: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface DocumentSummary {
  id: string;
  title: string;
  originalFileName: string;
  fileSize: number;
  mimeType: string;
  pageCount: number;
  status: DocumentStatus;
  scope?: DocumentScope;
  processingError: string | null;
  summary: unknown | null;
  keyIssues: string[];
  decision: string | null;
  uploadedAt: string;
  processedAt: string | null;
  archivedAt: string | null;
  duplicateOfId: string | null;
  metadata: DocumentMetadata | null;
  case: {
    id: string;
    title: string;
    courtName: string | null;
    caseNumber: string | null;
    decisionDate: string | null;
    judges: string[];
    parties: string[];
  } | null;
  tags: Array<{ id: string; name: string; color: string }>;
  latestJob: ProcessingJobSummary | null;
  chunkCount: number;
  pageTextCount: number;
}

export interface ProcessingLogItem {
  id: string;
  level: string;
  message: string;
  createdAt: string;
}

export interface DocumentDetail extends DocumentSummary {
  jobs: Array<ProcessingJobSummary & { logs: ProcessingLogItem[] }>;
  related: DocumentSummary[];
}

export interface Pagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface Paginated<T> {
  items: T[];
  pagination: Pagination;
}

export interface CitationItem {
  chunkId: string | null;
  documentId: string;
  documentTitle?: string;
  caseName?: string | null;
  court?: string | null;
  caseNumber?: string | null;
  decisionDate?: string | null;
  pageNumber: number | null;
  paragraphNumber: number | null;
  excerpt: string;
  verified?: boolean;
  rank?: number;
  id?: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'USER' | 'ASSISTANT' | 'SYSTEM';
  content: string;
  status: 'PENDING' | 'STREAMING' | 'COMPLETE' | 'FAILED';
  latencyMs: number | null;
  error: string | null;
  createdAt: string;
  citations: CitationItem[];
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  projectId?: string | null;
  projectName?: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  documentCount: number;
  lastMessage: string | null;
}

export interface ChatSessionDetail {
  id: string;
  title: string;
  projectId?: string | null;
  projectName?: string | null;
  createdAt: string;
  updatedAt: string;
  documents: Array<{ id: string; title: string; status: DocumentStatus }>;
  messages: ChatMessageItem[];
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  pageNumber: number;
  paragraphNumber: number | null;
  excerpt: string;
  score: number;
  denseRank: number | null;
  keywordRank: number | null;
  phraseRank?: number | null;
  pageCount: number | null;
}

export interface SearchResponse {
  searchId: string;
  query: string;
  mode: string;
  results: SearchResult[];
  pagination: Pagination;
  retrieval: { denseUsed: boolean; keywordUsed: boolean; phraseUsed: boolean; notes: string[] };
}

export interface SearchHistoryItem {
  id: string;
  query: string;
  mode: string;
  resultCount: number;
  createdAt: string;
  filters: Record<string, unknown> | null;
}

export interface DashboardData {
  documents: {
    total: number;
    processed: number;
    processing: number;
    failed: number;
    ocrRequired: number;
    archived: number;
    pending: number;
    byStatus: Record<string, number>;
  };
  research: { queries: number; chatQuestions: number; total: number };
  storage: { bytesUsed: number; documents: number };
  usage: { calls: number };
  recentDocuments: Array<{
    id: string;
    title: string;
    status: DocumentStatus;
    court: string | null;
    decisionDate: string | null;
    uploadedAt: string;
    pageCount: number;
  }>;
  projects: Array<{
    id: string;
    name: string;
    status: string;
    updatedAt: string;
    documentCount: number;
    citationCount: number;
    noteCount: number;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    category?: 'document_uploaded' | 'judgment_processed' | 'question_asked' | 'search_performed';
    description?: string;
    href?: string;
    resourceType: string;
    resourceId: string | null;
    createdAt: string;
  }>;
  processingActivity: Array<{ date: string; uploaded: number; processed: number; failed: number }>;
  ai: {
    available: boolean;
    assistantReady: boolean;
    searchReady: boolean;
    demoMode: boolean;
  };
  queue: { ok: boolean; waiting: number; active: number; failed: number };
  unreadNotifications: number;
}

export interface SummaryPayload {
  caseOverview: string;
  parties: string;
  facts: string;
  legalIssues: string[];
  arguments: string;
  provisions: string[];
  reasoning: string;
  decision: string;
  observations: string[];
}

export interface SummaryResponse extends SummaryPayload {
  citations: CitationItem[];
  insufficientEvidence: boolean;
  generatedAt: string;
  cached?: boolean;
  version?: number;
  versionCount?: number;
  versionId?: string;
  provider?: string | null;
  model?: string | null;
}

export interface CachedSummaryLookup {
  exists: boolean;
  summary: SummaryResponse | null;
}

export interface SummaryHistoryItem {
  id: string;
  documentId: string;
  documentTitle: string;
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  version: number;
  versionCount: number;
  overviewPreview: string;
  decisionPreview: string;
  issueCount: number;
  citationCount: number;
  provider: string | null;
  model: string | null;
  totalTokens: number;
  createdAt: string;
}

export interface SummaryVersionItem {
  id: string;
  version: number;
  isActive: boolean;
  summary: SummaryResponse;
  citations: CitationItem[];
  provider: string | null;
  model: string | null;
  totalTokens: number;
  createdAt: string;
}

export interface SummaryVersionsResponse {
  documentId: string;
  documentTitle: string;
  versions: SummaryVersionItem[];
}

export interface ComparisonCaseEntry {
  documentId: string;
  title: string;
  facts: string;
  legalIssues: string[];
  arguments: string;
  reasoning: string;
  provisions: string[];
  decision: string;
}

export interface ComparisonPayload {
  cases: ComparisonCaseEntry[];
  similarities: string[];
  differences: string[];
  conflicts: string[];
  conclusion: string;
}

export interface ComparisonResponse {
  id?: string;
  title?: string;
  focus?: string | null;
  documentIds?: string[];
  documentTitles?: string[];
  availableDocumentIds?: string[];
  comparison: ComparisonPayload;
  citations: CitationItem[];
  insufficientEvidence: boolean;
  cached?: boolean;
  version?: number;
  provider?: string | null;
  model?: string | null;
  generatedAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ComparisonHistoryItem {
  id: string;
  title: string;
  focus: string | null;
  documentIds: string[];
  documentTitles: string[];
  caseCount: number;
  similarityCount: number;
  differenceCount: number;
  conflictCount: number;
  citationCount: number;
  version?: number;
  provider?: string | null;
  model?: string | null;
  totalTokens?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ManualComparisonOverlapItem {
  label: string;
  documentIds: string[];
  documentTitles: string[];
}

export interface ManualComparisonCase {
  documentId: string;
  title: string;
  pageCount: number;
  court: string | null;
  caseNumber: string | null;
  decisionDate: string | null;
  judges: string[];
  parties: string;
  acts: string[];
  sections: string[];
  keywords: string[];
  hasSummary: boolean;
  summaryVersion: number | null;
  summaryProvider: string | null;
  summaryModel: string | null;
  caseOverview: string;
  facts: string;
  legalIssues: string[];
  arguments: string;
  provisions: string[];
  reasoning: string;
  decision: string;
  observations: string[];
  citations: CitationItem[];
  entityCount: number;
  timelineCount: number;
}

export interface ManualComparisonResponse {
  mode: 'manual';
  documentIds: string[];
  documentTitles: string[];
  missingSummaryDocumentIds: string[];
  savedAiComparisonId: string | null;
  cases: ManualComparisonCase[];
  overlaps: {
    sharedProvisions: ManualComparisonOverlapItem[];
    sharedJudges: ManualComparisonOverlapItem[];
    sharedKeywords: ManualComparisonOverlapItem[];
  };
  generatedAt: string;
}

export type ProjectShareRole = 'VIEWER' | 'REVIEWER' | 'EDITOR';
export type ProjectEffectiveRole = ProjectShareRole | 'OWNER';
export type ProjectPublicAccess = 'DISABLED' | 'LINK' | 'LINK_WITH_PIN';

export interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  question: string | null;
  status: 'ACTIVE' | 'ARCHIVED' | 'COMPLETED';
  documentCount: number;
  noteCount: number;
  citationCount: number;
  memberCount?: number;
  publicAccess?: ProjectPublicAccess;
  myRole?: ProjectEffectiveRole;
  ownerName?: string;
  isOwner?: boolean;
  isShared?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMemberItem {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  role: ProjectShareRole;
  createdAt: string;
}

export interface ProjectInviteItem {
  id: string;
  email: string;
  role: ProjectShareRole;
  expiresAt: string;
  createdAt: string;
}

export interface ProjectSharingSettings {
  publicAccess: ProjectPublicAccess;
  shareUrl: string | null;
  hasPin: boolean;
  publicExpiresAt: string | null;
  publicShowNotes: boolean;
  publicShowCitations: boolean;
  publicShowJudgments: boolean;
  publicShowComparisons: boolean;
  publicShowTimeline: boolean;
  publicAllowExport: boolean;
  publicAllowSourceDownload: boolean;
  publicViewCount: number;
  publicLastViewedAt: string | null;
  members: ProjectMemberItem[];
  invites: ProjectInviteItem[];
}

export interface PendingProjectInvite {
  id: string;
  projectId: string;
  projectName: string;
  projectQuestion: string | null;
  inviterName: string;
  inviterEmail: string;
  role: ProjectShareRole;
  expiresAt: string;
  createdAt: string;
}

export interface ProjectCommentItem {
  id: string;
  projectId: string;
  authorId: string;
  targetType: 'PROJECT' | 'NOTE' | 'CITATION';
  targetId: string | null;
  body: string;
  resolvedAt: string | null;
  createdAt: string;
  author: { id: string; fullName: string; email: string };
}

export interface ProjectMatterPrecedent {
  id: string;
  sourceDocumentId: string;
  sourceDocumentTitle: string;
  citedCaseName: string;
  citedCaseNumber: string | null;
  relationshipType: string;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  linkedDocumentId: string | null;
  linkedDocumentTitle: string | null;
  withinProject: boolean;
}

export interface ProjectMatterTimelineEvent {
  id: string;
  documentId: string;
  documentTitle: string;
  eventDate: string | null;
  dateText: string | null;
  description: string;
  pageNumber: number | null;
  sourceExcerpt: string | null;
}

export interface ProjectMatterEntity {
  key: string;
  type: string;
  value: string;
  count: number;
  documents: Array<{ id: string; title: string; pages: number[] }>;
}

export interface ProjectMatterIntelligence {
  projectId: string;
  documentCount: number;
  unextractedDocumentIds: string[];
  precedents: ProjectMatterPrecedent[];
  conflictsCount: number;
  internalLinkCount: number;
  timeline: ProjectMatterTimelineEvent[];
  entities: ProjectMatterEntity[];
  chatSessions: Array<{
    id: string;
    title: string;
    messageCount: number;
    documentCount: number;
    lastMessage: string | null;
    updatedAt: string;
  }>;
  comparisons: Array<{
    id: string;
    title: string;
    focus: string | null;
    documentIds: string[];
    documentTitles: string[];
    version: number;
    provider: string | null;
    model: string | null;
    similarityCount: number;
    differenceCount: number;
    conflictCount: number;
    createdAt: string;
  }>;
  processedCount?: number;
}

export interface PublicProjectDossierResponse {
  locked: boolean;
  project: {
    id?: string;
    name: string;
    description?: string | null;
    question?: string | null;
    status?: string;
    ownerName: string;
    updatedAt?: string;
    expiresAt: string | null;
    permissions?: {
      showNotes: boolean;
      showCitations: boolean;
      showJudgments: boolean;
      showComparisons: boolean;
      showTimeline: boolean;
      allowExport: boolean;
      allowSourceDownload: boolean;
    };
    documents?: Array<{
      id: string;
      title: string;
      pageCount: number;
      court: string | null;
      caseNumber: string | null;
      decisionDate: string | null;
      judges: string[];
    }>;
    notes?: Array<{ id: string; title: string; content: string; updatedAt: string }>;
    citations?: Array<{
      id: string;
      documentId: string;
      documentTitle: string;
      court: string | null;
      caseNumber: string | null;
      pageNumber: number | null;
      paragraphNumber: number | null;
      excerpt: string;
      note: string | null;
      createdAt: string;
    }>;
    comparisons?: Array<{
      id: string;
      title: string;
      focus: string | null;
      documentTitles: string[];
      comparison: ComparisonPayload;
      createdAt: string;
    }>;
    timelineEvents?: ProjectMatterTimelineEvent[];
    precedents?: Array<{
      id: string;
      sourceDocumentId: string;
      sourceDocumentTitle: string;
      citedCaseName: string;
      relationshipType: string;
      pageNumber: number | null;
      evidenceExcerpt: string | null;
      linkedDocumentId: string | null;
      linkedDocumentTitle: string | null;
    }>;
  };
}

export interface ResearchNote {
  id: string;
  title: string;
  content: string;
  projectId: string | null;
  project?: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface SavedCitation {
  id: string;
  documentId: string;
  documentTitle: string;
  court?: string | null;
  caseNumber?: string | null;
  chunkId: string | null;
  pageNumber: number | null;
  paragraphNumber: number | null;
  excerpt: string;
  note: string | null;
  projectId?: string | null;
  projectName?: string | null;
  createdAt: string;
}

export interface Collection {
  id: string;
  name: string;
  description: string | null;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  documentCount: number;
}

export interface NotificationItem {
  id: string;
  type: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface AdminStats {
  users: { total: number; byStatus: Record<string, number> };
  documents: { total: number; byStatus: Record<string, number>; chunks: number; bytesUsed: number };
  jobs: { total: number; byStatus: Record<string, number> };
  research: { searches: number; chatQuestions: number };
  storage: { totalObjects: number; totalBytes: number } | null;
}
