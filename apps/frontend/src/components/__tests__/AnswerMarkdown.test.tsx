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
});
