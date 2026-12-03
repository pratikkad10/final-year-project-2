import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import type { Response } from 'express';
import { prisma } from '../../config/prisma';
import { NotFoundError } from '../../utils/errors';

export interface ReportData {
  project: {
    id: string;
    name: string;
    question: string | null;
    description: string | null;
    createdAt: Date;
  };
  documents: Array<{
    id: string;
    title: string;
    court: string | null;
    caseNumber: string | null;
    decisionDate: Date | null;
    pageCount: number;
  }>;
  citations: Array<{
    id: string;
    documentTitle: string;
    court: string | null;
    pageNumber: number | null;
    paragraphNumber: number | null;
    excerpt: string;
    note: string | null;
  }>;
  notes: Array<{ id: string; title: string; content: string; updatedAt: Date }>;
  generatedAt: Date;
  executiveSummary: string;
}

export async function buildReportData(userId: string, projectId: string): Promise<ReportData> {
  const project = await prisma.researchProject.findFirst({
    where: { id: projectId, ownerId: userId },
    include: {
      documents: {
        include: { document: { include: { metadata: true } } },
        orderBy: { addedAt: 'asc' },
      },
      savedCitations: {
        include: { document: { include: { metadata: true } } },
        orderBy: { createdAt: 'asc' },
      },
      notes: { orderBy: { updatedAt: 'asc' } },
    },
  });
  if (!project) throw new NotFoundError('Research project');

  const citedTitles = Array.from(new Set(project.savedCitations.map((c) => c.document.title)));
  const executiveSummary =
    project.description?.trim() ||
    `This report consolidates ${project.documents.length} judgment(s), ${project.savedCitations.length} verified citation(s) and ${project.notes.length} research note(s)` +
      (citedTitles.length ? ` relating to ${citedTitles.slice(0, 5).join('; ')}.` : '.');

  return {
    project: {
      id: project.id,
      name: project.name,
      question: project.question,
      description: project.description,
      createdAt: project.createdAt,
    },
    documents: project.documents.map((d) => ({
      id: d.document.id,
      title: d.document.title,
      court: d.document.metadata?.court ?? null,
      caseNumber: d.document.metadata?.caseNumber ?? null,
      decisionDate: d.document.metadata?.decisionDate ?? null,
      pageCount: d.document.pageCount,
    })),
    citations: project.savedCitations.map((c) => ({
      id: c.id,
      documentTitle: c.document.title,
      court: c.document.metadata?.court ?? null,
      pageNumber: c.pageNumber,
      paragraphNumber: c.paragraphNumber,
      excerpt: c.excerpt,
      note: c.note,
    })),
    notes: project.notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      updatedAt: n.updatedAt,
    })),
    generatedAt: new Date(),
    executiveSummary,
  };
}

function formatDate(date: Date | null | undefined): string {
  if (!date) return 'Not recorded';
  return new Date(date).toISOString().slice(0, 10);
}

export function streamPdfReport(res: Response, data: ReportData, safeName: string) {
  const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: data.project.name } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
  doc.pipe(res);

  doc.fontSize(20).fillColor('#111827').text(data.project.name, { align: 'left' });
  doc.moveDown(0.2);
  doc.fontSize(10).fillColor('#6b7280').text(`Legal Research Report · Generated ${data.generatedAt.toUTCString()}`);
  doc.moveDown(1);

  doc.fontSize(13).fillColor('#111827').text('Research question');
  doc.fontSize(10).fillColor('#374151').text(data.project.question || 'No research question was recorded.');
  doc.moveDown(0.8);

  doc.fontSize(13).fillColor('#111827').text('Executive summary');
  doc.fontSize(10).fillColor('#374151').text(data.executiveSummary, { align: 'left' });
  doc.moveDown(0.8);

  doc.fontSize(13).fillColor('#111827').text('Supporting judgments');
  if (data.documents.length === 0) {
    doc.fontSize(10).fillColor('#6b7280').text('No judgments were added to this project.');
  } else {
    data.documents.forEach((d, i) => {
      doc
        .fontSize(10)
        .fillColor('#111827')
        .text(`${i + 1}. ${d.title}`, { continued: false });
      doc
        .fontSize(9)
        .fillColor('#4b5563')
        .text(
          `${d.court ?? 'Court not recorded'} · ${d.caseNumber ?? 'Case number not recorded'} · Decided ${formatDate(
            d.decisionDate,
          )} · ${d.pageCount} pages`,
        );
      doc.moveDown(0.3);
    });
  }
  doc.moveDown(0.6);

  doc.fontSize(13).fillColor('#111827').text('Findings and research notes');
  if (data.notes.length === 0) {
    doc.fontSize(10).fillColor('#6b7280').text('No research notes were recorded.');
  } else {
    data.notes.forEach((n) => {
      doc.fontSize(10).fillColor('#111827').text(n.title);
      doc.fontSize(9.5).fillColor('#374151').text(n.content);
      doc.fontSize(8).fillColor('#9ca3af').text(`Updated ${formatDate(n.updatedAt)}`);
      doc.moveDown(0.5);
    });
  }
  doc.moveDown(0.6);

  doc.fontSize(13).fillColor('#111827').text('Verified citations');
  if (data.citations.length === 0) {
    doc.fontSize(10).fillColor('#6b7280').text('No citations were saved to this project.');
  } else {
    data.citations.forEach((c, i) => {
      doc
        .fontSize(9.5)
        .fillColor('#111827')
        .text(`[${i + 1}] ${c.documentTitle} — page ${c.pageNumber ?? 'n/a'}`);
      doc.fontSize(9).fillColor('#4b5563').text(
        `${c.court ?? 'Court not recorded'}${c.paragraphNumber ? ` · paragraph ${c.paragraphNumber}` : ''}`,
      );
      doc.fontSize(9).fillColor('#374151').text(`"${c.excerpt.replace(/\s+/g, ' ').slice(0, 600)}"`, {
        indent: 12,
      });
      if (c.note) doc.fontSize(9).fillColor('#4b5563').text(`Note: ${c.note}`, { indent: 12 });
      doc.moveDown(0.4);
    });
  }

  doc.moveDown(1);
  doc
    .fontSize(8)
    .fillColor('#9ca3af')
    .text(
      'Generated from stored document evidence. Citations reference verified passages from judgments in the research project. This report is a research aid, not legal advice.',
      { align: 'left' },
    );

  doc.end();
}

