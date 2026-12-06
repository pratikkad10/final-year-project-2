import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { AppError, ServiceUnavailableError } from '../utils/errors';
import type {
  AnswerResult,
  ChunkingResult,
  ComparisonResult,
  EmbeddingResult,
  EntityResult,
  EvidenceChunk,
  ExtractionResult,
  MetadataExtractionResult,
  ProviderStatus,
  SummaryResult,
  TimelineResult,
} from './ai.types';

const AIUsageSchema = z
  .object({
    promptTokens: z.number().nonnegative().default(0),
    completionTokens: z.number().nonnegative().default(0),
    totalTokens: z.number().nonnegative().default(0),
  })
  .default({ promptTokens: 0, completionTokens: 0, totalTokens: 0 });

const SummaryPayloadSchema = z.object({
  caseOverview: z.string(),
  parties: z.string(),
  facts: z.string(),
  legalIssues: z.array(z.string()),
  arguments: z.string(),
  provisions: z.array(z.string()),
  reasoning: z.string(),
  decision: z.string(),
  observations: z.array(z.string()),
});

const SummaryResultSchema: z.ZodType<SummaryResult, z.ZodTypeDef, unknown> = z.object({
  summary: SummaryPayloadSchema,
  citedChunkIds: z.array(z.string()).default([]),
  provider: z.string().default('unknown'),
  model: z.string().default('unknown'),
  usage: AIUsageSchema,
});

const ComparisonCaseSchema = z.object({
  documentId: z.string(),
  title: z.string(),
  facts: z.string(),
  legalIssues: z.array(z.string()),
  arguments: z.string(),
  reasoning: z.string(),
  provisions: z.array(z.string()),
  decision: z.string(),
});

const ComparisonResultSchema: z.ZodType<ComparisonResult, z.ZodTypeDef, unknown> = z.object({
  comparison: z.object({
    cases: z.array(ComparisonCaseSchema),
    similarities: z.array(z.string()),
    differences: z.array(z.string()),
    conflicts: z.array(z.string()),
    conclusion: z.string(),
  }),
  citedChunkIds: z.array(z.string()).default([]),
  provider: z.string().default('unknown'),
  model: z.string().default('unknown'),
  usage: AIUsageSchema,
});

const AnswerResultSchema: z.ZodType<AnswerResult, z.ZodTypeDef, unknown> = z.object({
  answer: z.string(),
  citedChunkIds: z.array(z.string()).default([]),
  insufficientEvidence: z.boolean().default(false),
  evidenceQuality: z.enum(['strong', 'moderate', 'weak', 'insufficient']).default('moderate'),
  provider: z.string().default('unknown'),
  model: z.string().default('unknown'),
  usage: AIUsageSchema,
});

const RewriteQuerySchema = z.object({
  rewrittenQuery: z.string(),
});

const EntityResultSchema: z.ZodType<EntityResult, z.ZodTypeDef, unknown> = z.object({
  entities: z.array(
    z.object({
      type: z.string(),
      value: z.string(),
      normalizedValue: z.string().nullable().optional(),
      pageNumber: z.number().nullable().optional(),
      paragraphNumber: z.number().nullable().optional(),
      chunkId: z.string().nullable().optional(),
      confidence: z.number().nullable().optional(),
    }),
  ),
  provider: z.string().default('unknown'),
  model: z.string().default('unknown'),
  usage: AIUsageSchema,
});

const TimelineResultSchema: z.ZodType<TimelineResult, z.ZodTypeDef, unknown> = z.object({
  events: z.array(
    z.object({
      dateText: z.string().nullable().optional(),
      eventDate: z.string().nullable().optional(),
      description: z.string(),
      pageNumber: z.number().nullable().optional(),
      chunkId: z.string().nullable().optional(),
    }),
  ),
  provider: z.string().default('unknown'),
  model: z.string().default('unknown'),
  usage: AIUsageSchema,
});

const MetadataResultSchema: z.ZodType<MetadataExtractionResult, z.ZodTypeDef, unknown> = z.object({
  title: z.string().nullable(),
  court: z.string().nullable(),
  caseNumber: z.string().nullable(),
  decisionDate: z.string().nullable(),
  judges: z.array(z.string()),
  petitioners: z.array(z.string()),
  respondents: z.array(z.string()),
  advocates: z.array(z.string()),
  acts: z.array(z.string()),
  sections: z.array(z.string()),
  keywords: z.array(z.string()),
  provider: z.string(),
});

const EmbeddingResultSchema: z.ZodType<EmbeddingResult, z.ZodTypeDef, unknown> = z.object({
  vectors: z.array(z.array(z.number())),
  model: z.string(),
  dimensions: z.number().int().positive(),
  usage: z.object({
    promptTokens: z.number().nonnegative().default(0),
    totalTokens: z.number().nonnegative().default(0),
  }),
  provider: z.string(),
});

