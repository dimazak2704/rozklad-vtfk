/**
 * Допомога ШІ (диплом, ROADMAP §5.7, F-06): що вміє ШІ для того, хто увійшов (`GET /api/capabilities`), перемикачі
 * цілей ШІ для адміністратора (`GET/PUT /api/admin/assist/purposes`, core `assist`) і витрати за сьогодні за цілями
 * (`GET /api/import/ai/usage`, адитивні поля importer 0b-5a). Імена студентів до ШІ не потрапляють: core маскує
 * їх до `[S1]`, тож веб показує лише режим і чесну позначку.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notify } from '@/components/ui';
import { api } from './client';
import { isApiError, STALE_DATA_MESSAGE } from './errors';
import { qk } from './queryKeys';
import type { AiUsageDto, IsoDateTime, Nullable } from './types';

// ───────────────────────── Типи ─────────────────────────

/** Цілі допомоги ШІ (core `AssistPurpose`, importer `AiPurpose` assist-цілі) у порядку core. */
export const ASSIST_PURPOSES = [
  'STUDENT_LIST_LAYOUT',
  'PROGRAM_TOPICS',
  'SHEETS_COLUMN_ALIGN',
  'REPORT_INTENT',
  'NL_QUERY',
  'GROUP_SUMMARY',
  'TEXT_DRAFT',
  'PED_COUNCIL_NARRATIVE',
] as const;

export type AssistPurpose = (typeof ASSIST_PURPOSES)[number];

/** Цілі importer, що розпізнають документи диспетчера (лише в обліку витрат). */
export type ImportAiPurpose = 'ORDER_DOCUMENT' | 'CURRICULUM' | 'PROGRAM_HOURS' | 'ABSENCE_TEXT';

/** Будь-яка ціль у рядку обліку витрат importer. */
export type AiUsagePurpose = AssistPurpose | ImportAiPurpose;

/**
 * Як відповідає ШІ зараз: `LIVE` — справжня модель, `DEMO` — детерміновані відповіді-зразки без ключа (лише стенд,
 * «Демо-ШІ»), `OFF` — ціль вимкнено або ШІ не налаштовано (працюють звичайні правила).
 */
export type AiMode = 'LIVE' | 'DEMO' | 'OFF';

/** Хто відповів у рядку обліку: справжній ШІ, демо, тестовий адаптер. */
export type AiProvider = 'anthropic' | 'demo' | 'fake' | 'disabled';

/** GET /api/capabilities (TEACHER, ADMIN, STUDENT). Інші модулі можуть додати свої ключі поруч з `ai`. */
export interface CapabilitiesDto {
  ai: {
    mode: AiMode;
    /** Режим кожної цілі: `OFF`, коли ціль вимкнено, інакше режим постачальника. */
    purposes: Partial<Record<AssistPurpose, AiMode>>;
  };
  [module: string]: unknown;
}

/** Один рядок `GET /api/admin/assist/purposes`. */
export interface AssistPurposeSettingDto {
  purpose: AssistPurpose;
  /** Назва українською від core. */
  title: string;
  enabled: boolean;
  /** DEC-10: у продакшені за замовчуванням увімкнено лише цілі без даних студентів. */
  defaultEnabled: boolean;
  /** Вхід будується з даних студентів (знеособлених). */
  studentData: boolean;
  mode: AiMode;
  updatedAt: Nullable<IsoDateTime>;
  updatedBy: Nullable<string>;
}

/** GET/PUT /api/admin/assist/purposes (ADMIN). `version` — версія всього списку (409 `ASSIST_PURPOSES_CHANGED`). */
export interface AssistPurposesDto {
  version: number;
  providerMode: AiMode;
  purposes: AssistPurposeSettingDto[];
}

/** PUT /api/admin/assist/purposes: частковий список, незгадані цілі лишаються як були. */
export interface AssistPurposesUpdate {
  version: number;
  purposes: Array<{ purpose: AssistPurpose; enabled: boolean }>;
}

