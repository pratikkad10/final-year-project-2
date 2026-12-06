import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { aiClient } from './aiClient.service';
import type { EvidenceChunk } from './ai.types';
import { logger } from '../config/logger';
import { NotFoundError } from '../utils/errors';

export interface RetrievalFilters {
  court?: string;
  judge?: string;
  provision?: string;
  tagNames?: string[];
  decisionFrom?: Date;
  decisionTo?: Date;
}

export type RetrievalMode = 'hybrid' | 'semantic' | 'keyword';

export interface RetrievalOptions {
  userId: string;
  query: string;
  documentIds?: string[];
  scope?: 'LIBRARY' | 'COMPARISON' | 'ANY';
  filters?: RetrievalFilters;
  limit?: number;
  mode?: RetrievalMode;
  allowBroadDocumentSampling?: boolean;
  /** @deprecated Use allowBroadDocumentSampling for explicit whole-document overview queries. */
  fallbackToDocumentPassages?: boolean;
}

export interface RetrievedChunk extends EvidenceChunk {
  chunkIndex: number;
  denseRank?: number;
  keywordRank?: number;
  phraseRank?: number;
  rrfScore: number;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  notes: string[];
  denseUsed: boolean;
  keywordUsed: boolean;
  phraseUsed: boolean;
  embeddingModel: string | null;
  mode: RetrievalMode;
}

interface RawChunkRow {
  id: string;
  documentId: string;
  pageNumber: number;
  paragraphIndex: number | null;
  chunkIndex: number;
  text: string;
  documentTitle: string;
  court: string | null;
  caseNumber: string | null;
  decisionDate: Date | null;
  score: number;
}

const RRF_K = 60;
const MIN_DENSE_COSINE = 0.24;
const RELATIVE_DENSE_FLOOR = 0.67;

const SEARCH_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'about', 'from', 'that', 'this', 'these', 'those',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how', 'did',
  'does', 'was', 'were', 'are', 'have', 'has', 'had', 'can', 'could', 'would',
  'should', 'will', 'shall', 'may', 'might', 'into', 'onto', 'upon', 'under',
  'over', 'between', 'against', 'through', 'during', 'before', 'after', 'not',
  'but', 'find', 'show', 'tell', 'give', 'list', 'explain', 'hold', 'held',
  'court', 'courts', 'case', 'cases', 'judgment', 'judgments', 'order', 'law',
  'issue', 'issues', 'matter', 'whether', 'regarding', 'respect', 'discuss',
  'discussing', 'relate', 'relating', 'stated', 'observed',
]);

/** Detects scoped whole-document overview/summary requests eligible for broad sampling. */
export function isScopedOverviewQuestion(question: string): boolean {
  return /\b(summar(y|ise|ize)|overview|brief|gist|what is (this|the) (case|judgment|document) about|facts of (this|the) (case|judgment)|parties|key (issues|holdings|findings)|main (points|reasons)|chronology|timeline|final order|outcome|outcomes|result|results|decision|decisions)\b/i.test(
    question,
  );
}

/** Detects multi-document comparison or synthesis requests across selected judgments. */
export function isScopedComparisonQuestion(question: string): boolean {
  return /\b(compar(e|ing|ison)|similar(ity|ities)?|differ(ence|ences|ent)?|contrast|common|versus|vs\.?|both (cases|judgments|selected)|selected (cases|judgments)|all (selected )?(cases|judgments)|each (case|judgment))\b/i.test(
    question,
  );
}

/** True when a scoped query asks for an overview or comparison of the selected judgments. */
export function needsBroadScopedCoverage(question: string): boolean {
  return isScopedOverviewQuestion(question) || isScopedComparisonQuestion(question);
}

