import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnswerMarkdown } from '../AnswerMarkdown';
import type { CitationItem } from '@/types/api';

const citation: CitationItem = {
  chunkId: '11111111-1111-4111-8111-111111111111',
  documentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  documentTitle: 'Aarav Mehta v. State of Maharashtra',
  court: 'Supreme Court of India (Illustrative)',
  pageNumber: 3,
  paragraphNumber: 1,
  excerpt: 'The appellant shall be released on bail.',
  verified: true,
  rank: 1,
};

describe('AnswerMarkdown', () => {
  it('renders headings, bold text and bullet lists', () => {
    render(
      <AnswerMarkdown
        content={'## Holding\n\nThe court held **bail was justified**.\n\n- condition one\n- condition two'}
        citations={[citation]}
      />,
    );

    expect(screen.getByText('Holding')).toBeInTheDocument();
    expect(screen.getByText('bail was justified')).toBeInTheDocument();
    expect(screen.getByText('condition one')).toBeInTheDocument();
  });

  it('turns a numeric citation into a clickable, labelled source', async () => {
    const onCitationClick = vi.fn();
    render(<AnswerMarkdown content={'Bail was granted [1].'} citations={[citation]} onCitationClick={onCitationClick} />);

    const button = screen.getByRole('button', { name: 'Open citation 1' });
    expect(button).toHaveAttribute('title', expect.stringContaining('page 3'));

    await userEvent.click(button);
    expect(onCitationClick).toHaveBeenCalledWith(citation, 1);
  });

  it('does not invent a link when the citation number has no verified source', () => {
    render(<AnswerMarkdown content={'Unsupported claim [4].'} citations={[citation]} />);

    expect(screen.queryByRole('button', { name: /Open citation/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Unsupported claim/)).toBeInTheDocument();
  });

  it('strips raw chunk markers and bare UUIDs so internal IDs never render', () => {
    render(
      <AnswerMarkdown
        content={'The suit was partly decreed [[11111111-1111-4111-8111-111111111111]] [1].\n\n- 22222222-2222-4222-8222-222222222222 \u2013 Final order on page 22.'}
        citations={[citation]}
      />,
    );

    expect(screen.getByText(/The suit was partly decreed/)).toBeInTheDocument();
    expect(screen.getByText(/Final order on page 22/)).toBeInTheDocument();
    expect(screen.queryByText(/11111111-1111-4111-8111-111111111111/)).not.toBeInTheDocument();
    expect(screen.queryByText(/22222222-2222-4222-8222-222222222222/)).not.toBeInTheDocument();
  });

  it('normalizes AI-generated em dashes, middots, bullet glyphs, and ellipses into formal prose', () => {
    const messy = [
      'The suit \u2014 filed for 2014\u20132018 \u2014 was answered "Partly" \u2013 only half share\u2026',
      '',
      '\u2022 First observation \u00b7 page 4',
      '\u2022 Second observation \u2014 confirmed.',
    ].join('\n');

    const { container } = render(<AnswerMarkdown content={messy} citations={[]} />);
    const rendered = container.textContent ?? '';

    expect(rendered).toContain('The suit, filed for 2014-2018, was answered "Partly", only half share.');
    expect(rendered).toContain('First observation, page 4');
    expect(rendered).toContain('Second observation, confirmed.');
    expect(rendered).not.toMatch(/[\u2014\u2013\u2026\u00b7\u2022]/);
  });
});