export async function docxReportBuffer(data: ReportData): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({ text: data.project.name, heading: HeadingLevel.TITLE }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Legal Research Report · Generated ${data.generatedAt.toUTCString()}`,
          color: '6b7280',
          size: 18,
        }),
      ],
    }),
    new Paragraph({ text: 'Research question', heading: HeadingLevel.HEADING_1 }),
    new Paragraph(data.project.question || 'No research question was recorded.'),
    new Paragraph({ text: 'Executive summary', heading: HeadingLevel.HEADING_1 }),
    new Paragraph(data.executiveSummary),
    new Paragraph({ text: 'Supporting judgments', heading: HeadingLevel.HEADING_1 }),
  ];

  if (data.documents.length === 0) {
    children.push(new Paragraph('No judgments were added to this project.'));
  } else {
    for (const d of data.documents) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: d.title, bold: true })],
        }),
        new Paragraph(
          `${d.court ?? 'Court not recorded'} · ${d.caseNumber ?? 'Case number not recorded'} · Decided ${formatDate(
            d.decisionDate,
          )} · ${d.pageCount} pages`,
        ),
      );
    }
  }

  children.push(new Paragraph({ text: 'Findings and research notes', heading: HeadingLevel.HEADING_1 }));
  if (data.notes.length === 0) {
    children.push(new Paragraph('No research notes were recorded.'));
  } else {
    for (const n of data.notes) {
      children.push(
        new Paragraph({ children: [new TextRun({ text: n.title, bold: true })] }),
        new Paragraph(n.content),
        new Paragraph({
          children: [new TextRun({ text: `Updated ${formatDate(n.updatedAt)}`, color: '9ca3af', size: 16 })],
        }),
      );
    }
  }

  children.push(new Paragraph({ text: 'Verified citations', heading: HeadingLevel.HEADING_1 }));
  if (data.citations.length === 0) {
    children.push(new Paragraph('No citations were saved to this project.'));
  } else {
    data.citations.forEach((c, index) => {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `[${index + 1}] ${c.documentTitle} — page ${c.pageNumber ?? 'n/a'}`,
              bold: true,
            }),
          ],
        }),
        new Paragraph({
          children: [
            new TextRun({
              text: `"${c.excerpt.replace(/\s+/g, ' ').slice(0, 800)}"`,
              italics: true,
            }),
          ],
        }),
        ...(c.note ? [new Paragraph({ children: [new TextRun({ text: `Note: ${c.note}` })] })] : []),
      );
    });
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.LEFT,
      children: [
        new TextRun({
          text: 'Generated from stored document evidence. This report is a research aid, not legal advice.',
          color: '9ca3af',
          size: 16,
        }),
      ],
    }),
  );

  const docx = new DocxDocument({ sections: [{ properties: {}, children }] });
  return Packer.toBuffer(docx);
}

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

export function csvReport(data: ReportData): string {
  const header = ['Citation', 'Document', 'Court', 'Page', 'Paragraph', 'Excerpt', 'Note'].join(',');
  const rows = data.citations.map((c, index) =>
    [
      csvCell(index + 1),
      csvCell(c.documentTitle),
      csvCell(c.court),
      csvCell(c.pageNumber),
      csvCell(c.paragraphNumber),
      csvCell(c.excerpt),
      csvCell(c.note),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export function reportFileName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'research-report';
}
