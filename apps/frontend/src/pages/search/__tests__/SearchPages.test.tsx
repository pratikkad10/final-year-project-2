import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { extractHighlightTerms, focusedExcerpt, Highlighted, isNaturalLanguageQuestion } from '../SearchPages';

describe('Search highlighting and excerpt focusing', () => {
  it('extracts meaningful legal terms instead of question stopwords', () => {
    const terms = extractHighlightTerms(
      'What did the court hold about the limitation period for cheque dishonour complaints?',
    );
    expect(terms).toEqual(['limitation', 'period', 'cheque', 'dishonour', 'complaints']);
  });

  it('highlights whole matching words and inflections without matching stopwords inside words', () => {
    const { container } = render(
      <Highlighted
        text="There is sufficient cause to condone delay in filing the complaint beyond the limitation period."
        terms={['limitation', 'period', 'complaints']}
      />,
    );

    const marks = Array.from(container.querySelectorAll('mark')).map((el) => el.textContent);
    expect(marks).toEqual(['complaint', 'limitation', 'period']);
    expect(screen.getByText(/There is/)).toBeInTheDocument();
  });

  it('focuses long excerpts around the first matching term', () => {
    const prefix = 'Procedural caption '.repeat(25);
    const tail = 'The proviso permits taking cognizance after the limitation period for a complaint.';
    const snippet = focusedExcerpt(`${prefix}${tail}`, ['limitation', 'complaint'], 140);

    expect(snippet).toContain('limitation period');
    expect(snippet.startsWith('...')).toBe(true);
  });

  it('distinguishes natural-language questions from short keyword lookups', () => {
    expect(isNaturalLanguageQuestion('what is apple?')).toBe(true);
    expect(isNaturalLanguageQuestion('What did the court hold about Section 138?')).toBe(true);
    expect(isNaturalLanguageQuestion('limitation period for cheque dishonour complaints')).toBe(true);
    expect(isNaturalLanguageQuestion('Section 138')).toBe(false);
  });
});
