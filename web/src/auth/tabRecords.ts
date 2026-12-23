import { sessionStorageOrNull } from '@/lib/storage';

/**
 * Записи вкладки (sessionStorage), що належать людині, а не браузеру: журнал дій диспетчера
 * (src/lib/undo/journal.ts), робоча дата панелі (src/stores/date.ts), позначка незбереженої зміни
 * (unsavedChange.ts) і чия це вкладка (accountSwitch.ts). Наступна людина за цим компʼютером не має їх отримати.
 */
const PERSONAL_KEYS = ['rozklad.journal', 'rozklad.working-date', 'rozklad.auth.unsavedChange', 'rozklad.auth.account'] as const;

const cleaners = new Set<() => void>();

/**
 * Стор, що сам пише свій ключ (persist), має ще й забути записи в памʼяті: інакше перша ж зміна стану після виходу
 * записала б їх назад. Реєструє себе сам, бо вхід потрібен і гостю, а стори панелі — ні.
 */
export function onDropTabRecords(clean: () => void): void {
  cleaners.add(clean);
}

/** Прибирає записи людини: вона вийшла або вкладка переходить на інший обліковий запис. */
export function dropTabRecords(storage: Storage | null = sessionStorageOrNull()): void {
  for (const clean of cleaners) clean();
  for (const key of PERSONAL_KEYS) storage?.removeItem(key);
}
