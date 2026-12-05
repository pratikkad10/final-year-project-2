import { PassThrough } from 'node:stream';
import type { Response } from 'express';
import { describe, expect, it } from 'vitest';
import { csvReport, docxReportBuffer, streamPdfReport, type ReportData } from '../report.service';

function makeReportData(overrides: Partial<ReportData> = {}): ReportData {
  return {
    project: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'ABC project',
      status: 'ACTIVE',
      question: 'What did the Supreme Court hold on anticipatory bail and limitation?',
      description: 'Consolidation of key rulings on bail conditions and Section 138 limitation.',
      createdAt: new Date('2026-12-05T06:00:00.000Z'),
    },
    documents: [
      {
        id: 'doc-1',
        title: 'AARAV MEHTA v. STATE OF MAHARASHTRA',
        court: 'Supreme Court of India',
        caseNumber: 'CRIMINAL APPEAL NO. 0001 OF 2024',
        decisionDate: new Date('2024-03-15T00:00:00.000Z'),
        pageCount: 3,
      },
      {
        id: 'doc-2',
        title: 'PRIYA NAIR v. UNION TRADING COMPANY',
        court: 'High Court of Kerala',
        caseNumber: 'CRIMINAL APPEAL NO. 245 OF 2023',
        decisionDate: new Date('2023-11-08T00:00:00.000Z'),
        pageCount: 3,
      },
    ],
    citations: [
      {
        id: 'cit-1',
        documentTitle: 'AARAV MEHTA v. STATE OF MAHARASHTRA',
        court: 'Supreme Court of India',
        pageNumber: 3,
        paragraphNumber: 1,
        excerpt: 'Seriousness of allegations alone is not sufficient to deny anticipatory bail.',
        note: 'Key holding on documentary evidence cases.',
      },
    ],
    notes: [
      {
        id: 'note-1',
        title: 'Sample research note',
        content: 'Cooperation with investigation and documentary evidence support bail.',
        updatedAt: new Date('2026-12-05T06:30:00.000Z'),
      },
    ],
    generatedAt: new Date('2026-12-05T06:43:40.000Z'),
    executiveSummary: 'Consolidation of key rulings on bail conditions and Section 138 limitation.',
    ...overrides,
  };
}

function renderPdf(data: ReportData): Promise<{ buffer: Buffer; headers: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    const headers: Record<string, string> = {};
    stream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    stream.on('end', () => resolve({ buffer: Buffer.concat(chunks), headers }));
    stream.on('error', reject);
    const mockRes = Object.assign(stream, {
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
    }) as unknown as Response;

    streamPdfReport(mockRes, data, 'abc-project');
  });
}

describe('report.service', () => {
  it('streams a formatted PDF with expected headers and EOF marker', async () => {
    const { buffer, headers } = await renderPdf(makeReportData());
    const text = buffer.toString('latin1');

    expect(headers['content-type']).toBe('application/pdf');
    expect(headers['content-disposition']).toBe('attachment; filename="abc-project.pdf"');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(buffer.length).toBeGreaterThan(2000);
  });

  it('paginates cleanly when many citations and notes are exported', async () => {
    const manyCitations = Array.from({ length: 12 }, (_, idx) => ({
      id: `cit-${idx}`,
      documentTitle: `Case Judgment ${idx + 1}`,
      court: 'High Court',
      pageNumber: idx + 1,
      paragraphNumber: 2,
      excerpt: 'Supporting legal passage demonstrating multi-page card layout and footer pagination.',
      note: 'Verified passage note.',
    }));
    const { buffer } = await renderPdf(makeReportData({ citations: manyCitations }));
    const text = buffer.toString('latin1');
    const pageMatches = text.match(/\/Type\s*\/Page\b/g) ?? [];

    expect(pageMatches.length).toBeGreaterThanOrEqual(2);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('exports valid DOCX and CSV formats', async () => {
    const data = makeReportData();
    const docx = await docxReportBuffer(data);
    const csv = csvReport(data);

    expect(docx.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(csv).toContain('Citation,Document,Court,Page,Paragraph,Excerpt,Note');
    expect(csv).toContain('AARAV MEHTA v. STATE OF MAHARASHTRA');
  });
});