/** Interleaves items round-robin by documentId so every represented case receives fair slots. */
export function interleaveByDocument<T extends { documentId: string }>(
  items: T[],
  limit: number,
  documentOrder?: string[],
): T[] {
  const buckets = new Map<string, T[]>();
  if (documentOrder) {
    for (const docId of documentOrder) buckets.set(docId, []);
  }
  for (const item of items) {
    const list = buckets.get(item.documentId);
    if (list) list.push(item);
    else buckets.set(item.documentId, [item]);
  }
  const queues = Array.from(buckets.values()).filter((q) => q.length > 0);
  const result: T[] = [];
  let cursor = 0;
  while (result.length < limit && queues.some((q) => cursor < q.length)) {
    for (const q of queues) {
      if (result.length >= limit) break;
      if (cursor < q.length) result.push(q[cursor]!);
    }
    cursor += 1;
  }
  return result;
}

/** Extracts meaningful search terms while dropping question and filler words. */
export function extractDistinctiveTerms(query: string): string[] {
  const tokens = query.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  const filtered = tokens.filter(
    (token) => !SEARCH_STOPWORDS.has(token) && (token.length >= 3 || /^\d{2,}$/.test(token)),
  );
  if (filtered.length > 0) {
    return Array.from(new Set(filtered)).slice(0, 12);
  }
  const fallback = tokens.filter((token) => token.length >= 3 || /^\d{2,}$/.test(token));
  return Array.from(new Set(fallback)).slice(0, 12);
}

/** Keeps semantically relevant passages above both an absolute and relative cosine floor. */
export function filterSemanticMatches<T extends { score: number }>(
  rows: T[],
  minAbsolute = MIN_DENSE_COSINE,
  relativeRatio = RELATIVE_DENSE_FLOOR,
): T[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  const topScore = sorted[0]?.score ?? 0;
  if (topScore < minAbsolute) return [];
  const cutoff = Math.max(minAbsolute, topScore * relativeRatio);
  return sorted.filter((row) => row.score >= cutoff);
}

function countMatchedTerms(text: string, terms: string[]): number {
  if (!text || terms.length === 0) return 0;
  const lowered = text.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (lowered.includes(term)) hits += 1;
  }
  return hits;
}

function filterSql(options: RetrievalOptions): Prisma.Sql {
  const statusCondition = options.documentIds?.length
    ? Prisma.sql`(d.status = 'PROCESSED' OR (d.status = 'ARCHIVED' AND d."processedAt" IS NOT NULL))`
    : Prisma.sql`d.status = 'PROCESSED'`;

  const conditions: Prisma.Sql[] = [
    Prisma.sql`d."ownerId" = ${options.userId}::uuid`,
    Prisma.sql`d."deletedAt" IS NULL`,
    statusCondition,
  ];
  if (options.scope === 'COMPARISON') {
    conditions.push(Prisma.sql`d.scope = 'COMPARISON'::"DocumentScope"`);
  } else if (options.scope !== 'ANY') {
    conditions.push(Prisma.sql`d.scope = 'LIBRARY'::"DocumentScope"`);
  }

  if (options.documentIds?.length) {
    conditions.push(Prisma.sql`d.id = ANY(${options.documentIds}::uuid[])`);
  }
  const f = options.filters;
  if (f?.court) {
    conditions.push(Prisma.sql`m.court ILIKE ${`%${f.court}%`}`);
  }
  if (f?.judge) {
    conditions.push(Prisma.sql`${f.judge} = ANY(m.judges)`);
  }
  if (f?.provision) {
    conditions.push(
      Prisma.sql`(EXISTS (SELECT 1 FROM unnest(COALESCE(m.sections, '{}')) s WHERE s ILIKE ${`%${f.provision}%`})
        OR EXISTS (SELECT 1 FROM unnest(COALESCE(m.acts, '{}')) a WHERE a ILIKE ${`%${f.provision}%`}))`,
    );
  }
  if (f?.decisionFrom) {
    conditions.push(Prisma.sql`m."decisionDate" >= ${f.decisionFrom}`);
  }
  if (f?.decisionTo) {
    conditions.push(Prisma.sql`m."decisionDate" <= ${f.decisionTo}`);
  }
  if (f?.tagNames?.length) {
    conditions.push(Prisma.sql`EXISTS (
      SELECT 1 FROM "DocumentTag" dt
      JOIN "Tag" t ON t.id = dt."tagId"
      WHERE dt."documentId" = d.id AND t.name = ANY(${f.tagNames}::text[])
    )`);
  }

  return Prisma.sql`${Prisma.join(conditions, ' AND ')}`;
}