function parseAiPayload<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  raw: unknown,
  contextLabel: string,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AIServiceError(
      `The AI service returned an unexpected ${contextLabel} format`,
      'AI_INVALID_RESPONSE',
      502,
      { issues: parsed.error.issues.slice(0, 5) },
    );
  }
  return parsed.data;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  formData?: FormData;
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export class AIServiceError extends AppError {
  constructor(message: string, code = 'AI_SERVICE_ERROR', statusCode = 502, details?: unknown) {
    super(message, statusCode, code, details);
  }
}

async function aiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = `${env.AI_SERVICE_URL.replace(/\/$/, '')}${path}`;
  const retries = options.retries ?? 2;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? env.AI_SERVICE_TIMEOUT_MS);
      if (options.signal) {
        options.signal.addEventListener('abort', () => controller.abort(), { once: true });
      }
      const headers: Record<string, string> = { 'x-internal-api-key': env.INTERNAL_API_KEY };
      let body: RequestInit['body'] | undefined;
      if (options.formData) {
        body = options.formData;
      } else if (options.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(options.body);
      }

      const response = await fetch(url, {
        method: options.method ?? 'POST',
        headers,
        body,
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!response.ok) {
        let detail: unknown;
        try {
          detail = await response.json();
        } catch {
          detail = await response.text().catch(() => '');
        }
        if (RETRYABLE_STATUS.has(response.status) && attempt < retries) {
          lastError = new AIServiceError(`AI service returned ${response.status}`, 'AI_SERVICE_RETRY', 502, detail);
          await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
          continue;
        }
        const message =
          (typeof detail === 'object' && detail && 'detail' in detail
            ? String((detail as { detail: unknown }).detail)
            : null) ?? `AI service request failed (${response.status})`;
        const code =
          typeof detail === 'object' && detail && 'code' in detail ? String((detail as { code: unknown }).code) : 'AI_SERVICE_ERROR';
        throw new AIServiceError(message, code, response.status === 503 ? 503 : 502, detail);
      }

      return (await response.json()) as T;
    } catch (err) {
      lastError = err;
      if (err instanceof AIServiceError && !RETRYABLE_STATUS.has(Number((err.details as { status?: number })?.status ?? 0))) {
        throw err;
      }
      if (err instanceof AIServiceError) throw err;
      if (attempt >= retries) break;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }

  logger.error({ err: lastError, path }, 'AI service request failed');
  throw new ServiceUnavailableError(
    'The AI service is unavailable. Document processing and AI features require it to be running.',
    { path },
  );
}

