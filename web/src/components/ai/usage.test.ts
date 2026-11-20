import { describe, expect, it } from 'vitest';
import type { AiPurposeUsageDto, AiUsageBreakdownDto, AssistPurposeSettingDto } from '@/api/assist';
import { dayTotals, purposeLine, usd } from './usage';

const setting = (overrides: Partial<AssistPurposeSettingDto> = {}): AssistPurposeSettingDto => ({
  purpose: 'STUDENT_LIST_LAYOUT',
  title: 'Розпізнавання структури списку групи',
  enabled: true,
  defaultEnabled: true,
  studentData: false,
  mode: 'LIVE',
  updatedAt: null,
  updatedBy: null,
  ...overrides,
});

const rows: AiPurposeUsageDto[] = [
  { purpose: 'STUDENT_LIST_LAYOUT', provider: 'anthropic', calls: 2, inputTokens: 100, outputTokens: 10, costUsd: 0.031 },
  { purpose: 'STUDENT_LIST_LAYOUT', provider: 'demo', calls: 3, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  { purpose: 'REPORT_INTENT', provider: 'demo', calls: 7, inputTokens: 0, outputTokens: 0, costUsd: 0 },
];

describe('рядок цілі на сторінці «ШІ»', () => {
  it('увімкнена ціль: режим і сьогоднішні виклики цієї цілі з усіх постачальників', () => {
    expect(purposeLine(setting(), 'LIVE', rows)).toMatch(/^Увімкнено · сьогодні 5\sвикликів, \$0\.03$/);
  });

  it('демо без витрат — без суми; ціль без викликів — лише режим', () => {
    expect(purposeLine(setting({ purpose: 'REPORT_INTENT' }), 'DEMO', rows)).toMatch(/^Демо-ШІ · сьогодні 7\sвикликів$/);
    expect(purposeLine(setting({ purpose: 'PROGRAM_TOPICS' }), 'DEMO', rows)).toBe('Демо-ШІ');
  });

  it('вимкнена ціль і ціль без ключа пояснюють, що відбувається', () => {
    expect(purposeLine(setting({ enabled: false }), 'LIVE', [])).toBe('Вимкнено, працюють звичайні правила');
    expect(purposeLine(setting({ enabled: false }), 'OFF', undefined)).toBe('Вимкнено');
    expect(purposeLine(setting(), 'OFF', undefined)).toBe('Увімкнено, але ключ ШІ не налаштовано');
  });

  it('хто й коли змінив', () => {
    const line = purposeLine(setting({ updatedAt: '2026-11-20T08:30:00Z', updatedBy: 'admin' }), 'LIVE', undefined);
    expect(line).toMatch(/^Увімкнено · змінено .+, admin$/);
  });
});

describe('підсумок витрат дня', () => {
  const base: AiUsageBreakdownDto = {
    today: { calls: 1, inputTokens: 5, outputTokens: 1, costUsd: 0.5 },
    dailyBudgetUsd: 5,
    remainingUsd: 4.5,
    model: { text: 'model-text', vision: 'model-vision' },
    enabled: true,
  };

  it('рахує з розбивки за цілями', () => {
    expect(dayTotals({ ...base, purposes: rows })).toEqual({ calls: 12, costUsd: 0.031 });
  });

  it('старіший importer без розбивки — загальні цифри', () => {
    expect(dayTotals(base)).toEqual({ calls: 1, costUsd: 0.5 });
  });

  it('гроші — два знаки після крапки', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(1.239)).toBe('$1.24');
  });
});
