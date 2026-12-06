import { prisma } from '../../config/prisma';
import { NotFoundError, ValidationError } from '../../utils/errors';
import { assertOwnedLibraryDocuments } from '../../services/retrieval.service';

export async function listProjects(ownerId: string) {
  const projects = await prisma.researchProject.findMany({
    where: { ownerId },
    include: {
      _count: { select: { documents: true, notes: true, savedCitations: true } },
    },
    orderBy: { updatedAt: 'desc' },
  });
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    question: p.question,
    status: p.status,
    documentCount: p._count.documents,
    noteCount: p._count.notes,
    citationCount: p._count.savedCitations,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  }));
}

export async function getOwnedProject(ownerId: string, projectId: string) {
  const project = await prisma.researchProject.findFirst({ where: { id: projectId, ownerId } });
  if (!project) throw new NotFoundError('Research project');
  return project;
}

export async function createProject(
  ownerId: string,
  input: { name: string; description?: string; question?: string },
) {
  return prisma.researchProject.create({
    data: {
      ownerId,
      name: input.name.slice(0, 200),
      description: input.description?.slice(0, 2000),
      question: input.question?.slice(0, 2000),
    },
  });
}

export async function updateProject(
  ownerId: string,
  projectId: string,
  input: { name?: string; description?: string; question?: string; status?: 'ACTIVE' | 'ARCHIVED' | 'COMPLETED' },
) {
  await getOwnedProject(ownerId, projectId);
  return prisma.researchProject.update({
    where: { id: projectId },
    data: {
      ...(input.name ? { name: input.name.slice(0, 200) } : {}),
      ...(input.description !== undefined ? { description: input.description.slice(0, 2000) } : {}),
      ...(input.question !== undefined ? { question: input.question.slice(0, 2000) } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
  });
}

export async function deleteProject(ownerId: string, projectId: string) {
  await getOwnedProject(ownerId, projectId);
  await prisma.researchProject.delete({ where: { id: projectId } });
}

export async function getProjectDetail(ownerId: string, projectId: string) {
  const project = await prisma.researchProject.findFirst({
    where: { id: projectId, ownerId },
    include: {
      documents: {
        include: {
          document: {
            include: {
              metadata: { select: { court: true, caseNumber: true, decisionDate: true } },
            },
          },
        },
        orderBy: { addedAt: 'desc' },
      },
      notes: { orderBy: { updatedAt: 'desc' } },
      savedCitations: {
        orderBy: { createdAt: 'desc' },
        include: {
          document: { select: { id: true, title: true } },
        },
      },
    },
  });
  if (!project) throw new NotFoundError('Research project');

  return {
    id: project.id,
    name: project.name,
    description: project.description,
    question: project.question,
    status: project.status,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    documents: project.documents.map((d) => ({
      id: d.document.id,
      title: d.document.title,
      status: d.document.status,
      pageCount: d.document.pageCount,
      court: d.document.metadata?.court ?? null,
      caseNumber: d.document.metadata?.caseNumber ?? null,
      decisionDate: d.document.metadata?.decisionDate ?? null,
    })),
    notes: project.notes,
    citations: project.savedCitations.map((c) => ({
      id: c.id,
      documentId: c.documentId,
      documentTitle: c.document.title,
      chunkId: c.chunkId,
      pageNumber: c.pageNumber,
      paragraphNumber: c.paragraphNumber,
      excerpt: c.excerpt,
      note: c.note,
      createdAt: c.createdAt,
    })),
  };
}

export async function addProjectDocuments(ownerId: string, projectId: string, documentIds: string[]) {
  await getOwnedProject(ownerId, projectId);
  await assertOwnedLibraryDocuments(ownerId, documentIds);
  await prisma.researchProjectDocument.createMany({
    data: documentIds.map((documentId) => ({ projectId, documentId })),
    skipDuplicates: true,
  });
  await prisma.researchProject.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
  return { added: documentIds.length };
}

export async function removeProjectDocument(ownerId: string, projectId: string, documentId: string) {
  await getOwnedProject(ownerId, projectId);
  await prisma.researchProjectDocument.deleteMany({ where: { projectId, documentId } });
}

export async function listNotes(ownerId: string, projectId?: string) {
  if (projectId) await getOwnedProject(ownerId, projectId);
  return prisma.researchNote.findMany({
    where: { ownerId, ...(projectId ? { projectId } : {}) },
    orderBy: { updatedAt: 'desc' },
    include: { project: { select: { id: true, name: true } } },
  });
}

export async function createNote(
  ownerId: string,
  input: { title: string; content: string; projectId?: string },
) {
  if (input.projectId) await getOwnedProject(ownerId, input.projectId);
  const note = await prisma.researchNote.create({
    data: {
      ownerId,
      projectId: input.projectId ?? null,
      title: input.title.slice(0, 300),
      content: input.content,
    },
  });
  if (input.projectId) {
    await prisma.researchProject.update({ where: { id: input.projectId }, data: { updatedAt: new Date() } });
  }
  return note;
}

export async function updateNote(
  ownerId: string,
  noteId: string,
  input: { title?: string; content?: string; projectId?: string | null },
) {
  const note = await prisma.researchNote.findFirst({ where: { id: noteId, ownerId } });
  if (!note) throw new NotFoundError('Research note');
  if (input.projectId) await getOwnedProject(ownerId, input.projectId);
  return prisma.researchNote.update({
    where: { id: noteId },
    data: {
      ...(input.title ? { title: input.title.slice(0, 300) } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    },
  });
}

export async function deleteNote(ownerId: string, noteId: string) {
  const note = await prisma.researchNote.findFirst({ where: { id: noteId, ownerId } });
  if (!note) throw new NotFoundError('Research note');
  await prisma.researchNote.delete({ where: { id: noteId } });
}

export async function listCitations(ownerId: string, projectId?: string) {
  if (projectId) await getOwnedProject(ownerId, projectId);
  const rows = await prisma.savedCitation.findMany({
    where: { ownerId, ...(projectId ? { projectId } : {}) },
    orderBy: { createdAt: 'desc' },
    include: {
      document: { select: { id: true, title: true, metadata: { select: { court: true, caseNumber: true } } } },
      project: { select: { id: true, name: true } },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    documentId: c.documentId,
    documentTitle: c.document.title,
    court: c.document.metadata?.court ?? null,
    caseNumber: c.document.metadata?.caseNumber ?? null,
    chunkId: c.chunkId,
    pageNumber: c.pageNumber,
    paragraphNumber: c.paragraphNumber,
    excerpt: c.excerpt,
    note: c.note,
    projectId: c.projectId,
    projectName: c.project?.name ?? null,
    createdAt: c.createdAt,
  }));
}

/**
 * Saves a citation using values verified against the database. The client may
 * not supply page numbers or excerpts; those always come from the stored chunk.
 */
export async function saveCitation(
  ownerId: string,
  input: { chunkId: string; projectId?: string; note?: string },
) {
  if (input.projectId) await getOwnedProject(ownerId, input.projectId);
  const chunk = await prisma.documentChunk.findFirst({
    where: { id: input.chunkId, document: { ownerId, deletedAt: null } },
    include: { document: { select: { id: true } } },
  });
  if (!chunk) throw new ValidationError('The cited passage could not be found in your library');

  const existing = await prisma.savedCitation.findFirst({
    where: { ownerId, chunkId: chunk.id, projectId: input.projectId ?? null },
  });
  if (existing) return existing;

  const citation = await prisma.savedCitation.create({
    data: {
      ownerId,
      projectId: input.projectId ?? null,
      documentId: chunk.documentId,
      chunkId: chunk.id,
      pageNumber: chunk.pageNumber,
      paragraphNumber: chunk.paragraphIndex,
      excerpt: chunk.text.slice(0, 1200),
      note: input.note?.slice(0, 2000),
    },
  });
  if (input.projectId) {
    await prisma.researchProject.update({ where: { id: input.projectId }, data: { updatedAt: new Date() } });
  }
  return citation;
}

export async function deleteCitation(ownerId: string, citationId: string) {
  const citation = await prisma.savedCitation.findFirst({ where: { id: citationId, ownerId } });
  if (!citation) throw new NotFoundError('Citation');
  await prisma.savedCitation.delete({ where: { id: citationId } });
}