export const aiClient = {
  async health() {
    return aiRequest<{ status: string; providers: ProviderStatus }>('/health', {
      method: 'GET',
      retries: 0,
      timeoutMs: 5000,
    });
  },

  async providers(): Promise<ProviderStatus> {
    return aiRequest<ProviderStatus>('/internal/providers', { method: 'GET', retries: 0 });
  },

  async testProvider(kind: 'llm' | 'embedding'): Promise<{ ok: boolean; message: string; latencyMs: number }> {
    return aiRequest('/internal/providers/test', { body: { kind }, retries: 0, timeoutMs: 30000 });
  },

  async extractPdf(file: Buffer, filename: string, options?: { skipOcr?: boolean }): Promise<ExtractionResult> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file)], { type: 'application/pdf' }), filename);
    form.append('skip_ocr', options?.skipOcr ? 'true' : 'false');
    return aiRequest<ExtractionResult>('/internal/extract', { formData: form });
  },

  async chunk(
    pages: Array<{ pageNumber: number; text: string }>,
    options?: { chunkSize?: number; overlap?: number },
  ): Promise<ChunkingResult> {
    return aiRequest<ChunkingResult>('/internal/chunk', {
      body: { pages, chunk_size: options?.chunkSize ?? 1200, overlap: options?.overlap ?? 150 },
    });
  },

  async extractMetadata(text: string): Promise<MetadataExtractionResult> {
    const raw = await aiRequest<unknown>('/internal/extract/metadata', { body: { text }, retries: 0, timeoutMs: 30000 });
    return parseAiPayload(MetadataResultSchema, raw, 'metadata');
  },

  async embed(texts: string[], purpose: 'document' | 'query' = 'document'): Promise<EmbeddingResult> {
    const raw = await aiRequest<unknown>('/internal/embed', {
      body: { texts, purpose },
      timeoutMs: 180000,
      retries: 1,
    });
    return parseAiPayload(EmbeddingResultSchema, raw, 'embeddings');
  },

  async answer(payload: {
    question: string;
    chunks: EvidenceChunk[];
    conversation: Array<{ role: 'user' | 'assistant'; content: string }>;
    mode: 'document' | 'multi' | 'library';
  }): Promise<AnswerResult> {
    const raw = await aiRequest<unknown>('/internal/rag/answer', { body: payload, timeoutMs: 180000 });
    return parseAiPayload(AnswerResultSchema, raw, 'answer');
  },

  async rewriteQuery(payload: {
    question: string;
    conversation: Array<{ role: 'user' | 'assistant'; content: string }>;
  }): Promise<{ rewrittenQuery: string }> {
    const raw = await aiRequest<unknown>('/internal/rag/rewrite-query', {
      body: payload,
      retries: 0,
      timeoutMs: 15000,
    });
    return parseAiPayload(RewriteQuerySchema, raw, 'query rewrite');
  },

  async summarize(documentTitle: string, chunks: EvidenceChunk[]): Promise<SummaryResult> {
    const raw = await aiRequest<unknown>('/internal/rag/summary', {
      body: { document_title: documentTitle, chunks },
      timeoutMs: 180000,
    });
    return parseAiPayload(SummaryResultSchema, raw, 'summary');
  },

  async compare(
    documents: Array<{ id: string; title: string; chunks: EvidenceChunk[] }>,
    focus?: string,
  ): Promise<ComparisonResult> {
    const raw = await aiRequest<unknown>('/internal/rag/compare', {
      body: { documents, focus },
      timeoutMs: 240000,
    });
    return parseAiPayload(ComparisonResultSchema, raw, 'comparison');
  },

  async entities(chunks: EvidenceChunk[]): Promise<EntityResult> {
    const raw = await aiRequest<unknown>('/internal/extract/entities', { body: { chunks }, timeoutMs: 180000 });
    return parseAiPayload(EntityResultSchema, raw, 'entities');
  },

  async timeline(chunks: EvidenceChunk[]): Promise<TimelineResult> {
    const raw = await aiRequest<unknown>('/internal/extract/timeline', { body: { chunks }, timeoutMs: 180000 });
    return parseAiPayload(TimelineResultSchema, raw, 'timeline');
  },

  /**
   * Streams Server-Sent Events from an internal AI service endpoint.
   */
  async *streamSse(
    path: string,
    payload: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): AsyncGenerator<{ event: string; data: Record<string, unknown> }, void, unknown> {
    const url = `${env.AI_SERVICE_URL.replace(/\/$/, '')}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? env.AI_SERVICE_TIMEOUT_MS);
    if (options?.signal) {
      options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-api-key': env.INTERNAL_API_KEY },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok || !response.body) {
      let detail: unknown;
      try {
        detail = await response.json();
      } catch {
        detail = null;
      }
      const message =
        typeof detail === 'object' && detail && 'detail' in detail
          ? String((detail as { detail: unknown }).detail)
          : `AI service streaming failed (${response.status})`;
      throw new AIServiceError(message, 'AI_STREAM_ERROR', response.status === 503 ? 503 : 502, detail);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          const lines = part.split('\n');
          let event = 'message';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (!dataLines.length) continue;
          let data: Record<string, unknown> = {};
          try {
            data = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
          } catch {
            continue;
          }
          yield { event, data };
        }
      }
    } finally {
      reader.releaseLock();
    }
  },

  async *streamAnswer(
    payload: {
      question: string;
      chunks: EvidenceChunk[];
      conversation: Array<{ role: 'user' | 'assistant'; content: string }>;
      mode: 'document' | 'multi' | 'library';
    },
    signal?: AbortSignal,
  ) {
    for await (const ev of this.streamSse('/internal/rag/stream', payload, { signal })) {
      if (ev.event === 'done') {
        const parsed = parseAiPayload(AnswerResultSchema, ev.data, 'streamed answer');
        yield { event: ev.event, data: parsed as unknown as Record<string, unknown> };
      } else {
        yield ev;
      }
    }
  },

  async *streamSummary(
    documentTitle: string,
    chunks: EvidenceChunk[],
    signal?: AbortSignal,
  ) {
    for await (const ev of this.streamSse(
      '/internal/rag/summary/stream',
      { document_title: documentTitle, chunks },
      { timeoutMs: 180000, signal },
    )) {
      if (ev.event === 'done') {
        const parsed = parseAiPayload(SummaryResultSchema, ev.data, 'streamed summary');
        yield { event: ev.event, data: parsed as unknown as Record<string, unknown> };
      } else {
        yield ev;
      }
    }
  },

  async *streamCompare(
    documents: Array<{ id: string; title: string; chunks: EvidenceChunk[] }>,
    focus?: string,
    signal?: AbortSignal,
  ) {
    for await (const ev of this.streamSse(
      '/internal/rag/compare/stream',
      { documents, focus },
      { timeoutMs: 240000, signal },
    )) {
      if (ev.event === 'done') {
        const parsed = parseAiPayload(ComparisonResultSchema, ev.data, 'streamed comparison');
        yield { event: ev.event, data: parsed as unknown as Record<string, unknown> };
      } else {
        yield ev;
      }
    }
  },
};
