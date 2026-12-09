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
import { assertProjectAccess } from '../research/share.service';

export interface ReportData {
  project: {
    id: string;
    name: string;
    status: string;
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
  precedents?: Array<{
    sourceDocumentTitle: string;
    citedCaseName: string;
    relationshipType: string;
    pageNumber: number | null;
  }>;
  timeline?: Array<{
    documentTitle: string;
    dateText: string | null;
    eventDate: Date | null;
    description: string;
    pageNumber: number | null;
  }>;
  generatedAt: Date;
  executiveSummary: string;
}

export async function buildReportData(userId: string, projectId: string): Promise<ReportData> {
  await assertProjectAccess(userId, projectId, 'VIEWER');
  const project = await prisma.researchProject.findUnique({
    where: { id: projectId },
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

  const docIds = project.documents.filter((d) => !d.document.deletedAt).map((d) => d.document.id);
  const docTitleMap = new Map(project.documents.map((d) => [d.document.id, d.document.title]));
  const [precedentRows, timelineRows] =
    docIds.length > 0
      ? await Promise.all([
          prisma.caseRelationship.findMany({
            where: { sourceDocumentId: { in: docIds } },
            include: { sourceDocument: { select: { title: true } } },
            orderBy: { createdAt: 'asc' },
            take: 60,
          }),
          prisma.legalTimelineEvent.findMany({
            where: { documentId: { in: docIds } },
            orderBy: [{ eventDate: 'asc' }, { pageNumber: 'asc' }],
            take: 80,
          }),
        ])
      : [[], []];

  const citedTitles = Array.from(new Set(project.savedCitations.map((c) => c.document.title)));
  const executiveSummary =
    project.description?.trim() ||
    `This report consolidates ${project.documents.length} judgment(s), ${project.savedCitations.length} verified citation(s) and ${project.notes.length} research note(s)` +
      (citedTitles.length ? ` relating to ${citedTitles.slice(0, 5).join('; ')}.` : '.');

  return {
    project: {
      id: project.id,
      name: project.name,
      status: project.status,
      question: project.question,
      description: project.description,
      createdAt: project.createdAt,
    },
    documents: project.documents
      .filter((d) => !d.document.deletedAt)
      .map((d) => ({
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
    precedents: precedentRows.map((p) => ({
      sourceDocumentTitle: p.sourceDocument.title,
      citedCaseName: p.citedCaseName,
      relationshipType: p.relationshipType,
      pageNumber: p.pageNumber,
    })),
    timeline: timelineRows.map((t) => ({
      documentTitle: docTitleMap.get(t.documentId) ?? 'Judgment',
      dateText: t.dateText,
      eventDate: t.eventDate,
      description: t.description,
      pageNumber: t.pageNumber,
    })),
    generatedAt: new Date(),
    executiveSummary,
  };
}

export async function buildPublicReportData(projectId: string): Promise<ReportData> {
  const project = await prisma.researchProject.findUnique({
    where: { id: projectId },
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
  if (!project) throw new NotFoundError('Shared project');

  const activeDocs = project.documents.filter((d) => !d.document.deletedAt);
  const docIds = activeDocs.map((d) => d.document.id);
  const docTitleMap = new Map(activeDocs.map((d) => [d.document.id, d.document.title]));
  const [precedentRows, timelineRows] =
    project.publicShowTimeline && docIds.length > 0
      ? await Promise.all([
          prisma.caseRelationship.findMany({
            where: { sourceDocumentId: { in: docIds } },
            include: { sourceDocument: { select: { title: true } } },
            orderBy: { createdAt: 'asc' },
            take: 60,
          }),
          prisma.legalTimelineEvent.findMany({
            where: { documentId: { in: docIds } },
            orderBy: [{ eventDate: 'asc' }, { pageNumber: 'asc' }],
            take: 80,
          }),
        ])
      : [[], []];

  const documents = project.publicShowJudgments
    ? activeDocs.map((d) => ({
        id: d.document.id,
        title: d.document.title,
        court: d.document.metadata?.court ?? null,
        caseNumber: d.document.metadata?.caseNumber ?? null,
        decisionDate: d.document.metadata?.decisionDate ?? null,
        pageCount: d.document.pageCount,
      }))
    : [];

  const citations = project.publicShowCitations
    ? project.savedCitations.map((c) => ({
        id: c.id,
        documentTitle: c.document.title,
        court: c.document.metadata?.court ?? null,
        pageNumber: c.pageNumber,
        paragraphNumber: c.paragraphNumber,
        excerpt: c.excerpt,
        note: c.note,
      }))
    : [];

  const notes = project.publicShowNotes
    ? project.notes.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        updatedAt: n.updatedAt,
      }))
    : [];

  const executiveSummary =
    project.description?.trim() ||
    `Shared Case Compass Dossier containing ${documents.length} judgment(s), ${citations.length} verified citation(s), and ${notes.length} note(s).`;

  return {
    project: {
      id: project.id,
      name: project.name,
      status: project.status,
      question: project.question,
      description: project.description,
      createdAt: project.createdAt,
    },
    documents,
    citations,
    notes,
    precedents: precedentRows.map((p) => ({
      sourceDocumentTitle: p.sourceDocument.title,
      citedCaseName: p.citedCaseName,
      relationshipType: p.relationshipType,
      pageNumber: p.pageNumber,
    })),
    timeline: timelineRows.map((t) => ({
      documentTitle: docTitleMap.get(t.documentId) ?? 'Judgment',
      dateText: t.dateText,
      eventDate: t.eventDate,
      description: t.description,
      pageNumber: t.pageNumber,
    })),
    generatedAt: new Date(),
    executiveSummary,
  };
}

function formatDate(date: Date | null | undefined): string {
  if (!date) return 'Not recorded';
  return new Date(date).toISOString().slice(0, 10);
}

function formatDisplayDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const PDF_COLORS = {
  navy: '#0F172A',
  navySoft: '#1E293B',
  blue: '#1D4ED8',
  blueLight: '#93C5FD',
  blueTint: '#EFF6FF',
  slateText: '#334155',
  muted: '#64748B',
  lightMuted: '#94A3B8',
  border: '#CBD5E1',
  borderSoft: '#E2E8F0',
  surface: '#F8FAFC',
  surfaceAlt: '#F1F5F9',
  white: '#FFFFFF',
  successText: '#047857',
  successBg: '#ECFDF5',
} as const;

export function streamPdfReport(res: Response, data: ReportData, safeName: string) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 56, bottom: 56, left: 48, right: 48 },
    bufferPages: true,
    info: {
      Title: data.project.name,
      Author: 'Legal Research Assistant',
      Subject: 'Legal Research Report',
    },
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
  doc.pipe(res);

  const left = 48;
  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const contentWidth = pageWidth - left * 2;
  const topStart = 58;
  const pageBottom = pageHeight - 60;

  const ensureSpace = (neededHeight: number) => {
    if (doc.y + neededHeight > pageBottom) {
      doc.addPage();
      doc.y = topStart;
    }
  };

  const drawSectionHeading = (title: string, countLabel?: string) => {
    ensureSpace(44);
    const y = doc.y;
    doc.save();
    doc.rect(left, y + 1, 3.5, 14).fill(PDF_COLORS.blue);
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(PDF_COLORS.navy)
      .text(title, left + 10, y, { width: contentWidth - 90 });

    if (countLabel) {
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.muted)
        .text(countLabel, left, y + 2, { width: contentWidth, align: 'right' });
    }

    const lineY = Math.max(doc.y + 3, y + 19);
    doc
      .moveTo(left, lineY)
      .lineTo(left + contentWidth, lineY)
      .lineWidth(0.75)
      .strokeColor(PDF_COLORS.borderSoft)
      .stroke();
    doc.restore();
    doc.y = lineY + 10;
  };

  const drawEmptyBox = (message: string) => {
    ensureSpace(38);
    const y = doc.y;
    doc.save();
    doc
      .roundedRect(left, y, contentWidth, 30, 4)
      .fillAndStroke(PDF_COLORS.surface, PDF_COLORS.borderSoft);
    doc
      .font('Helvetica-Oblique')
      .fontSize(9.5)
      .fillColor(PDF_COLORS.muted)
      .text(message, left + 12, y + 9, { width: contentWidth - 24 });
    doc.restore();
    doc.y = y + 40;
  };

  // --- Executive Header Banner (Page 1) ---
  doc.font('Helvetica-Bold').fontSize(19);
  const titleHeight = doc.heightOfString(data.project.name, { width: contentWidth - 40 });
  const bannerHeight = Math.max(82, 48 + titleHeight);
  doc.save();
  doc.rect(0, 0, pageWidth, bannerHeight).fill(PDF_COLORS.navy);
  doc.rect(0, bannerHeight - 3, pageWidth, 3).fill(PDF_COLORS.blue);

  doc
    .font('Helvetica-Bold')
    .fontSize(8)
    .fillColor(PDF_COLORS.blueLight)
    .text('LEGAL RESEARCH REPORT', left, 20, { characterSpacing: 1.2 });

  doc
    .font('Helvetica-Bold')
    .fontSize(19)
    .fillColor(PDF_COLORS.white)
    .text(data.project.name, left, 34, { width: contentWidth - 40 });

  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#CBD5E1')
    .text(
      `Generated ${formatDisplayDate(data.generatedAt)}  •  ${data.generatedAt.toISOString().slice(11, 16)} UTC`,
      left,
      bannerHeight - 20,
      { width: contentWidth },
    );
  doc.restore();

  // --- 4-Card KPI Summary Strip ---
  const kpiY = bannerHeight + 16;
  const gap = 8;
  const cardW = (contentWidth - gap * 3) / 4;
  const cardH = 44;
  const kpis = [
    { label: 'STATUS', value: data.project.status, accent: PDF_COLORS.blue },
    { label: 'JUDGMENTS', value: String(data.documents.length), accent: PDF_COLORS.navy },
    { label: 'VERIFIED CITATIONS', value: String(data.citations.length), accent: PDF_COLORS.successText },
    { label: 'RESEARCH NOTES', value: String(data.notes.length), accent: PDF_COLORS.navy },
  ];

  kpis.forEach((kpi, idx) => {
    const x = left + idx * (cardW + gap);
    doc.save();
    doc
      .roundedRect(x, kpiY, cardW, cardH, 4)
      .fillAndStroke(PDF_COLORS.surface, PDF_COLORS.borderSoft);
    doc
      .font('Helvetica-Bold')
      .fontSize(7)
      .fillColor(PDF_COLORS.muted)
      .text(kpi.label, x + 10, kpiY + 8, { width: cardW - 20, characterSpacing: 0.4 });
    doc
      .font('Helvetica-Bold')
      .fontSize(12.5)
      .fillColor(kpi.accent)
      .text(kpi.value, x + 10, kpiY + 21, { width: cardW - 20 });
    doc.restore();
  });

  doc.y = kpiY + cardH + 20;

  // --- Section 1: Research Question ---
  drawSectionHeading('Research question');
  const questionText = data.project.question?.trim() || 'No research question was recorded.';
  doc.font(data.project.question ? 'Helvetica' : 'Helvetica-Oblique').fontSize(10);
  const qH = doc.heightOfString(questionText, { width: contentWidth - 28, lineGap: 3 });
  const qBoxH = Math.max(34, qH + 18);
  ensureSpace(qBoxH + 12);
  const qY = doc.y;
  doc.save();
  doc.roundedRect(left, qY, contentWidth, qBoxH, 4).clip();
  doc.rect(left, qY, contentWidth, qBoxH).fill(PDF_COLORS.blueTint);
  doc.rect(left, qY, 3.5, qBoxH).fill(PDF_COLORS.blue);
  doc.restore();
  doc.save();
  doc
    .font(data.project.question ? 'Helvetica' : 'Helvetica-Oblique')
    .fontSize(10)
    .fillColor(data.project.question ? PDF_COLORS.navySoft : PDF_COLORS.muted)
    .text(questionText, left + 14, qY + 9, { width: contentWidth - 28, lineGap: 3 });
  doc.restore();
  doc.y = qY + qBoxH + 16;

  // --- Section 2: Executive Summary ---
  drawSectionHeading('Executive summary');
  doc.font('Helvetica').fontSize(10);
  const summaryH = doc.heightOfString(data.executiveSummary, { width: contentWidth, lineGap: 3.5 });
  ensureSpace(summaryH + 14);
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor(PDF_COLORS.slateText)
    .text(data.executiveSummary, left, doc.y, { width: contentWidth, lineGap: 3.5 });
  doc.y += 16;

  // --- Section 3: Supporting Judgments Table ---
  drawSectionHeading('Supporting judgments', `${data.documents.length} total`);
  if (data.documents.length === 0) {
    drawEmptyBox('No judgments were added to this project.');
  } else {
    const colWidths = [26, 223, 134, 70, 46] as const; // sums to 499
    const drawTableHeader = () => {
      ensureSpace(48);
      const hy = doc.y;
      doc.save();
      doc.rect(left, hy, contentWidth, 22).fill(PDF_COLORS.surfaceAlt);
      doc
        .moveTo(left, hy + 22)
        .lineTo(left + contentWidth, hy + 22)
        .lineWidth(0.75)
        .strokeColor(PDF_COLORS.border)
        .stroke();

      const headers = ['#', 'JUDGMENT / CASE NO.', 'COURT', 'DECIDED', 'PAGES'];
      let cx = left;
      headers.forEach((label, idx) => {
        const align = idx === 4 ? 'right' : 'left';
        doc
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor(PDF_COLORS.muted)
          .text(label, cx + 6, hy + 7, { width: colWidths[idx]! - 12, align });
        cx += colWidths[idx]!;
      });
      doc.restore();
      doc.y = hy + 22;
    };

    drawTableHeader();

    data.documents.forEach((d, idx) => {
      const titleColW = colWidths[1] - 12;
      const courtColW = colWidths[2] - 12;
      const caseSub = d.caseNumber ? d.caseNumber : 'Case number not recorded';
      const courtText = d.court ?? 'Court not recorded';

      doc.font('Helvetica-Bold').fontSize(9);
      const tH = doc.heightOfString(d.title, { width: titleColW, lineGap: 1.5 });
      doc.font('Helvetica').fontSize(8);
      const subH = doc.heightOfString(caseSub, { width: titleColW });
      doc.font('Helvetica').fontSize(8.5);
      const cH = doc.heightOfString(courtText, { width: courtColW, lineGap: 1.5 });

      const rowH = Math.max(32, tH + subH + 16, cH + 14);
      if (doc.y + rowH > pageBottom) {
        doc.addPage();
        doc.y = topStart;
        drawTableHeader();
      }

      const ry = doc.y;
      doc.save();
      if (idx % 2 === 1) {
        doc.rect(left, ry, contentWidth, rowH).fill(PDF_COLORS.surface);
      }
      doc
        .moveTo(left, ry + rowH)
        .lineTo(left + contentWidth, ry + rowH)
        .lineWidth(0.5)
        .strokeColor(PDF_COLORS.borderSoft)
        .stroke();

      let cx = left;
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.muted)
        .text(String(idx + 1), cx + 6, ry + 8, { width: colWidths[0] - 12 });
      cx += colWidths[0];

      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(PDF_COLORS.navy)
        .text(d.title, cx + 6, ry + 7, { width: titleColW, lineGap: 1.5 });
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(PDF_COLORS.muted)
        .text(caseSub, cx + 6, ry + 9 + tH, { width: titleColW });
      cx += colWidths[1];

      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.slateText)
        .text(courtText, cx + 6, ry + 8, { width: courtColW, lineGap: 1.5 });
      cx += colWidths[2];

      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.slateText)
        .text(formatDate(d.decisionDate), cx + 6, ry + 8, { width: colWidths[3] - 12 });
      cx += colWidths[3];

      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.navySoft)
        .text(`${d.pageCount}p`, cx + 6, ry + 8, { width: colWidths[4] - 12, align: 'right' });

      doc.restore();
      doc.y = ry + rowH;
    });
    doc.y += 16;
  }

  // --- Section 4: Findings & Research Notes ---
  drawSectionHeading('Findings and research notes', `${data.notes.length} total`);
  if (data.notes.length === 0) {
    drawEmptyBox('No research notes were recorded.');
  } else {
    data.notes.forEach((n) => {
      const innerW = contentWidth - 24;
      doc.font('Helvetica').fontSize(9.5);
      const bodyText = n.content.trim() || 'No content.';
      const bodyH = doc.heightOfString(bodyText, { width: innerW, lineGap: 2.5 });
      const headerH = 26;
      const totalH = headerH + bodyH + 18;

      if (totalH <= pageBottom - topStart) {
        ensureSpace(totalH + 8);
        const ny = doc.y;
        doc.save();
        doc.roundedRect(left, ny, contentWidth, totalH, 4).fill(PDF_COLORS.white);
        doc.save();
        doc.roundedRect(left, ny, contentWidth, totalH, 4).clip();
        doc.rect(left, ny, contentWidth, headerH).fill(PDF_COLORS.surfaceAlt);
        doc
          .moveTo(left, ny + headerH)
          .lineTo(left + contentWidth, ny + headerH)
          .lineWidth(0.5)
          .strokeColor(PDF_COLORS.borderSoft)
          .stroke();
        doc.restore();
        doc
          .roundedRect(left, ny, contentWidth, totalH, 4)
          .lineWidth(0.75)
          .strokeColor(PDF_COLORS.borderSoft)
          .stroke();

        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor(PDF_COLORS.navy)
          .text(n.title, left + 12, ny + 8, { width: contentWidth - 130, ellipsis: true, lineBreak: false });
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(PDF_COLORS.muted)
          .text(`Updated ${formatDate(n.updatedAt)}`, left, ny + 9, {
            width: contentWidth - 12,
            align: 'right',
            lineBreak: false,
          });
        doc
          .font('Helvetica')
          .fontSize(9.5)
          .fillColor(PDF_COLORS.slateText)
          .text(bodyText, left + 12, ny + headerH + 9, { width: innerW, lineGap: 2.5 });
        doc.restore();
        doc.y = ny + totalH + 10;
      } else {
        // Multi-page fallback for unusually long notes
        ensureSpace(50);
        doc
          .font('Helvetica-Bold')
          .fontSize(10)
          .fillColor(PDF_COLORS.navy)
          .text(`${n.title}  (Updated ${formatDate(n.updatedAt)})`, left, doc.y, { width: contentWidth });
        doc.y += 4;
        doc
          .font('Helvetica')
          .fontSize(9.5)
          .fillColor(PDF_COLORS.slateText)
          .text(bodyText, left + 8, doc.y, { width: contentWidth - 8, lineGap: 2.5 });
        doc.y += 12;
      }
    });
    doc.y += 6;
  }

  // --- Section 5: Verified Citations ---
  drawSectionHeading('Verified citations', `${data.citations.length} total`);
  if (data.citations.length === 0) {
    drawEmptyBox('No citations were saved to this project.');
  } else {
    data.citations.forEach((c, idx) => {
      const innerW = contentWidth - 24;
      const quoteText = `"${c.excerpt.replace(/\s+/g, ' ').slice(0, 600)}"`;
      const metaText = `${c.court ?? 'Court not recorded'}  •  Page ${c.pageNumber ?? 'n/a'}${
        c.paragraphNumber ? `, Paragraph ${c.paragraphNumber}` : ''
      }`;

      doc.font('Helvetica-Bold').fontSize(9.5);
      const titleH = doc.heightOfString(c.documentTitle, { width: innerW - 34 });
      doc.font('Helvetica-Oblique').fontSize(9);
      const quoteH = doc.heightOfString(quoteText, { width: innerW - 14, lineGap: 2 });
      doc.font('Helvetica').fontSize(8.5);
      const noteH = c.note ? doc.heightOfString(`Note: ${c.note}`, { width: innerW, lineGap: 1.5 }) + 8 : 0;

      const cardHeight = 14 + titleH + 14 + quoteH + 14 + noteH + 10;
      ensureSpace(Math.min(cardHeight + 8, pageBottom - topStart));
      const cy = doc.y;

      doc.save();
      doc
        .roundedRect(left, cy, contentWidth, cardHeight, 4)
        .fillAndStroke(PDF_COLORS.white, PDF_COLORS.borderSoft);

      // Rank pill
      doc.roundedRect(left + 10, cy + 10, 22, 16, 3).fill(PDF_COLORS.blueTint);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.blue)
        .text(`[${idx + 1}]`, left + 10, cy + 14, { width: 22, align: 'center' });

      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor(PDF_COLORS.navy)
        .text(c.documentTitle, left + 38, cy + 11, { width: innerW - 34 });

      const metaY = cy + 12 + titleH + 2;
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(PDF_COLORS.muted)
        .text(metaText, left + 38, metaY, { width: innerW - 34 });

      const quoteY = metaY + 14;
      doc.rect(left + 12, quoteY, contentWidth - 24, quoteH + 8).fill(PDF_COLORS.surface);
      doc.rect(left + 12, quoteY, 2.5, quoteH + 8).fill(PDF_COLORS.lightMuted);
      doc
        .font('Helvetica-Oblique')
        .fontSize(9)
        .fillColor(PDF_COLORS.slateText)
        .text(quoteText, left + 22, quoteY + 4, { width: innerW - 14, lineGap: 2 });

      if (c.note) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(PDF_COLORS.muted)
          .text(`Note: ${c.note}`, left + 12, quoteY + quoteH + 13, { width: innerW, lineGap: 1.5 });
      }

      doc.restore();
      doc.y = cy + cardHeight + 10;
    });
  }

  if (data.precedents && data.precedents.length > 0) {
    drawSectionHeading('Precedent references & treatment', `${data.precedents.length} links`);
    data.precedents.slice(0, 40).forEach((p) => {
      ensureSpace(30);
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(PDF_COLORS.navy)
        .text(`${p.sourceDocumentTitle} -> ${p.citedCaseName}`, left, doc.y, { width: contentWidth });
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(PDF_COLORS.muted)
        .text(`${p.relationshipType}  •  Page ${p.pageNumber ?? 'n/a'}`, left, doc.y + 1, { width: contentWidth });
      doc.y += 8;
    });
  }

  if (data.timeline && data.timeline.length > 0) {
    drawSectionHeading('Consolidated matter timeline', `${data.timeline.length} events`);
    data.timeline.slice(0, 50).forEach((ev) => {
      ensureSpace(34);
      const dateStr = ev.dateText || (ev.eventDate ? formatDate(ev.eventDate) : 'Date unrecorded');
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(PDF_COLORS.navy)
        .text(`${dateStr}  —  ${ev.documentTitle} (Page ${ev.pageNumber ?? 'n/a'})`, left, doc.y, {
          width: contentWidth,
        });
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(PDF_COLORS.slateText)
        .text(ev.description, left + 8, doc.y + 2, { width: contentWidth - 8, lineGap: 1.5 });
      doc.y += 8;
    });
  }

  // --- Running Page Headers & Footers ---
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const prevBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    if (i > 0) {
      doc.save();
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor(PDF_COLORS.lightMuted)
        .text(`${data.project.name}  —  Legal Research Report`, left, 24, {
          width: contentWidth,
          ellipsis: true,
          lineBreak: false,
        });
      doc
        .moveTo(left, 38)
        .lineTo(left + contentWidth, 38)
        .lineWidth(0.5)
        .strokeColor(PDF_COLORS.borderSoft)
        .stroke();
      doc.restore();
    }

    const footerY = pageHeight - 36;
    doc.save();
    doc
      .moveTo(left, footerY - 8)
      .lineTo(left + contentWidth, footerY - 8)
      .lineWidth(0.5)
      .strokeColor(PDF_COLORS.borderSoft)
      .stroke();
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(PDF_COLORS.lightMuted)
      .text(
        'Generated from stored document evidence. This report is a research aid, not legal advice.',
        left,
        footerY,
        { width: contentWidth - 80, lineBreak: false },
      );
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor(PDF_COLORS.muted)
      .text(`Page ${i + 1} of ${range.count}`, left, footerY, {
        width: contentWidth,
        align: 'right',
        lineBreak: false,
      });
    doc.restore();
    doc.page.margins.bottom = prevBottomMargin;
  }

  doc.flushPages();
  doc.end();
}

