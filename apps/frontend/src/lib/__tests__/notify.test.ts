import { beforeEach, describe, expect, it, vi } from 'vitest';

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(() => 'toast-id'),
    dismiss: vi.fn(),
  },
}));

vi.mock('sonner', () => ({ toast: toastMock }));

const { notify, quantity } = await import('@/lib/notify');

describe('notify', () => {
  beforeEach(() => {
    for (const spy of Object.values(toastMock)) spy.mockClear();
  });

  it('renders a success toast exactly once', () => {
    expect(() => notify.success('Judgment archived')).not.toThrow();
    expect(toastMock.success).toHaveBeenCalledTimes(1);
    expect(toastMock.success).toHaveBeenCalledWith(
      'Judgment archived',
      expect.objectContaining({ duration: 3200 }),
    );
  });

  it('renders info and warning toasts without recursing', () => {
    notify.info('Nothing to mark as read');
    notify.warning('2 duplicate files skipped');
    expect(toastMock.info).toHaveBeenCalledTimes(1);
    expect(toastMock.warning).toHaveBeenCalledTimes(1);
  });

  it('passes a description through to the toast', () => {
    notify.success('Signed out', { description: 'Every device has been signed out.' });
    expect(toastMock.success).toHaveBeenCalledWith(
      'Signed out',
      expect.objectContaining({ description: 'Every device has been signed out.' }),
    );
  });

  it('never shows a technical failure message', () => {
    notify.error({ status: 500, code: 'DB_P1001', message: 'prisma.document.findMany failed at localhost:5441' });
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    const [, options] = toastMock.error.mock.calls[0] as [string, { description?: string }];
    expect(JSON.stringify(options)).not.toMatch(/prisma|localhost|5441|DB_P1001/i);
  });
});

describe('quantity', () => {
  it('uses the singular noun for one and the plural otherwise', () => {
    expect(quantity(1, 'judgment')).toBe('1 judgment');
    expect(quantity(0, 'judgment')).toBe('0 judgments');
    expect(quantity(3, 'entity', 'entities')).toBe('3 entities');
  });
});
