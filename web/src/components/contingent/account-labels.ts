/**
 * Слова доступу студентів до кабінету (S-01): стан облікового запису, групи дій у плані «Надати доступ групі»
 * і речення-підсумки. Чисті функції, щоб тексти перевірялися тестами без рендеру.
 */
import type { GroupAccountsDto, StudentAccountAction, StudentAccountRowDto, StudentAccountState, StudentAccountStateDto } from '@/api/contingent';
import type { StatusKind } from '@/components/ui';
import { countLabel, plural } from '@/lib/labels';
import { STUDENT_FORMS } from './labels';

/** Стан словом і формою (StatusText), не кольором. */
export const ACCOUNT_STATE: Readonly<Record<StudentAccountState, { label: string; kind: StatusKind }>> = {
  NONE: { label: 'Без доступу', kind: 'draft' },
  GRANTED: { label: 'Доступ надано', kind: 'pending' },
  SIGNED_IN: { label: 'Користується', kind: 'done' },
  DISABLED: { label: 'Вимкнено', kind: 'rejected' },
};

/** Розгорнуте пояснення стану в картці студента. */
export const ACCOUNT_STATE_HINT: Readonly<Record<StudentAccountState, string>> = {
  NONE: 'Облікового запису ще немає. Студент увійде через Google з e-mail, вказаним у картці.',
  GRANTED: 'Обліковий запис створено, студент ще не входив. Вхід — через Google з e-mail з картки.',
  SIGNED_IN: 'Студент уже входив у кабінет через Google.',
  DISABLED: 'Доступ вимкнено: увійти студент не може. Історія й оцінки збережені.',
};

export type PlanSection = 'attention' | 'grant' | 'disabled' | 'keep';

const SECTION_OF: Readonly<Record<StudentAccountAction, PlanSection>> = {
  NO_EMAIL: 'attention',
  STAFF_EMAIL: 'attention',
  EMAIL_IN_USE: 'attention',
  FAILED: 'attention',
  CREATE: 'grant',
  LINK: 'grant',
  ENABLE: 'grant',
  KEEP_DISABLED: 'disabled',
  DISABLE: 'disabled',
  KEEP: 'keep',
};

/** Порядок розділів: спершу ті, кому потрібна дія людини. */
export const PLAN_SECTIONS: readonly PlanSection[] = ['attention', 'grant', 'disabled', 'keep'];

export function sectionTitle(section: PlanSection, dryRun: boolean): string {
  switch (section) {
    case 'attention':
      return 'Потрібна ваша увага';
    case 'grant':
      return dryRun ? 'Отримають доступ' : 'Отримали доступ';
    case 'disabled':
      return 'Вимкнено адміністратором';
    case 'keep':
      return 'Уже мали доступ';
  }
}

/** Рядки плану за розділами, порядок у розділі — як у списку групи. */
export function groupPlanRows(rows: readonly StudentAccountRowDto[]): Map<PlanSection, StudentAccountRowDto[]> {
  const map = new Map<PlanSection, StudentAccountRowDto[]>(PLAN_SECTIONS.map((s) => [s, []]));
  for (const row of rows) map.get(SECTION_OF[row.action])?.push(row);
  return map;
}

/** Що станеться (чи сталося) з одним студентом, коротко під його іменем. */
export function actionCaption(row: StudentAccountRowDto, dryRun: boolean): string {
  const email = row.email ?? '';
  switch (row.action) {
    case 'CREATE':
      return dryRun ? `Новий запис для ${email}` : `Створено запис для ${email}`;
    case 'LINK':
      return dryRun ? `Привʼяжемо наявний запис ${email}` : `Привʼязано наявний запис ${email}`;
    case 'ENABLE':
      return dryRun ? 'Увімкнемо вимкнений автоматично запис' : 'Запис знову увімкнено';
    case 'KEEP':
      return email;
    case 'KEEP_DISABLED':
    case 'DISABLE':
      return 'Групове надання його не вмикає — увімкніть у картці, якщо треба';
    case 'NO_EMAIL':
      return 'Немає e-mail — додайте його в картці студента';
    case 'STAFF_EMAIL':
      return `${email} — пошта працівника; вкажіть пошту студента`;
    case 'EMAIL_IN_USE':
      return `${email} уже має інший обліковий запис`;
    case 'FAILED':
      return `Сервіс входу відмовив${row.problem ? ` (${row.problem})` : ''}; спробуйте пізніше`;
  }
}

export function rowName(row: Pick<StudentAccountRowDto, 'lastName' | 'firstName' | 'middleName'>): string {
  return [row.lastName, row.firstName, row.middleName].filter(Boolean).join(' ');
}

const sum = (counts: GroupAccountsDto['counts'], actions: readonly StudentAccountAction[]) =>
  actions.reduce((total, action) => total + (counts[action] ?? 0), 0);

/** Кількість тих, хто отримає (отримав) доступ цим запуском. */
export function grantCount(plan: GroupAccountsDto): number {
  return sum(plan.counts, ['CREATE', 'LINK', 'ENABLE']);
}

/** Одне-два речення про план чи результат замість рядка цифр. */
export function planSummary(plan: GroupAccountsDto): string {
  const grant = grantCount(plan);
  const attention = sum(plan.counts, ['NO_EMAIL', 'STAFF_EMAIL', 'EMAIL_IN_USE', 'FAILED']);
  const keep = plan.counts.KEEP ?? 0;
  const parts: string[] = [];
  if (plan.students.length === 0) return `У ${plan.groupCode} сьогодні немає студентів.`;
  if (grant > 0) {
    parts.push(plan.dryRun ? `Доступ отримають ${countLabel(grant, STUDENT_FORMS)}.` : `Готово: доступ отримали ${countLabel(grant, STUDENT_FORMS)}.`);
  } else if (attention === 0) {
    parts.push(plan.dryRun ? 'Усі, кому можна, уже мають доступ.' : 'Нічого не змінилося: усі, кому можна, уже мають доступ.');
  } else {
    parts.push(plan.dryRun ? 'Нових доступів не буде.' : 'Нових доступів не додано.');
  }
  if (keep > 0 && grant > 0) parts.push(`Уже мали — ${keep}.`);
  if (attention > 0) {
    const verb = plural(attention, ['лишиться', 'лишаться', 'лишаться']);
    parts.push(`Без доступу ${verb} ${countLabel(attention, STUDENT_FORMS)}: дані треба виправити.`);
  }
  return parts.join(' ');
}

/** «Доступ до кабінету мають 20 з 24, уже входили 15.» — над списком групи. */
export function accessSummary(states: readonly StudentAccountStateDto[]): string | null {
  if (states.length === 0) return null;
  const count = (s: StudentAccountState) => states.filter((r) => r.accountState === s).length;
  const signedIn = count('SIGNED_IN');
  const granted = count('GRANTED') + signedIn;
  const disabled = count('DISABLED');
  if (granted === 0 && disabled === 0) return 'Доступу до кабінету студента ще немає ні в кого.';
  const parts = [`Доступ до кабінету мають ${granted} з ${states.length}`];
  if (granted > 0) parts.push(`уже входили ${signedIn}`);
  if (disabled > 0) parts.push(`вимкнено ${disabled}`);
  return `${parts.join(', ')}.`;
}
