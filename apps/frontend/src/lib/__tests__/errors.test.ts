import { describe, expect, it } from 'vitest';
import { describeError, errorText, safeDetail } from '../errors';

class FakeApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = 'REQUEST_FAILED') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

describe('friendly error copy', () => {
  it('never echoes technical server messages', () => {
    const prisma = new FakeApiError(
      'Invalid `prisma.document.findMany()` invocation: connection refused at 10.0.0.4:5432',
      500,
      'INTERNAL_ERROR',
    );
    const friendly = describeError(prisma);
    expect(friendly?.title).toBe('Something went wrong on our side');
    expect(friendly?.description).not.toMatch(/prisma|5432/i);
    expect(errorText(prisma)).not.toMatch(/prisma/i);
    expect(safeDetail(prisma)).toBeNull();
  });

  it('keeps short business messages that a person can act on', () => {
    const conflict = new FakeApiError('A collection with this name already exists', 409, 'CONFLICT');
    expect(describeError(conflict)).toMatchObject({
      title: 'That already exists',
      detail: 'A collection with this name already exists',
    });
    expect(errorText(conflict)).toBe('A collection with this name already exists');
  });

  it('maps status codes to guidance instead of raw text', () => {
    expect(describeError(new FakeApiError('Not found', 404))?.title).toBe("We couldn't find that");
    expect(describeError(new FakeApiError('Too many requests', 429))?.title).toBe('Just a moment');
    expect(describeError(new FakeApiError('Session expired', 401))?.title).toBe('Your session has ended');
    expect(describeError(new FakeApiError('Down', 503))?.title).toBe('Temporarily unavailable');
  });

  it('explains network failures without browser jargon', () => {
    const failed = new FakeApiError('Failed to fetch', 0);
    const friendly = describeError(failed);
    expect(friendly?.title).toBe("You're offline");
    const runtime = new TypeError('Failed to fetch');
    expect(describeError(runtime)?.title).toBe("You're offline");
  });

  it('ignores cancelled requests and unknown values', () => {
    const aborted = new Error('The operation was aborted');
    aborted.name = 'AbortError';
    expect(describeError(aborted)).toBeNull();
    expect(describeError(null)?.title).toBe('Something went wrong');
  });
});