function normalizeRow(row: RawChunkRow, extra: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    id: row.id,
    documentId: row.documentId,
    documentTitle: row.documentTitle,
    court: row.court,
    caseNumber: row.caseNumber,
    decisionDate: row.decisionDate ? row.decisionDate.toISOString() : null,
    pageNumber: row.pageNumber,
    paragraphNumber: row.paragraphIndex,
    text: row.text,
    score: Number(row.score ?? 0),
    chunkIndex: row.chunkIndex,
    rrfScore: 0,
    ...extra,
  };
}

const SELECT_COLUMNS = Prisma.sql`
  c.id, c."documentId", c."pageNumber", c."paragraphIndex", c."chunkIndex", c.text,
  d.title AS "documentTitle", m.court, m."caseNumber", m."decisionDate"
`;

const JOINS = Prisma.sql`
  JOIN "Document" d ON d.id = c."documentId"
  LEFT JOIN "DocumentMetadata" m ON m."documentId" = d.id
`;

export async function hybridRetrieve(options: RetrievalOptions): Promise<RetrievalResult> {
  const mode: RetrievalMode = options.mode ?? 'hybrid';
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const docCount = options.documentIds?.length ?? 0;
  const poolSize = Math.max(limit * 3, docCount > 1 ? docCount * 15 : 30);
  const query = options.query.trim();
  const notes: string[] = [];
  const where = filterSql(options);

  let dense: RetrievedChunk[] = [];
  let keyword: RetrievedChunk[] = [];
  let phrase: RetrievedChunk[] = [];
  let embeddingModel: string | null = null;
  let denseUsed = false;
  let keywordUsed = false;
  let phraseUsed = false;
  let devEmbedding = false;

  const distinctiveTerms = extractDistinctiveTerms(query);
  const keywordTsQuery = distinctiveTerms.join(' | ');

  if (query && mode !== 'keyword') {
    try {
      const embedding = await aiClient.embed([query], 'query');
      const vector = embedding.vectors[0];
      if (vector && vector.length === embedding.dimensions) {
        embeddingModel = embedding.model;
        devEmbedding = /deterministic-dev|(^|[-_])mock([-_]|$)/i.test(embedding.model);
        const vectorLiteral = `[${vector.map((v) => (Number.isFinite(v) ? v.toFixed(8) : '0')).join(',')}]`;
        const rows = await prisma.$queryRaw<RawChunkRow[]>(Prisma.sql`
          SELECT ${SELECT_COLUMNS},
                 1 - (c.embedding <=> ${vectorLiteral}::vector) AS score
          FROM "DocumentChunk" c
          ${JOINS}
          WHERE ${where}
            AND c.embedding IS NOT NULL
            AND c."embeddingModel" = ${embedding.model}
            AND c."embeddingDimensions" = ${embedding.dimensions}
          ORDER BY c.embedding <=> ${vectorLiteral}::vector
          LIMIT ${poolSize}
        `);
        const normalizedRows = rows.map((r) => normalizeRow(r));
        if (devEmbedding) {
          dense = normalizedRows;
        } else if (docCount > 1) {
          // Evaluate cosine relevance per selected document so one case cannot crowd out another.
          const byDoc = new Map<string, RetrievedChunk[]>();
          for (const row of normalizedRows) {
            const list = byDoc.get(row.documentId);
            if (list) list.push(row);
            else byDoc.set(row.documentId, [row]);
          }
          dense = Array.from(byDoc.values())
            .flatMap((docRows) => filterSemanticMatches(docRows))
            .sort((a, b) => b.score - a.score);
        } else {
          dense = filterSemanticMatches(normalizedRows);
        }
        denseUsed = dense.length > 0;
        if (rows.length === 0) {
          notes.push('No passages embedded with the currently configured model were found.');
        }
      }
    } catch (err) {
      logger.warn({ err }, 'Dense retrieval unavailable');
      notes.push(
        'Semantic (vector) retrieval is unavailable for this request. Results use keyword search only.',
      );
    }
  }

  if (query && mode !== 'semantic' && keywordTsQuery) {
    try {
      const rows = await prisma.$queryRaw<RawChunkRow[]>(Prisma.sql`
        SELECT ${SELECT_COLUMNS},
               ts_rank_cd(to_tsvector('english', c.text), to_tsquery('english', ${keywordTsQuery})) AS score
        FROM "DocumentChunk" c
        ${JOINS}
        CROSS JOIN to_tsquery('english', ${keywordTsQuery}) AS q
        WHERE ${where}
          AND to_tsvector('english', c.text) @@ q
        ORDER BY score DESC
        LIMIT ${poolSize}
      `);
      keyword = rows.map((r) => normalizeRow(r));
      keywordUsed = keyword.length > 0;
    } catch (err) {
      logger.warn({ err }, 'Keyword retrieval failed');
    }

    if (query.length >= 4 && query.length <= 100) {
      try {
        const rows = await prisma.$queryRaw<RawChunkRow[]>(Prisma.sql`
          SELECT ${SELECT_COLUMNS}, 1.0 AS score
          FROM "DocumentChunk" c
          ${JOINS}
          WHERE ${where} AND c.text ILIKE ${`%${query}%`}
          LIMIT ${poolSize}
        `);
        phrase = rows.map((r) => normalizeRow(r));
        phraseUsed = phrase.length > 0;
      } catch (err) {
        logger.warn({ err }, 'Phrase retrieval failed');
      }
    }
  }

  if (devEmbedding) {
    notes.push(
      'Development embeddings are deterministic hashes without semantic ranking. Keyword and phrase matches drive retrieval; configure a real embedding model for semantic search.',
    );
    if (keyword.length > 0 || phrase.length > 0) {
      dense = [];
    } else {
      notes.push('No keyword match was found, so hash-based development embeddings were used as a fallback.');
    }
  }

  // Prevent unrelated partial keyword matches in hybrid mode when semantic vectors are active.
  if (mode === 'hybrid' && !devEmbedding && keyword.length > 0) {
    const semanticIds = new Set(dense.map((r) => r.id));
    const phraseIds = new Set(phrase.map((r) => r.id));
    const requiredHits =
      distinctiveTerms.length <= 2
        ? distinctiveTerms.length
        : Math.max(3, Math.ceil(distinctiveTerms.length * 0.6));
    keyword = keyword.filter((row) => {
      if (semanticIds.has(row.id) || phraseIds.has(row.id)) return true;
      // If dense vector search returned nothing, avoid letting a single generic word match an unrelated case.
      if (dense.length === 0 && distinctiveTerms.length === 1 && embeddingModel !== null) {
        return /\d/.test(distinctiveTerms[0]!) || distinctiveTerms[0]!.length >= 7;
      }
      return countMatchedTerms(row.text, distinctiveTerms) >= requiredHits;
    });
  } else if (mode === 'keyword' && keyword.length > 0 && distinctiveTerms.length >= 2) {
    const minKeywordHits = Math.min(distinctiveTerms.length, 2);
    const multiHit = keyword.filter((row) => countMatchedTerms(row.text, distinctiveTerms) >= minKeywordHits);
    if (multiHit.length > 0) {
      keyword = multiHit;
    }
  }

  denseUsed = dense.length > 0;
  keywordUsed = keyword.length > 0;

  const fused = new Map<string, RetrievedChunk>();
  const merge = (
    rows: RetrievedChunk[],
    key: 'denseRank' | 'keywordRank' | 'phraseRank',
    weight: number,
  ) => {
    rows.forEach((row, index) => {
      const rank = index + 1;
      const existing = fused.get(row.id);
      const semanticBoost = key === 'denseRank' && !devEmbedding ? Math.max(0, row.score) * 0.04 : 0;
      const delta = weight / (RRF_K + rank) + semanticBoost;
      if (existing) {
        existing[key] = rank;
        existing.rrfScore += delta;
      } else {
        fused.set(row.id, { ...row, [key]: rank, rrfScore: delta });
      }
    });
  };

  merge(dense, 'denseRank', devEmbedding ? 1 : 1.6);
  merge(keyword, 'keywordRank', 0.7);
  merge(phrase, 'phraseRank', 1.2);

  const allowBroadSampling = Boolean(
    options.allowBroadDocumentSampling ?? options.fallbackToDocumentPassages,
  );
  const shouldBackfillScoped =
    allowBroadSampling && Boolean(options.documentIds?.length) && fused.size < Math.min(limit, 8);
  if (shouldBackfillScoped) {
    try {
      const fallbackRows = await fallbackDocumentPassages(where, limit);
      fallbackRows.forEach((row, index) => {
        if (!fused.has(row.id)) {
          fused.set(row.id, { ...row, rrfScore: 0.35 / (RRF_K + index + 1) });
        }
      });
    } catch (err) {
      logger.warn({ err }, 'Fallback passage sampling failed');
    }
  }

  const sorted = Array.from(fused.values()).sort((a, b) => b.rrfScore - a.rrfScore);
  const selected =
    docCount > 1 ? interleaveByDocument(sorted, limit, options.documentIds) : sorted.slice(0, limit);
  const chunks = selected.map((chunk) => ({ ...chunk, score: Number(chunk.rrfScore.toFixed(6)) }));

  return { chunks, notes, denseUsed, keywordUsed, phraseUsed, embeddingModel, mode };
}

