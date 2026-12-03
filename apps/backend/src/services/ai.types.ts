export interface ExtractedPage {
  pageNumber: number;
  text: string;
  charCount: number;
  needsOcr: boolean;
}

export interface ExtractionResult {
  pageCount: number;
  pages: ExtractedPage[];
  scanned: boolean;
  encrypted: boolean;
  provider: string;
  warnings: string[];
  metadataGuesses: {
    title?: string | null;
    court?: string | null;
    caseNumber?: string | null;
    decisionDate?: string | null;
    judges?: string[];
  };
}

export interface MetadataExtractionResult {
  title: string | null;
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
  provider: string;
}

export interface ChunkResult {
  chunkIndex: number;
  pageNumber: number;
  paragraphIndex: number | null;
  text: string;
  charCount: number;
  tokenCount: number;
}

export interface ChunkingResult {
  chunks: ChunkResult[];
  strategy: string;
}

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
  dimensions: number;
  usage: { promptTokens: number; totalTokens: number };
  provider: string;
}

export interface EvidenceChunk {
  id: string;
  documentId: string;
  documentTitle: string;
  court?: string | null;
  caseNumber?: string | null;
  decisionDate?: string | null;
  pageNumber: number;
  paragraphNumber?: number | null;
  text: string;
  score: number;
}

export interface AIUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AnswerResult {
  answer: string;
  citedChunkIds: string[];
  insufficientEvidence: boolean;
  evidenceQuality: 'strong' | 'moderate' | 'weak' | 'insufficient';
  provider: string;
  model: string;
  usage: AIUsage;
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

export interface SummaryResult {
  summary: SummaryPayload;
  citedChunkIds: string[];
  provider: string;
  model: string;
  usage: AIUsage;
}

export interface ComparisonCasePayload {
  documentId: string;
  title: string;
  facts: string;
  legalIssues: string[];
  arguments: string;
  reasoning: string;
  provisions: string[];
  decision: string;
}

export interface ComparisonResult {
  comparison: {
    cases: ComparisonCasePayload[];
    similarities: string[];
    differences: string[];
    conflicts: string[];
    conclusion: string;
  };
  citedChunkIds: string[];
  provider: string;
  model: string;
  usage: AIUsage;
}

export interface EntityResult {
  entities: Array<{
    type: string;
    value: string;
    normalizedValue?: string | null;
    pageNumber?: number | null;
    paragraphNumber?: number | null;
    chunkId?: string | null;
    confidence?: number | null;
  }>;
  provider: string;
  model: string;
  usage: AIUsage;
}

export interface TimelineResult {
  events: Array<{
    dateText?: string | null;
    eventDate?: string | null;
    description: string;
    pageNumber?: number | null;
    chunkId?: string | null;
  }>;
  provider: string;
  model: string;
  usage: AIUsage;
}

export interface ProviderStatus {
  llm: { provider: string; model: string | null; configured: boolean; devProvider: boolean };
  embedding: {
    provider: string;
    model: string | null;
    configured: boolean;
    dimensions: number;
    devProvider: boolean;
  };
  reranker: { provider: string; configured: boolean };
  notes: string[];
}
