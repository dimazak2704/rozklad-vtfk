/**
 * Заповненість профілю: короткий перелік того, без чого кабінет працює гірше, з реальних даних (а не «відсоток
 * заради відсотка»). Кожен пункт людина може довести до кінця сама або знає, кого попросити.
 */
import type { MeCuratedGroup, MeStudent } from '@/api/me';
import type { EmailAddressStatus, Role } from '@/api/types';

export type ProfileStepId = 'teacher-link' | 'student-link' | 'email' | 'telegram';

export interface ProfileStep {
  id: ProfileStepId;
  /** Що має бути, у формі завершеного стану: «Telegram підключено». */
  label: string;
  /** Що зробити, поки не готово: одне речення. */
  todo: string;
  done: boolean;
}

export interface ProfileStepsInput {
  audience: 'STAFF' | 'STUDENT';
  /** Персонал: обліковий запис повʼязаний з викладачем (`/api/me` → `teacher`). */
  teacherLinked: boolean;
  /** Персонал без викладача, але з роллю диспетчера: пунктів викладача в нього немає. */
  isTeacher: boolean;
  /** Студент: обліковий запис повʼязаний зі студентом (`extensions.student`). */
  studentLinked: boolean;
  /** Стан адреси для листів (лише персонал; `null` — сервер листів не відповів, пункту немає). */
  emailStatus: EmailAddressStatus | null;
  /** Бот увімкнено на сервері: без бота Telegram-пункту немає зовсім. */
  telegramEnabled: boolean;
  /** Telegram привʼязано. */
  telegramBound: boolean;
}

/** Пункти заповненості для ролі; кільце показуємо, лише коли пунктів щонайменше два. */
export function profileSteps(input: ProfileStepsInput): ProfileStep[] {
  const steps: ProfileStep[] = [];
  if (input.audience === 'STUDENT') {
    steps.push({
      id: 'student-link',
      label: 'Обліковий запис повʼязаний зі студентом',
      todo: 'Попросіть куратора привʼязати обліковий запис до вас у списку групи.',
      done: input.studentLinked,
    });
  } else {
    if (input.isTeacher) {
      steps.push({
        id: 'teacher-link',
        label: 'Обліковий запис повʼязаний з викладачем',
        todo: 'Попросіть диспетчера повʼязати обліковий запис з вашим прізвищем у розкладі.',
        done: input.teacherLinked,
      });
    }
    if (input.emailStatus) {
      steps.push({
        id: 'email',
        label: 'Пошта для листів підтверджена',
        todo:
          input.emailStatus === 'MISSING'
            ? 'На обліковому записі немає e-mail: попросіть навчальну частину додати корпоративну адресу.'
            : 'Увійдіть один раз через Google з адресою для листів — і листи почнуть приходити.',
        done: input.emailStatus === 'VERIFIED',
      });
    }
  }
  // Telegram має сенс лише тоді, коли є кому надсилати: студенту чи викладачу (не диспетчеру без викладача)
  const telegramTarget = input.audience === 'STUDENT' || input.isTeacher;
  if (input.telegramEnabled && telegramTarget) {
    steps.push({
      id: 'telegram',
      label: 'Telegram підключено',
      todo: input.audience === 'STUDENT' ? 'Підключіть бота: оцінки й заміни приходитимуть в особистий чат.' : 'Підключіть бота: запити на заміну прийдуть у Telegram.',
      done: input.telegramBound,
    });
  }
  return steps;
}

/** Одне речення про стан: «Усе готово» або що лишилось першим. */
export function completenessSentence(steps: readonly ProfileStep[]): string {
  const next = steps.find((step) => !step.done);
  return next ? next.todo : 'Усе готово: кабінет знає, хто ви, і куди надсилати сповіщення.';
}

// ───────────────────────── Ролі ─────────────────────────

export interface RoleLabelsInput {
  roles: readonly Role[];
  /** Групи, де людина куратор (DEC-05: похідна роль). */
  curatedGroups?: readonly MeCuratedGroup[];
  /** Студент: група й підгрупи з `extensions.student`. */
  student?: MeStudent | null;
}

/** «1 підгрупа», «1 і 2 підгрупи»; без підгруп — нічого (уся група). */
export function subgroupLabel(subgroups: readonly number[]): string | null {
  if (subgroups.length === 0) return null;
  if (subgroups.length === 1) return `${subgroups[0]} підгрупа`;
  return `${subgroups.slice(0, -1).join(', ')} і ${subgroups.at(-1)} підгрупи`;
}

/** Підписи ролей у порядку важливості для людини: хто вона в коледжі, потім похідні ролі. */
export function roleLabels({ roles, curatedGroups = [], student = null }: RoleLabelsInput): string[] {
  const labels: string[] = [];
  if (roles.includes('STUDENT')) {
    if (student) {
      const sub = subgroupLabel(student.subgroups);
      labels.push(`Студент ${student.groupCode}${sub ? `, ${sub}` : ''}`);
    } else {
      labels.push('Студент');
    }
  }
  if (roles.includes('TEACHER')) labels.push('Викладач');
  for (const group of curatedGroups) labels.push(`Куратор ${group.code}`);
  if (roles.includes('ADMIN')) labels.push('Диспетчер');
  return labels;
}


// ───────────────────────── Кільце ─────────────────────────

export const RING_SIZE = 72;
export const RING_STROKE = 6;
const RADIUS = (RING_SIZE - RING_STROKE) / 2;
/** Проміжок між сегментами, градусів: сегменти читаються як окремі кроки, а не як відсоток; один сегмент — повне коло. */
export function ringGapDeg(total: number): number {
  return total > 1 ? 14 : 0;
}

function point(angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [RING_SIZE / 2 + RADIUS * Math.cos(rad), RING_SIZE / 2 + RADIUS * Math.sin(rad)];
}

/** Дуга кола від `from` до `to` градусів (0 — зверху, за годинниковою стрілкою). */
export function arcPath(from: number, to: number): string {
  const [x0, y0] = point(from);
  const [x1, y1] = point(to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

