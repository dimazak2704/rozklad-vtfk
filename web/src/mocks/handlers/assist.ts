/**
 * Мок допомоги ШІ (core `assist`, ROADMAP §5.7): `GET /api/capabilities`, `GET/PUT /api/admin/assist/purposes` і
 * адитивні поля importer 0b-5a у `GET /api/import/ai/usage` (`mode`, `provider`, `purposes[]`).
 *
 * Типово мок — як дипломний стенд без ключа: постачальник `DEMO` («Демо-ШІ»), цілі за DEC-10, кілька демо-викликів
 * сьогодні. Інший постачальник у тесті — `setMockAiProvider('LIVE' | 'OFF')`, скидається після тесту.
 */
import { getResponse, http, HttpResponse } from 'msw';
import {
  ASSIST_PURPOSES,
  ASSIST_PURPOSES_CHANGED,
  type AiMode,
  type AiPurposeUsageDto,
  type AiUsageBreakdownDto,
  type AssistPurpose,
  type AssistPurposeSettingDto,
  type AssistPurposesDto,
  type AssistPurposesUpdate,
  type CapabilitiesDto,
} from '@/api/assist';
import type { AiUsageDto, FieldErrorDto } from '@/api/types';
import { apiPath, badRequest, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import { handlers as importHandlers } from './import';

/** Назви й ознаки цілей — як `AssistPurpose` у core. */
const PURPOSES: Record<AssistPurpose, { title: string; studentData: boolean }> = {
  STUDENT_LIST_LAYOUT: { title: 'Розпізнавання структури списку групи', studentData: false },
  PROGRAM_TOPICS: { title: 'Теми з робочої програми', studentData: false },
  SHEETS_COLUMN_ALIGN: { title: 'Зіставлення стовпців журналу з Google Sheets', studentData: false },
  REPORT_INTENT: { title: 'Пошук потрібного документа', studentData: false },
  NL_QUERY: { title: 'Питання звичайною мовою', studentData: true },
  GROUP_SUMMARY: { title: 'Тижневий огляд групи для куратора', studentData: true },
  TEXT_DRAFT: { title: 'Чернетки коментарів і повідомлень', studentData: true },
  PED_COUNCIL_NARRATIVE: { title: 'Текст звіту для педради', studentData: true },
};

interface Row {
  enabled: boolean;
  /** Версія рядка; `null` — рядка ще немає (типове значення), як у core. */
  version: number | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

const settings = createMockStore<Record<AssistPurpose, Row>>(() =>
  Object.fromEntries(
    ASSIST_PURPOSES.map((purpose) => [purpose, { enabled: !PURPOSES[purpose].studentData, version: null, updatedAt: null, updatedBy: null }]),
  ) as Record<AssistPurpose, Row>,
);

const provider = createMockStore<AiMode>(() => 'DEMO');

/** Постачальник ШІ мока: `DEMO` (стенд без ключа), `LIVE` (є ключ) чи `OFF` (ШІ не налаштовано). */
export function setMockAiProvider(mode: AiMode): void {
  provider.set(mode);
}

// ДЕМО-записи обліку: демо-постачальник відповідає безкоштовно й без токенів (importer DemoAiAdapter)
const demoUsage = (): AiPurposeUsageDto[] => [
  { purpose: 'STUDENT_LIST_LAYOUT', provider: 'demo', calls: 6, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  { purpose: 'PROGRAM_TOPICS', provider: 'demo', calls: 3, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  { purpose: 'REPORT_INTENT', provider: 'demo', calls: 11, inputTokens: 0, outputTokens: 0, costUsd: 0 },
];

// ДЕМО-записи з ключем: ціни умовні, порядок величин — як у importer AiPrices для текстової моделі
const liveUsage = (): AiPurposeUsageDto[] => [
  { purpose: 'STUDENT_LIST_LAYOUT', provider: 'anthropic', calls: 4, inputTokens: 9_820, outputTokens: 1_240, costUsd: 0.0481 },
  { purpose: 'REPORT_INTENT', provider: 'anthropic', calls: 9, inputTokens: 5_310, outputTokens: 610, costUsd: 0.0251 },
];

function rowVersionSum(rows: Record<AssistPurpose, Row>): number {
  // як core: Σ(версія рядка + 1) по наявних рядках
  return ASSIST_PURPOSES.reduce((sum, purpose) => {
    const version = rows[purpose].version;
    return sum + (version === null ? 0 : version + 1);
  }, 0);
}

function purposesDto(): AssistPurposesDto {
  const rows = settings.get();
  const providerMode = provider.get();
  return {
    version: rowVersionSum(rows),
    providerMode,
    purposes: ASSIST_PURPOSES.map(
      (purpose): AssistPurposeSettingDto => ({
        purpose,
        title: PURPOSES[purpose].title,
        enabled: rows[purpose].enabled,
        defaultEnabled: !PURPOSES[purpose].studentData,
        studentData: PURPOSES[purpose].studentData,
        mode: rows[purpose].enabled ? providerMode : 'OFF',
        updatedAt: rows[purpose].updatedAt,
        updatedBy: rows[purpose].updatedBy,
      }),
    ),
  };
}

function capabilities(): CapabilitiesDto {
  const dto = purposesDto();
  return {
    ai: {
      mode: dto.providerMode,
      purposes: Object.fromEntries(dto.purposes.map((item) => [item.purpose, item.mode])),
    },
  };
}

function validateUpdate(body: Partial<AssistPurposesUpdate> | null): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!body || typeof body.version !== 'number' || body.version < 0) errors.push({ field: 'version', message: 'Вкажіть версію налаштувань.' });
  if (!body || !Array.isArray(body.purposes) || body.purposes.length === 0) {
    errors.push({ field: 'purposes', message: 'Вкажіть хоча б одну ціль.' });
    return errors;
  }
  const seen = new Set<string>();
  body.purposes.forEach((item, index) => {
    if (!item || !ASSIST_PURPOSES.includes(item.purpose)) errors.push({ field: `purposes[${index}].purpose`, message: 'Вкажіть ціль ШІ.' });
    else if (seen.has(item.purpose)) errors.push({ field: `purposes[${index}].purpose`, message: 'Ціль ШІ вказано двічі.' });
    else seen.add(item.purpose);
    if (typeof item?.enabled !== 'boolean') errors.push({ field: `purposes[${index}].enabled`, message: 'Вкажіть, увімкнено чи ні.' });
  });
  return errors;
}

export const handlers = [
  http.get(apiPath('/capabilities'), () => HttpResponse.json(capabilities(), { headers: { 'Cache-Control': 'no-store' } })),

  http.get(apiPath('/admin/assist/purposes'), () => HttpResponse.json(purposesDto())),

  http.put(apiPath('/admin/assist/purposes'), async ({ request }) => {
    const body = await readJson<Partial<AssistPurposesUpdate>>(request);
    const errors = validateUpdate(body);
    if (errors.length > 0) return badRequest('Перевірте налаштування ШІ.', errors);
    const update = body as AssistPurposesUpdate;
    if (update.version !== purposesDto().version) {
      return problem({
        status: 409,
        slug: 'stale-data',
        code: ASSIST_PURPOSES_CHANGED,
        detail: 'Налаштування ШІ вже змінив хтось інший. Оновіть сторінку й повторіть.',
      });
    }
    const now = new Date().toISOString();
    settings.update((rows) => {
      const next = { ...rows };
      for (const { purpose, enabled } of update.purposes) {
        const row = rows[purpose];
        // як core: рядок зʼявляється за першої згадки цілі (версія 0), наявний змінюється лише з іншим значенням
        if (row.version !== null && row.enabled === enabled) continue;
        next[purpose] = { enabled, version: row.version === null ? 0 : row.version + 1, updatedAt: now, updatedBy: 'admin' };
      }
      return next;
    });
    return HttpResponse.json(purposesDto());
  }),

  /**
   * Витрати ШІ: загальні цифри дає мок імпорту (розпізнавання розпоряджень і планів), сюди додаються адитивні поля
   * importer 0b-5a — режим, постачальник і розбивка за цілями (з викликами допомоги ШІ).
   */
  http.get(apiPath('/import/ai/usage'), async ({ request }) => {
    const base = await getResponse(importHandlers, request);
    if (!base || !base.ok) return base ?? problem({ status: 500 });
    const usage = (await base.json()) as AiUsageDto;
    const mode = provider.get();
    const assistRows = mode === 'LIVE' ? liveUsage() : mode === 'DEMO' ? demoUsage() : [];
    const importRows: AiPurposeUsageDto[] =
      usage.today.calls > 0
        ? [
            {
              purpose: 'ORDER_DOCUMENT',
              provider: 'anthropic',
              calls: usage.today.calls,
              inputTokens: usage.today.inputTokens,
              outputTokens: usage.today.outputTokens,
              costUsd: usage.today.costUsd,
            },
          ]
        : [];
    // загальні цифри (`today`, `enabled`, `remainingUsd`) лишаються від мока імпорту, щоб його тести не залежали від
    // цього файлу; сторінка «ШІ» рахує підсумок дня з розбивки (у справжньому importer вони збігаються)
    const body: AiUsageBreakdownDto = {
      ...usage,
      mode,
      provider: mode === 'LIVE' ? 'anthropic' : mode === 'DEMO' ? 'demo' : 'disabled',
      purposes: [...importRows, ...assistRows],
    };
    return HttpResponse.json(body);
  }),
];