/** Рядок `purposes[]` у `GET /api/import/ai/usage`: сьогодні (київський день) за ціллю й постачальником. */
export interface AiPurposeUsageDto {
  purpose: AiUsagePurpose;
  provider: Exclude<AiProvider, 'disabled'>;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/**
 * `GET /api/import/ai/usage` з адитивними полями importer 0b-5a. Поля необовʼязкові: старіший importer (курсовий
 * стенд) їх не має — тоді сторінка показує лише загальні витрати.
 */
export interface AiUsageBreakdownDto extends AiUsageDto {
  mode?: AiMode;
  provider?: AiProvider;
  purposes?: AiPurposeUsageDto[];
}

// ───────────────────────── Ключі ─────────────────────────

export const assistKeys = {
  all: ['assist'] as const,
  capabilities: () => ['assist', 'capabilities'] as const,
  purposes: () => ['assist', 'purposes'] as const,
  /** Той самий ключ, що й віджет витрат імпорту: імпорт інвалідує його після кожного розпізнавання. */
  usage: () => qk.importer.aiUsage(),
};

/** 409 конкурентної зміни перемикачів (core `AdminAssistPurposeController`). */
export const ASSIST_PURPOSES_CHANGED = 'ASSIST_PURPOSES_CHANGED';

// ───────────────────────── Хуки ─────────────────────────

/** Що вміє ШІ для того, хто увійшов. Сервер не кешує (`no-store`); у вебі — хвилина свіжості. */
export function useCapabilities(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: assistKeys.capabilities(),
    queryFn: ({ signal }) => api.get<CapabilitiesDto>('/capabilities', undefined, { signal }),
    staleTime: 60_000,
    enabled: options.enabled ?? true,
  });
}

/**
 * Режим однієї цілі для компонента: `undefined`, поки можливості не відомі (завантаження чи помилка) — тоді
 * компонент не обіцяє ШІ; ціль, якої сервер не назвав, — `OFF`.
 */
export function useAssistMode(purpose: AssistPurpose, options: { enabled?: boolean } = {}): AiMode | undefined {
  const capabilities = useCapabilities(options);
  if (!capabilities.data) return undefined;
  return capabilities.data.ai.purposes[purpose] ?? 'OFF';
}

export function useAssistPurposes() {
  return useQuery({
    queryKey: assistKeys.purposes(),
    queryFn: ({ signal }) => api.get<AssistPurposesDto>('/admin/assist/purposes', undefined, { signal }),
  });
}

const UPDATE_KEY = ['assist', 'purposes', 'update'] as const;

/**
 * Перемикач цілі діє одразу (оптимістично). Запити йдуть по черзі (`scope`), а версія списку береться з кешу в
 * момент відправлення — тож кілька швидких натискань не дають самі собі 409. Чужа зміна між читанням і записом —
 * 409: перемикачі повертаються до стану сервера з поясненням.
 */
export function useUpdateAssistPurpose() {
  const queryClient = useQueryClient();
  const key = assistKeys.purposes();
  return useMutation({
    mutationKey: UPDATE_KEY,
    scope: { id: 'assist-purposes' },
    mutationFn: (change: { purpose: AssistPurpose; enabled: boolean }) => {
      const current = queryClient.getQueryData<AssistPurposesDto>(key);
      if (!current) throw new Error('Налаштування ШІ ще не завантажено.');
      const body: AssistPurposesUpdate = { version: current.version, purposes: [change] };
      return api.put<AssistPurposesDto>('/admin/assist/purposes', body);
    },
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<AssistPurposesDto>(key, (list) => (list ? withSwitch(list, change.purpose, change.enabled) : list));
    },
    onSuccess: (saved) => {
      // поки в черзі є ще натискання, відповідь про них не знає: беремо з неї лише версію
      const pending = queryClient.isMutating({ mutationKey: UPDATE_KEY }) > 1;
      queryClient.setQueryData<AssistPurposesDto>(key, (list) => (pending && list ? { ...list, version: saved.version } : saved));
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) notify.error(STALE_DATA_MESSAGE);
      else notify.error(error, 'Не вдалося змінити налаштування ШІ');
      // після кількох натискань «відкотити одне» неоднозначно: стан перемикачів — із сервера
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: UPDATE_KEY }) <= 1) {
        void queryClient.invalidateQueries({ queryKey: assistKeys.capabilities() });
      }
    },
  });
}

/** Витрати ШІ сьогодні з розбивкою за цілями. */
export function useAiUsageBreakdown() {
  return useQuery({
    queryKey: assistKeys.usage(),
    queryFn: ({ signal }) => api.get<AiUsageBreakdownDto>('/import/ai/usage', undefined, { signal }),
    refetchInterval: 60_000,
  });
}

// ───────────────────────── Чисті функції ─────────────────────────

/**
 * Новий стан списку після перемикання однієї цілі: режим цілі стає `OFF` або режимом постачальника, як рахує core.
 */
export function withSwitch(list: AssistPurposesDto, purpose: AssistPurpose, enabled: boolean): AssistPurposesDto {
  return {
    ...list,
    purposes: list.purposes.map((item) =>
      item.purpose === purpose ? { ...item, enabled, mode: enabled ? list.providerMode : 'OFF' } : item,
    ),
  };
}
