import { prisma } from '../../config/prisma';
import { ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { assertOwnedLibraryDocuments } from '../../services/retrieval.service';
import { assertProjectAccess, hasMinimumProjectRole } from './share.service';

export async function listProjects(userId: string) {
  const projects = await prisma.researchProject.findMany({
    where: {
      OR: [{ ownerId: userId }, { members: { some: { userId } } }],
    },
    include: {
      owner: { select: { id: true, fullName: true } },
      members: {
        where: { userId },
        select: { role: true },
        take: 1,
      },
      _count: { select: { documents: true, notes: true, savedCitations: true, members: true } },
    },
    orderBy: { updatedAt: 'desc' },
  });
  return projects.map((p) => {
    const myRole = p.ownerId === userId ? 'OWNER' : p.members[0]?.role ?? 'VIEWER';
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      question: p.question,
      status: p.status,
      documentCount: p._count.documents,
      noteCount: p._count.notes,
      citationCount: p._count.savedCitations,
      memberCount: p._count.members,
      publicAccess: p.publicAccess,
      myRole,
      ownerName: p.owner.fullName,
      isOwner: p.ownerId === userId,
      isShared: p._count.members > 0 || p.publicAccess !== 'DISABLED',
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  });
}

export async function getOwnedProject(ownerId: string, projectId: string) {
  const { project } = await assertProjectAccess(ownerId, projectId, 'OWNER');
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
  userId: string,
  projectId: string,
  input: { name?: string; description?: string; question?: string; status?: 'ACTIVE' | 'ARCHIVED' | 'COMPLETED' },
) {
  await assertProjectAccess(userId, projectId, 'EDITOR');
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

export async function getProjectDetail(userId: string, projectId: string) {
  const { role } = await assertProjectAccess(userId, projectId, 'VIEWER');
  const project = await prisma.researchProject.findUnique({
    where: { id: projectId },
    include: {
      owner: { select: { id: true, fullName: true, email: true } },
      _count: { select: { members: true, comments: true } },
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
    myRole: role,
    isOwner: project.ownerId === userId,
    owner: project.owner,
    publicAccess: project.publicAccess,
    memberCount: project._count.members,
    commentCount: project._count.comments,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    documents: project.documents
      .filter((d) => !d.document.deletedAt)
      .map((d) => ({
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

export async function addProjectDocuments(userId: string, projectId: string, documentIds: string[]) {
  await assertProjectAccess(userId, projectId, 'EDITOR');
  await assertOwnedLibraryDocuments(userId, documentIds);
  await prisma.researchProjectDocument.createMany({
    data: documentIds.map((documentId) => ({ projectId, documentId })),
    skipDuplicates: true,
  });
  await prisma.researchProject.update({ where: { id: projectId }, data: { updatedAt: new Date() } });
  return { added: documentIds.length };
}

export async function removeProjectDocument(userId: string, projectId: string, documentId: string) {
  await assertProjectAccess(userId, projectId, 'EDITOR');
  await prisma.researchProjectDocument.deleteMany({ where: { projectId, documentId } });
}

export async function listNotes(userId: string, projectId?: string) {
  if (projectId) {
    await assertProjectAccess(userId, projectId, 'VIEWER');
    return prisma.researchNote.findMany({
      where: { projectId },
      orderBy: { updatedAt: 'desc' },
      include: { project: { select: { id: true, name: true } } },
    });
  }
  return prisma.researchNote.findMany({
    where: { ownerId: userId },
    orderBy: { updatedAt: 'desc' },
    include: { project: { select: { id: true, name: true } } },
  });
}

export async function createNote(
  userId: string,
  input: { title: string; content: string; projectId?: string },
) {
  if (input.projectId) await assertProjectAccess(userId, input.projectId, 'EDITOR');
  const note = await prisma.researchNote.create({
    data: {
      ownerId: userId,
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
  userId: string,
  noteId: string,
  input: { title?: string; content?: string; projectId?: string | null },
) {
  const note = await prisma.researchNote.findUnique({ where: { id: noteId } });
  if (!note) throw new NotFoundError('Research note');

  if (note.ownerId !== userId) {
    if (!note.projectId) throw new NotFoundError('Research note');
    const { role } = await assertProjectAccess(userId, note.projectId, 'VIEWER');
    if (!hasMinimumProjectRole(role, 'EDITOR')) {
      throw new ForbiddenError('You do not have permission to edit project notes');
    }
  }
  if (input.projectId) await assertProjectAccess(userId, input.projectId, 'EDITOR');

  return prisma.researchNote.update({
    where: { id: noteId },
    data: {
      ...(input.title ? { title: input.title.slice(0, 300) } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    },
  });
}

export async function deleteNote(userId: string, noteId: string) {
  const note = await prisma.researchNote.findUnique({ where: { id: noteId } });
  if (!note) throw new NotFoundError('Research note');

  if (note.ownerId !== userId) {
    if (!note.projectId) throw new NotFoundError('Research note');
    const { role } = await assertProjectAccess(userId, note.projectId, 'VIEWER');
    if (!hasMinimumProjectRole(role, 'EDITOR')) {
      throw new ForbiddenError('You do not have permission to delete project notes');
    }
  }
  await prisma.researchNote.delete({ where: { id: noteId } });
}

export async function listCitations(userId: string, projectId?: string) {
  if (projectId) await assertProjectAccess(userId, projectId, 'VIEWER');
  const rows = await prisma.savedCitation.findMany({
    where: projectId ? { projectId } : { ownerId: userId },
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
  userId: string,
  input: { chunkId: string; projectId?: string; note?: string },
) {
  if (input.projectId) await assertProjectAccess(userId, input.projectId, 'EDITOR');
  const chunk = await prisma.documentChunk.findFirst({
    where: {
      id: input.chunkId,
      document: {
        deletedAt: null,
        ...(input.projectId
          ? {
              OR: [
                { ownerId: userId },
                { researchProjectLinks: { some: { projectId: input.projectId } } },
              ],
            }
          : { ownerId: userId }),
      },
    },
    include: { document: { select: { id: true } } },
  });
  if (!chunk) throw new ValidationError('The cited passage could not be found in your library');

  const existing = await prisma.savedCitation.findFirst({
    where: { chunkId: chunk.id, projectId: input.projectId ?? null, ...(input.projectId ? {} : { ownerId: userId }) },
  });
  if (existing) return existing;

  const citation = await prisma.savedCitation.create({
    data: {
      ownerId: userId,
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

export async function deleteCitation(userId: string, citationId: string) {
  const citation = await prisma.savedCitation.findUnique({ where: { id: citationId } });
  if (!citation) throw new NotFoundError('Citation');

  if (citation.ownerId !== userId) {
    if (!citation.projectId) throw new NotFoundError('Citation');
    const { role } = await assertProjectAccess(userId, citation.projectId, 'VIEWER');
    if (!hasMinimumProjectRole(role, 'EDITOR')) {
      throw new ForbiddenError('You do not have permission to delete project citations');
    }
  }
  await prisma.savedCitation.delete({ where: { id: citationId } });
}
