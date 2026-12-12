import { describe, expect, it, vi } from 'vitest';

const warm = vi.hoisted(() => vi.fn());
vi.mock('@/api/gradebook-warm', () => ({ warmCurrentGradebook: warm }));
vi.mock('@/pages/teacher/GradebookPage', () => ({ default: () => null }));

const { gradebookPage, routes } = await import('./journal.routes');

describe('gradebook route page (1f-3: read the gradebook together with its chunk)', () => {
  it('starts reading the gradebook of the address while the page code loads', async () => {
    const page = await gradebookPage();
    expect(page.default).toBeTypeOf('function');
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(1));
    expect(routes.find((route) => route.id === 'me-journal-gradebook')?.page).toBe(gradebookPage);
  });

  it('still opens the page when the warm-up module fails', async () => {
    warm.mockImplementationOnce(() => {
      throw new Error('offline');
    });
    await expect(gradebookPage()).resolves.toHaveProperty('default');
  });
});