export async function docxReportBuffer(data: ReportData): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({ text: data.project.name, heading: HeadingLevel.TITLE }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Legal Research Report, Generated ${data.generatedAt.toUTCString()}`,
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
          `${d.court ?? 'Court not recorded'}, ${d.caseNumber ?? 'Case number not recorded'}, Decided ${formatDate(
            d.decisionDate,
          )}, ${d.pageCount} pages`,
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
              text: `[${index + 1}] ${c.documentTitle}, page ${c.pageNumber ?? 'n/a'}`,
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

  if (data.precedents && data.precedents.length > 0) {
    children.push(new Paragraph({ text: 'Precedent references & treatment', heading: HeadingLevel.HEADING_1 }));
    data.precedents.slice(0, 40).forEach((p) => {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${p.sourceDocumentTitle} -> ${p.citedCaseName}`, bold: true }),
            new TextRun({ text: ` (${p.relationshipType}, page ${p.pageNumber ?? 'n/a'})` }),
          ],
        }),
      );
    });
  }

  if (data.timeline && data.timeline.length > 0) {
    children.push(new Paragraph({ text: 'Consolidated matter timeline', heading: HeadingLevel.HEADING_1 }));
    data.timeline.slice(0, 50).forEach((ev) => {
      const dateStr = ev.dateText || (ev.eventDate ? formatDate(ev.eventDate) : 'Date unrecorded');
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${dateStr} — ${ev.documentTitle} (Page ${ev.pageNumber ?? 'n/a'}): `, bold: true }),
            new TextRun({ text: ev.description }),
          ],
        }),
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
