import { describe, expect, it } from 'vitest';
import type { AiUsageBreakdownDto, AssistPurposesDto, CapabilitiesDto } from '@/api/assist';
import { api } from '@/api/client';
import { isApiError, type ApiError } from '@/api/errors';
import { setMockAiProvider } from './assist';

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (isApiError(error)) return error;
    throw error;
  }
  throw new Error('очікували помилку');
}

describe('мок допомоги ШІ', () => {
  it('типово — демо-стенд: цілі без даних студентів увімкнено, решта OFF (DEC-10)', async () => {
    const caps = await api.get<CapabilitiesDto>('/capabilities');
    expect(caps.ai.mode).toBe('DEMO');
    expect(caps.ai.purposes.STUDENT_LIST_LAYOUT).toBe('DEMO');
    expect(caps.ai.purposes.GROUP_SUMMARY).toBe('OFF');
    const list = await api.get<AssistPurposesDto>('/admin/assist/purposes');
    expect(list.version).toBe(0);
    expect(list.purposes).toHaveLength(8);
  });

  it('PUT змінює ціль, росте версія; стара версія — 409 ASSIST_PURPOSES_CHANGED', async () => {
    const saved = await api.put<AssistPurposesDto>('/admin/assist/purposes', {
      version: 0,
      purposes: [{ purpose: 'GROUP_SUMMARY', enabled: true }],
    });
    expect(saved.version).toBe(1);
    expect(saved.purposes.find((p) => p.purpose === 'GROUP_SUMMARY')).toMatchObject({ enabled: true, mode: 'DEMO', updatedBy: 'admin' });
    expect((await api.get<CapabilitiesDto>('/capabilities')).ai.purposes.GROUP_SUMMARY).toBe('DEMO');

    const stale = await failure(
      api.put('/admin/assist/purposes', { version: 0, purposes: [{ purpose: 'TEXT_DRAFT', enabled: true }] }),
    );
    expect(stale.status).toBe(409);
    expect(stale.code).toBe('ASSIST_PURPOSES_CHANGED');
  });

  it('порожній чи повторений список — 400 з полями', async () => {
    const empty = await failure(api.put('/admin/assist/purposes', { version: 0, purposes: [] }));
    expect(empty.status).toBe(400);
    expect(empty.errors.map((e) => e.field)).toEqual(['purposes']);
    const twice = await failure(
      api.put('/admin/assist/purposes', {
        version: 0,
        purposes: [
          { purpose: 'NL_QUERY', enabled: true },
          { purpose: 'NL_QUERY', enabled: false },
        ],
      }),
    );
    expect(twice.errors.map((e) => e.field)).toEqual(['purposes[1].purpose']);
  });

  it('витрати: адитивні поля importer — режим, постачальник і розбивка за цілями', async () => {
    const demo = await api.get<AiUsageBreakdownDto>('/import/ai/usage');
    expect(demo).toMatchObject({ mode: 'DEMO', provider: 'demo' });
    expect(demo.purposes?.some((row) => row.provider === 'demo')).toBe(true);
    expect(demo.purposes?.filter((row) => row.provider === 'demo').every((row) => row.costUsd === 0)).toBe(true);
    setMockAiProvider('OFF');
    const off = await api.get<AiUsageBreakdownDto>('/import/ai/usage');
    expect(off).toMatchObject({ mode: 'OFF', provider: 'disabled' });
    expect(off.purposes?.some((row) => row.provider === 'demo')).toBe(false);
  });
});
