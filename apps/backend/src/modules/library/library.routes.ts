import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler } from '../../utils/http';
import { validate } from '../../middleware/validate';
import { authenticate, can, currentUser, requireVerified } from '../../middleware/auth';
import { auditFromRequest } from '../../services/audit.service';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors';

export const collectionsRouter = Router();
collectionsRouter.use(authenticate, requireVerified);

const collectionBody = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
});

collectionsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const items = await prisma.collection.findMany({
      where: { ownerId: user.id },
      include: {
        _count: {
          select: {
            documents: { where: { document: { deletedAt: null, scope: 'LIBRARY' } } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
    res.json({
      items: items.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        documentCount: c._count.documents,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })),
    });
  }),
);

collectionsRouter.post(
  '/',
  can('documents:write'),
  validate(collectionBody),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const existing = await prisma.collection.findUnique({
      where: { ownerId_name: { ownerId: user.id, name: req.body.name } },
    });
    if (existing) throw new ConflictError('A collection with this name already exists');
    const collection = await prisma.collection.create({
      data: { ownerId: user.id, name: req.body.name, description: req.body.description },
    });
    await auditFromRequest(req, 'collection.created', 'Collection', collection.id);
    res.status(201).json(collection);
  }),
);

collectionsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const collection = await prisma.collection.findFirst({
      where: { id: req.params.id, ownerId: user.id },
      include: {
        documents: {
          where: { document: { deletedAt: null, scope: 'LIBRARY' } },
          include: {
            document: { select: { id: true, title: true, status: true, pageCount: true, uploadedAt: true } },
          },
          orderBy: { addedAt: 'desc' },
        },
      },
    });
    if (!collection) throw new NotFoundError('Collection');
    res.json({
      id: collection.id,
      name: collection.name,
      description: collection.description,
      createdAt: collection.createdAt,
      documents: collection.documents.map((d) => d.document),
    });
  }),
);

collectionsRouter.patch(
  '/:id',
  can('documents:write'),
  validate(collectionBody.partial()),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const collection = await prisma.collection.findFirst({ where: { id: req.params.id, ownerId: user.id } });
    if (!collection) throw new NotFoundError('Collection');
    const updated = await prisma.collection.update({
      where: { id: collection.id },
      data: {
        ...(req.body.name ? { name: req.body.name } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
      },
    });
    await auditFromRequest(req, 'collection.updated', 'Collection', collection.id);
    res.json(updated);
  }),
);

collectionsRouter.delete(
  '/:id',
  can('documents:delete'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const collection = await prisma.collection.findFirst({ where: { id: req.params.id, ownerId: user.id } });
    if (!collection) throw new NotFoundError('Collection');
    await prisma.collection.delete({ where: { id: collection.id } });
    await auditFromRequest(req, 'collection.deleted', 'Collection', collection.id);
    res.status(204).end();
  }),
);

collectionsRouter.post(
  '/:id/documents',
  can('documents:write'),
  validate(z.object({ documentIds: z.array(z.string().uuid()).min(1).max(100) })),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const collection = await prisma.collection.findFirst({ where: { id: req.params.id, ownerId: user.id } });
    if (!collection) throw new NotFoundError('Collection');
    const owned = await prisma.document.count({
      where: { id: { in: req.body.documentIds }, ownerId: user.id, deletedAt: null, scope: 'LIBRARY' },
    });
    if (owned !== req.body.documentIds.length) throw new ValidationError('Some documents do not exist');
    await prisma.collectionDocument.createMany({
      data: req.body.documentIds.map((documentId: string) => ({ collectionId: collection.id, documentId })),
      skipDuplicates: true,
    });
    res.json({ added: req.body.documentIds.length });
  }),
);

collectionsRouter.delete(
  '/:id/documents/:documentId',
  can('documents:write'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const collection = await prisma.collection.findFirst({ where: { id: req.params.id, ownerId: user.id } });
    if (!collection) throw new NotFoundError('Collection');
    await prisma.collectionDocument.deleteMany({
      where: { collectionId: collection.id, documentId: req.params.documentId },
    });
    res.status(204).end();
  }),
);

export const tagsRouter = Router();
tagsRouter.use(authenticate, requireVerified);

const tagBody = z.object({
  name: z.string().trim().min(1).max(60),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

tagsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const items = await prisma.tag.findMany({
      where: { ownerId: user.id },
      include: {
        _count: {
          select: {
            documents: { where: { document: { deletedAt: null, scope: 'LIBRARY' } } },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    res.json({
      items: items.map((t) => ({ id: t.id, name: t.name, color: t.color, documentCount: t._count.documents })),
    });
  }),
);

tagsRouter.post(
  '/',
  validate(tagBody),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const tag = await prisma.tag.upsert({
      where: { ownerId_name: { ownerId: user.id, name: req.body.name } },
      create: { ownerId: user.id, name: req.body.name, color: req.body.color ?? '#2563eb' },
      update: { color: req.body.color ?? undefined },
    });
    res.status(201).json(tag);
  }),
);

tagsRouter.patch(
  '/:id',
  validate(tagBody.partial()),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const tag = await prisma.tag.findFirst({ where: { id: req.params.id, ownerId: user.id } });
    if (!tag) throw new NotFoundError('Tag');
    res.json(
      await prisma.tag.update({
        where: { id: tag.id },
        data: {
          ...(req.body.name ? { name: req.body.name } : {}),
          ...(req.body.color ? { color: req.body.color } : {}),
        },
      }),
    );
  }),
);

tagsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const tag = await prisma.tag.findFirst({ where: { id: req.params.id, ownerId: user.id } });
    if (!tag) throw new NotFoundError('Tag');
    await prisma.tag.delete({ where: { id: tag.id } });
    res.status(204).end();
  }),
);
