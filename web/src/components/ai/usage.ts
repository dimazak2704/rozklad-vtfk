/**
 * Чисті функції сторінки «ШІ»: рядок стану цілі й підсумок дня з розбивки витрат importer.
 */
import type { AiMode, AiPurposeUsageDto, AiUsageBreakdownDto, AssistPurposeSettingDto } from '@/api/assist';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';

export const CALL_FORMS = ['виклик', 'виклики', 'викликів'] as const;

/** Долари з центами: `$0.05`. */
export const usd = (value: number): string => `$${value.toFixed(2)}`;

/** Рядок під назвою цілі: режим, сьогоднішні виклики й хто змінював. */
export function purposeLine(
  item: AssistPurposeSettingDto,
  providerMode: AiMode,
  usage: readonly AiPurposeUsageDto[] | undefined,
): string {
  const today = (usage ?? []).filter((row) => row.purpose === item.purpose);
  const calls = today.reduce((sum, row) => sum + row.calls, 0);
  const cost = today.reduce((sum, row) => sum + row.costUsd, 0);
  const parts: string[] = [];
  if (!item.enabled) parts.push(providerMode === 'OFF' ? 'Вимкнено' : 'Вимкнено, працюють звичайні правила');
  else if (providerMode === 'DEMO') parts.push('Демо-ШІ');
  else if (providerMode === 'OFF') parts.push('Увімкнено, але ключ ШІ не налаштовано');
  else parts.push('Увімкнено');
  if (calls > 0) {
    parts.push(cost > 0 ? `сьогодні ${countLabel(calls, CALL_FORMS)}, ${usd(cost)}` : `сьогодні ${countLabel(calls, CALL_FORMS)}`);
  }
  if (item.updatedAt) parts.push(`змінено ${formatInstant(item.updatedAt)}${item.updatedBy ? `, ${item.updatedBy}` : ''}`);
  return parts.join(' · ');
}

/** Підсумок дня з розбивки (у importer вони збігаються); без розбивки — загальні цифри. */
export function dayTotals(usage: AiUsageBreakdownDto): { calls: number; costUsd: number } {
  if (!usage.purposes) return { calls: usage.today.calls, costUsd: usage.today.costUsd };
  return {
    calls: usage.purposes.reduce((sum, row) => sum + row.calls, 0),
    costUsd: usage.purposes.reduce((sum, row) => sum + row.costUsd, 0),
  };
}