/**
 * Retrieves balanced evidence across every selected document for multi-case
 * overview, similarity, or comparison questions.
 */
export async function retrieveBalancedScopedChunks(options: {
  userId: string;
  query: string;
  documentIds: string[];
  limit: number;
}): Promise<RetrievalResult> {
  const { userId, query, documentIds, limit } = options;
  const retrieval = await hybridRetrieve({
    userId,
    query,
    documentIds,
    limit,
    allowBroadDocumentSampling: false,
  });

  const perDocLimit = Math.max(3, Math.ceil(limit / Math.max(1, documentIds.length)));
  const sampledByDoc = await Promise.all(
    documentIds.map((docId) => sampleDocumentEvidence(userId, docId, perDocLimit)),
  );

  const byDoc = new Map<string, RetrievedChunk[]>();
  for (const docId of documentIds) byDoc.set(docId, []);
  const seenIds = new Set<string>();

  for (const chunk of retrieval.chunks) {
    if (seenIds.has(chunk.id)) continue;
    seenIds.add(chunk.id);
    const list = byDoc.get(chunk.documentId) ?? [];
    if (list.length < perDocLimit) {
      list.push(chunk);
      byDoc.set(chunk.documentId, list);
    }
  }

  sampledByDoc.forEach((samples, index) => {
    const docId = documentIds[index]!;
    const list = byDoc.get(docId) ?? [];
    for (const sample of samples) {
      if (list.length >= perDocLimit) break;
      if (seenIds.has(sample.id)) continue;
      seenIds.add(sample.id);
      list.push({
        ...sample,
        score: 0.01,
        rrfScore: 0.01,
      });
    }
    byDoc.set(docId, list);
  });

  const orderedPerDoc = Array.from(byDoc.values()).flat();
  const chunks = interleaveByDocument(orderedPerDoc, limit, documentIds);

  return {
    ...retrieval,
    chunks,
  };
}

