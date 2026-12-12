import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CompletenessRing } from './CompletenessRing';
import { arcPath, completenessSentence, profileSteps, roleLabels, subgroupLabel, type ProfileStepsInput } from './profile-model';

const STUDENT: ProfileStepsInput = {
  audience: 'STUDENT',
  teacherLinked: false,
  isTeacher: false,
  studentLinked: true,
  emailStatus: null,
  telegramEnabled: true,
  telegramBound: false,
};
const TEACHER: ProfileStepsInput = { ...STUDENT, audience: 'STAFF', isTeacher: true, teacherLinked: true, studentLinked: false, emailStatus: 'VERIFIED' };

describe('пункти заповненості профілю', () => {
  it('студент: привʼязка до студента й Telegram; без бота — лише привʼязка', () => {
    expect(profileSteps(STUDENT).map((s) => [s.id, s.done])).toEqual([
      ['student-link', true],
      ['telegram', false],
    ]);
    expect(profileSteps({ ...STUDENT, telegramEnabled: false }).map((s) => s.id)).toEqual(['student-link']);
  });

  it('викладач: викладач, пошта, Telegram; пошта без відповіді сервера — без пункту', () => {
    expect(profileSteps({ ...TEACHER, telegramBound: true }).map((s) => [s.id, s.done])).toEqual([
      ['teacher-link', true],
      ['email', true],
      ['telegram', true],
    ]);
    expect(profileSteps({ ...TEACHER, emailStatus: null }).map((s) => s.id)).toEqual(['teacher-link', 'telegram']);
  });

  it('диспетчер без викладача: лише пошта (кільця не буде)', () => {
    expect(profileSteps({ ...TEACHER, isTeacher: false, teacherLinked: false }).map((s) => s.id)).toEqual(['email']);
  });

  it('речення — перший незроблений крок, або «усе готово»; пошта MISSING і UNVERIFIED — різні поради', () => {
    expect(completenessSentence(profileSteps(STUDENT))).toMatch(/^Підключіть бота: оцінки й заміни/);
    expect(completenessSentence(profileSteps({ ...STUDENT, telegramBound: true }))).toMatch(/^Усе готово/);
    expect(completenessSentence(profileSteps({ ...TEACHER, emailStatus: 'MISSING' }))).toMatch(/немає e-mail/);
    expect(completenessSentence(profileSteps({ ...TEACHER, emailStatus: 'UNVERIFIED' }))).toMatch(/через Google/);
  });
});

describe('кільце заповненості', () => {
  it('сегмент на пункт, «1/2» і доступна назва; готовий Telegram — колір add', () => {
    const { rerender, container } = render(<CompletenessRing steps={profileSteps(STUDENT)} />);
    expect(screen.getByRole('img', { name: 'Профіль готовий: 1 з 2' })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-step]')).toHaveLength(2);
    expect(container.querySelector('[data-step="telegram"]')).toHaveAttribute('data-done', 'false');
    const list = screen.getByRole('list');
    expect(within(list).getByText(/Telegram підключено/)).toHaveTextContent('ще ні');

    rerender(<CompletenessRing steps={profileSteps({ ...STUDENT, telegramBound: true })} />);
    expect(screen.getByRole('img', { name: 'Профіль готовий: 2 з 2' })).toBeInTheDocument();
    const telegram = container.querySelector('[data-step="telegram"] path[pathLength="1"]');
    // підключено наживо: сегмент домальовується; уже готовий раніше пункт — ні
    expect(telegram).toHaveClass('anim-mark-draw');
    expect(container.querySelector('[data-step="student-link"] path[pathLength="1"]')).not.toHaveClass('anim-mark-draw');
  });

  it('готове на першому показі — без руху', () => {
    const { container } = render(<CompletenessRing steps={profileSteps({ ...STUDENT, telegramBound: true })} />);
    expect(container.querySelector('.anim-mark-draw')).toBeNull();
  });

  it('дуга: велика дуга лише понад 180°', () => {
    expect(arcPath(7, 173)).toContain(' 0 0 1 ');
    expect(arcPath(7, 233)).toContain(' 0 1 1 ');
  });
});

describe('ролі', () => {
  it('студент із групою й підгрупою, викладач-куратор-диспетчер', () => {
    expect(roleLabels({ roles: ['STUDENT'], student: { id: 's', groupId: 'g', groupCode: '4КІ1', subgroups: [1], subgroupAssignments: [{ disciplineId: null, number: 1 }] } })).toEqual(['Студент 4КІ1, 1 підгрупа']);
    expect(roleLabels({ roles: ['STUDENT'] })).toEqual(['Студент']);
    expect(roleLabels({ roles: ['ADMIN', 'TEACHER'], curatedGroups: [{ id: 'g', code: '4КІ1' }] })).toEqual(['Викладач', 'Куратор 4КІ1', 'Диспетчер']);
  });

  it('підгрупи словами', () => {
    expect(subgroupLabel([])).toBeNull();
    expect(subgroupLabel([2])).toBe('2 підгрупа');
    expect(subgroupLabel([1, 2])).toBe('1 і 2 підгрупи');
  });
});
