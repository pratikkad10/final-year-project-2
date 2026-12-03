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
  filters?: RetrievalFilters;
  limit?: number;
  mode?: RetrievalMode;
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

function filterSql(options: RetrievalOptions): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`d."ownerId" = ${options.userId}::uuid`,
    Prisma.sql`d."deletedAt" IS NULL`,
    Prisma.sql`d.status = 'PROCESSED'`,
  ];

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
  const poolSize = Math.max(limit * 3, 30);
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

  // websearch_to_tsquery ANDs every term, so a natural-language question only
  // matches a passage containing all of them. Ranking individual terms with OR
  // lets ts_rank_cd promote passages that match the distinctive words.
  const keywordTsQuery = Array.from(
    new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []),
  )
    .slice(0, 12)
    .join(' | ');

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
        dense = rows.map((r) => normalizeRow(r));
        denseUsed = dense.length > 0;
        if (dense.length === 0) {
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
  denseUsed = dense.length > 0;

  const fused = new Map<string, RetrievedChunk>();
  const merge = (rows: RetrievedChunk[], key: 'denseRank' | 'keywordRank' | 'phraseRank', weight: number) => {
    rows.forEach((row, index) => {
      const rank = index + 1;
      const existing = fused.get(row.id);
      if (existing) {
        existing[key] = rank;
        existing.rrfScore += weight / (RRF_K + rank);
      } else {
        fused.set(row.id, { ...row, [key]: rank, rrfScore: weight / (RRF_K + rank) });
      }
    });
  };

  merge(dense, 'denseRank', 1);
  merge(keyword, 'keywordRank', 1);
  merge(phrase, 'phraseRank', 1.5);

  const chunks = Array.from(fused.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit)
    .map((chunk) => ({ ...chunk, score: Number(chunk.rrfScore.toFixed(6)) }));

  return { chunks, notes, denseUsed, keywordUsed, phraseUsed, embeddingModel, mode };
}

export async function assertOwnedDocuments(
  userId: string,
  documentIds: string[],
): Promise<Array<{ id: string; title: string; status: string }>> {
  if (documentIds.length === 0) return [];
  const docs = await prisma.document.findMany({
    where: { id: { in: documentIds }, ownerId: userId, deletedAt: null },
    select: { id: true, title: true, status: true },
  });
  if (docs.length !== documentIds.length) {
    const found = new Set(docs.map((d) => d.id));
    const missing = documentIds.filter((id) => !found.has(id));
    throw new NotFoundError(`${missing.length} selected document(s) were not found in your library`);
  }
  return docs;
}

/**
 * Deterministic, evenly spaced evidence sampling for whole-document analysis
 * (summaries, entity extraction, timeline). It never invents content.
 */
export async function sampleDocumentEvidence(
  userId: string,
  documentId: string,
  maxChunks = 40,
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
  if (chunks.length === 0) return [];

  const step = Math.max(1, Math.floor(chunks.length / maxChunks));
  const selected = chunks.filter((_, i) => i % step === 0).slice(0, maxChunks);
  return selected.map((c) => ({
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