/**
 * Samples opening, evenly spaced middle, and concluding passages from owned
 * processed judgments when conversational queries need broader document context.
 */
async function fallbackDocumentPassages(where: Prisma.Sql, targetCount: number): Promise<RetrievedChunk[]> {
  const rows = await prisma.$queryRaw<RawChunkRow[]>(Prisma.sql`
    WITH ranked AS (
      SELECT ${SELECT_COLUMNS},
             0.35 AS score,
             d."createdAt" AS "docCreatedAt",
             ROW_NUMBER() OVER (PARTITION BY c."documentId" ORDER BY c."chunkIndex" ASC) AS rn_asc,
             ROW_NUMBER() OVER (PARTITION BY c."documentId" ORDER BY c."chunkIndex" DESC) AS rn_desc,
             COUNT(*) OVER (PARTITION BY c."documentId") AS doc_chunks
      FROM "DocumentChunk" c
      ${JOINS}
      WHERE ${where}
    )
    SELECT id, "documentId", "pageNumber", "paragraphIndex", "chunkIndex", text,
           "documentTitle", court, "caseNumber", "decisionDate", score
    FROM ranked
    WHERE rn_asc <= 3
       OR rn_desc <= 4
       OR MOD(rn_asc, GREATEST(1, (doc_chunks / 6)::int)) = 0
    ORDER BY CASE WHEN rn_desc <= 4 THEN 0 WHEN rn_asc <= 3 THEN 1 ELSE 2 END,
             "docCreatedAt" DESC, "chunkIndex" ASC
    LIMIT ${targetCount}
  `);
  return rows.map((row) => normalizeRow(row));
}

