/**
 * Речення й правила панелі доступів куратора (C-08): що сказати про групу одним реченням, що написати під
 * студентом, кому можна видати код і текст нагадування для чату групи (без імен: DEC-37, лише кількість).
 */
import type { AccessCounts, GroupAccessDto, StudentAccessDto } from '@/api/curator-access';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';

/** Хто в списку: усі або ті, хто ще не входить до кабінету. */
export type AccessFilter = 'all' | 'pending';

export function parseAccessFilter(raw: string | null): AccessFilter {
  return raw === 'pending' ? 'pending' : 'all';
}

/** Ще не входять: запрошені, без доступу й вимкнені. */
export const pendingCount = (counts: AccessCounts) => counts.total - counts.connected;

export function filterAccess(rows: readonly StudentAccessDto[], filter: AccessFilter, query: string): StudentAccessDto[] {
  const needle = query.trim().toLocaleLowerCase('uk');
  return rows.filter(
    (row) => (filter === 'all' || row.stage !== 'CONNECTED') && (!needle || row.student.fullName.toLocaleLowerCase('uk').includes(needle)),
  );
}

/**
 * Головне речення поруч із кільцем: «24 з 31 студента вже входять до кабінету.» Нулі не називаємо (DESIGN §7).
 */
export function headline(counts: AccessCounts): string {
  if (counts.total === 0) return 'У групі сьогодні немає студентів.';
  if (counts.connected === counts.total) return `Усі ${countLabel(counts.total, STUDENT_FORMS)} вже входять до кабінету.`;
  if (counts.connected === 0) return 'Ніхто з групи ще не входив до кабінету.';
  const verb = counts.connected === 1 ? 'входить' : 'входять';
  return `${counts.connected} з ${countLabel(counts.total, GENITIVE_STUDENT)} вже ${verb} до кабінету.`;
}

/** «з 31 студента», «з 22 студентів»: після «з» родовий відмінок. */
const GENITIVE_STUDENT = ['студента', 'студентів', 'студентів'] as const;

/** Решта групи одним реченням: «Ще не входять: запрошено 3, без доступу 4, доступ вимкнено в 1.» */
export function restSentence(counts: AccessCounts): string | null {
  const parts: string[] = [];
  if (counts.invited > 0) parts.push(`запрошено ${counts.invited}`);
  if (counts.noAccess > 0) parts.push(`без доступу ${counts.noAccess}`);
  if (counts.disabled > 0) parts.push(`доступ вимкнено в ${counts.disabled}`);
  if (parts.length === 0) return null;
  return `Ще не входять: ${parts.join(', ')}.`;
}

/** Рядок про Telegram; без бота — нічого. */
export function telegramSentence(data: Pick<GroupAccessDto, 'telegram' | 'counts'>): string | null {
  if (data.telegram === 'OFF' || data.counts.total === 0) return null;
  if (data.telegram === 'UNAVAILABLE') return 'Хто підключив бота в Telegram, зараз невідомо: сервіс сповіщень не відповідає.';
  if (data.counts.telegram === 0) return 'Бота в Telegram ще ніхто не підключив.';
  return `Бот у Telegram — у ${data.counts.telegram} з ${data.counts.total}.`;
}

/** Підпис під студентом: стан словами (DESIGN §2: спершу слово, потім колір). */
export function studentLine(row: StudentAccessDto): string {
  switch (row.stage) {
    case 'CONNECTED':
      return row.telegram ? 'Входить до кабінету, бот у Telegram' : 'Входить до кабінету';
    case 'DISABLED':
      return 'Доступ вимкнено';
    case 'INVITED':
      if (row.claim?.state === 'OPEN' && row.account === 'NONE') return `Код видано, діє до ${formatInstant(row.claim.expiresAt)}`;
      return 'Доступ надано через пошту, ще не входили';
    case 'NO_ACCESS':
      if (row.claim?.state === 'EXPIRED') return 'Без доступу: термін коду минув';
      if (row.claim?.state === 'REVOKED') return 'Без доступу: код відкликано';
      if (!row.hasEmail) return 'Без доступу: у списку групи немає пошти';
      return 'Без доступу';
  }
}

/** Код доступу можна видати всім, крім тих, хто вже входить, і тих, кому доступ вимкнено. */
export const canIssueCode = (row: StudentAccessDto) => row.stage === 'INVITED' || row.stage === 'NO_ACCESS';

/** Новий код замінить чинний: перед цим питаємо. */
export const replacesOpenCode = (row: StudentAccessDto) => row.claim?.state === 'OPEN';

/**
 * Текст нагадування для чату групи: лише кількість, без імен (у групових чатах немає персональних даних, DEC-37),
 * адреса сайту й що зробити.
 */
export function reminderText(data: GroupAccessDto, origin: string, telegramOn: boolean): string {
  const pending = pendingCount(data.counts);
  const lines = [
    `Нагадування від куратора групи ${data.group.code}.`,
    `${pending} з ${countLabel(data.counts.total, GENITIVE_STUDENT)} ще не входили до кабінету студента.`,
    `Увійдіть на ${origin} через Google корпоративною поштою коледжу. Якщо вам дали листок з кодом, наведіть камеру на QR-код.`,
  ];
  if (telegramOn) lines.push('Щоб оцінки й заміни приходили в Telegram, відкрийте «Профіль» і підключіть бота.');
  return lines.join('\n');
}