/**
 * Appends immediate next-chunk neighbors on the same document page for top
 * retrieved chunks so arguments split across chunk boundaries remain coherent.
 */
export async function enrichContextNeighbors(
  userId: string,
  chunks: RetrievedChunk[],
  maxTotalChunks: number,
): Promise<RetrievedChunk[]> {
  if (chunks.length === 0 || chunks.length >= maxTotalChunks) return chunks;

  const existingIds = new Set(chunks.map((c) => c.id));
  const targets = chunks.slice(0, 3);
  const pairs = targets.map((c) => ({
    documentId: c.documentId,
    pageNumber: c.pageNumber,
    chunkIndex: c.chunkIndex + 1,
  }));

  try {
    const neighborRows = await prisma.documentChunk.findMany({
      where: {
        OR: pairs.map((p) => ({
          documentId: p.documentId,
          pageNumber: p.pageNumber,
          chunkIndex: p.chunkIndex,
        })),
        document: { ownerId: userId, deletedAt: null },
      },
      include: {
        document: {
          select: {
            title: true,
            metadata: { select: { court: true, caseNumber: true, decisionDate: true } },
          },
        },
      },
    });

    const expanded = [...chunks];
    for (const row of neighborRows) {
      if (expanded.length >= maxTotalChunks) break;
      if (existingIds.has(row.id)) continue;
      existingIds.add(row.id);
      expanded.push({
        id: row.id,
        documentId: row.documentId,
        documentTitle: row.document.title,
        court: row.document.metadata?.court ?? null,
        caseNumber: row.document.metadata?.caseNumber ?? null,
        decisionDate: row.document.metadata?.decisionDate
          ? row.document.metadata.decisionDate.toISOString()
          : null,
        pageNumber: row.pageNumber,
        paragraphNumber: row.paragraphIndex,
        text: row.text,
        score: 0.001,
        chunkIndex: row.chunkIndex,
        rrfScore: 0.001,
      });
    }
    return expanded;
  } catch (err) {
    logger.warn({ err }, 'Neighbor context enrichment failed');
    return chunks;
  }
}

export async function assertOwnedDocuments(
  userId: string,
  documentIds: string[],
): Promise<Array<{ id: string; title: string; status: string; processedAt: Date | null }>> {
  if (documentIds.length === 0) return [];
  const docs = await prisma.document.findMany({
    where: { id: { in: documentIds }, ownerId: userId, deletedAt: null },
    select: { id: true, title: true, status: true, processedAt: true },
  });
  if (docs.length !== documentIds.length) {
    const found = new Set(docs.map((d) => d.id));
    const missing = documentIds.filter((id) => !found.has(id));
    throw new NotFoundError(`${missing.length} selected document(s) were not found in your library`);
  }
  return docs;
}

export async function assertOwnedLibraryDocuments(
  userId: string,
  documentIds: string[],
): Promise<Array<{ id: string; title: string; status: string; processedAt: Date | null }>> {
  if (documentIds.length === 0) return [];
  const docs = await prisma.document.findMany({
    where: { id: { in: documentIds }, ownerId: userId, scope: 'LIBRARY', deletedAt: null },
    select: { id: true, title: true, status: true, processedAt: true },
  });
  if (docs.length !== documentIds.length) {
    const found = new Set(docs.map((d) => d.id));
    const missing = documentIds.filter((id) => !found.has(id));
    throw new NotFoundError(`${missing.length} selected document(s) were not found in your library`);
  }
  return docs;
}

async function loadOrderedEvidence(
  userId: string,
  documentId: string,
): Promise<Array<EvidenceChunk & { chunkIndex: number }>> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, ownerId: userId, deletedAt: null },
    select: { id: true, title: true },
  });
  if (!document) throw new NotFoundError('Document');

  const meta = await prisma.documentMetadata.findUnique({ where: { documentId } });
  const chunks = await prisma.documentChunk.findMany({
    where: { documentId },
    orderBy: { chunkIndex: 'asc' },
    select: {
      id: true,
      documentId: true,
      pageNumber: true,
      paragraphIndex: true,
      chunkIndex: true,
      text: true,
    },
  });
  return chunks.map((c) => ({
    id: c.id,
    documentId: c.documentId,
    documentTitle: document.title,
    court: meta?.court ?? null,
    caseNumber: meta?.caseNumber ?? null,
    decisionDate: meta?.decisionDate ? meta.decisionDate.toISOString() : null,
    pageNumber: c.pageNumber,
    paragraphNumber: c.paragraphIndex,
    text: c.text,
    score: 1,
    chunkIndex: c.chunkIndex,
  }));
}

/**
 * Deterministic, evenly spaced evidence sampling for whole-document analysis
 * (summaries, entity extraction). It never invents content.
 */
export async function sampleDocumentEvidence(
  userId: string,
  documentId: string,
  maxChunks = 40,
): Promise<Array<EvidenceChunk & { chunkIndex: number }>> {
  const chunks = await loadOrderedEvidence(userId, documentId);
  if (chunks.length <= maxChunks) return chunks;
  if (maxChunks <= 1) return [chunks[0]!];

  const selected: Array<EvidenceChunk & { chunkIndex: number }> = [];
  for (let i = 0; i < maxChunks; i++) {
    const idx = Math.min(
      chunks.length - 1,
      Math.round((i * (chunks.length - 1)) / (maxChunks - 1)),
    );
    selected.push(chunks[idx]!);
  }
  return selected;
}

/**
 * Sequential ordered evidence loader for page-complete chronology extraction.
 */
export async function listAllDocumentEvidence(
  userId: string,
  documentId: string,
  maxChunks = 800,
): Promise<Array<EvidenceChunk & { chunkIndex: number }>> {
  const chunks = await loadOrderedEvidence(userId, documentId);
  return chunks.length <= maxChunks ? chunks : chunks.slice(0, maxChunks);
}

export async function getDocumentEvidenceForSearch(
  userId: string,
  documentIds: string[],
  maxPerDocument = 40,
): Promise<Record<string, Array<EvidenceChunk & { chunkIndex: number }>>> {
  const result: Record<string, Array<EvidenceChunk & { chunkIndex: number }>> = {};
  for (const id of documentIds) {
    result[id] = await sampleDocumentEvidence(userId, id, maxPerDocument);
  }
  return result;
}
