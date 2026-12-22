import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FIXTURE_LESSON } from '@/mocks/fixtures/lesson-options';
import { renderWithProviders } from '@/test/render';
import { FieldError, LessonPicker, PairPicker } from './NewChangePickers';

describe('NewChangePickers', () => {
  it('кнопки пар: натискання — коротка заливка без зсуву, обрана тоншає на крок, а помилка описує групу', () => {
    renderWithProviders(
      <>
        <PairPicker pairs={[1, 2, 3]} slots={undefined} selected={[2]} busy={new Map([[3, 'ТОЕ']])} onToggle={vi.fn()} errorId="pairs-error" />
        <FieldError id="pairs-error" text="Оберіть пару" />
      </>,
    );
    expect(screen.getByRole('group', { name: 'Номери пар' })).toHaveAccessibleDescription('Оберіть пару');
    const free = screen.getByRole('button', { name: '1 пара' });
    const chosen = screen.getByRole('button', { name: '2 пара' });
    const busy = screen.getByRole('button', { name: /^3 пара, у групи вже ТОЕ$/ });
    expect(free).toHaveClass('active:bg-active');
    expect(busy).toHaveClass('active:bg-active');
    expect(chosen).toHaveClass('bg-selected', 'active:bg-selected-hover');
    for (const button of [free, chosen, busy]) expect(button.className).not.toMatch(/scale|translate/);
    expect(screen.getByText('Оберіть пару').closest('[data-field-error]')).not.toBeNull();
  });

  it('пари групи: натискання підсвічує, вимкнена (скасована) пара — ні; помилку чути з групи', () => {
    const changed = { ...FIXTURE_LESSON, id: 'changed', pair: 4, kind: 'CANCELLED' as const, changeId: 'c-1' };
    renderWithProviders(
      <>
        <LessonPicker
          lessons={[FIXTURE_LESSON, changed]}
          mode="teacher"
          decided={new Set()}
          selectedId={null}
          groupChosen
          loading={false}
          failed={false}
          onSelect={vi.fn()}
          teacherName={(teacher) => teacher.shortName}
          errorId="lesson-error"
        />
        <FieldError id="lesson-error" text="Оберіть пару групи" />
      </>,
    );
    expect(screen.getByRole('radiogroup', { name: 'Пари групи' })).toHaveAccessibleDescription('Оберіть пару групи');
    const [open, done] = screen.getAllByRole('radio');
    expect(open).toHaveClass('active:bg-active');
    // :active на вимкненій кнопці не спрацьовує: варіант active: пропускає :disabled (interaction.css)
    expect(done).toBeDisabled();
  });

  it('пара з опублікованого розпорядження: обрати можна, і видно, звідки вона; «вичитано» — лише звичайної пари', () => {
    const lessons = [
      { ...FIXTURE_LESSON, id: 'published', kind: 'SUBSTITUTED' as const, changeId: 'c-1' },
      { ...FIXTURE_LESSON, id: 'cancelled', pair: 4, kind: 'CANCELLED' as const, changeId: 'c-2' },
      { ...FIXTURE_LESSON, id: 'plain', pair: 5 },
    ];
    const picker = (mode: 'teacher' | 'finished') => (
      <LessonPicker
        lessons={lessons}
        mode={mode}
        decided={new Set()}
        selectedId={null}
        groupChosen
        loading={false}
        failed={false}
        onSelect={vi.fn()}
        teacherName={(teacher) => teacher.shortName}
      />
    );
    const { unmount } = renderWithProviders(picker('teacher'));
    const [published, cancelled, plain] = screen.getAllByRole('radio') as [HTMLElement, HTMLElement, HTMLElement];
    expect(published).toBeEnabled();
    expect(published).toHaveTextContent(/· із розпорядження$/);
    expect(cancelled).toBeDisabled();
    expect(cancelled).toHaveTextContent(/· пари не буде$/);
    expect(plain).toBeEnabled();
    expect(plain).not.toHaveTextContent(/розпорядження|змінено/);
    unmount();
    renderWithProviders(picker('finished'));
    const [changed, , regular] = screen.getAllByRole('radio') as [HTMLElement, HTMLElement, HTMLElement];
    expect(changed).toBeDisabled();
    expect(changed).toHaveTextContent(/· уже змінено$/);
    expect(regular).toBeEnabled();
  });

  it('пара з неопублікованим рішенням: «вже є рішення», обрати не можна', () => {
    renderWithProviders(
      <LessonPicker
        lessons={[FIXTURE_LESSON, { ...FIXTURE_LESSON, id: 'free', pair: 5 }]}
        mode="teacher"
        decided={new Set([FIXTURE_LESSON.id])}
        selectedId={null}
        groupChosen
        loading={false}
        failed={false}
        onSelect={vi.fn()}
        teacherName={(teacher) => teacher.shortName}
      />,
    );
    const [decided, free] = screen.getAllByRole('radio') as [HTMLElement, HTMLElement];
    expect(decided).toBeDisabled();
    expect(decided).toHaveTextContent(/· вже є рішення$/);
    expect(free).toBeEnabled();
  });

  it('форма вже сказала, що пара з розпорядження, — у рядку це не повторюється', () => {
    renderWithProviders(
      <LessonPicker
        lessons={[{ ...FIXTURE_LESSON, kind: 'SUBSTITUTED', changeId: 'c-1' }]}
        mode="teacher"
        decided={new Set()}
        selectedId={null}
        groupChosen
        loading={false}
        failed={false}
        onSelect={vi.fn()}
        teacherName={(teacher) => teacher.shortName}
        allPublished
      />,
    );
    expect(screen.getByRole('radio')).toBeEnabled();
    expect(screen.getByRole('radio')).not.toHaveTextContent('із розпорядження');
  });

  it('без помилки група нічим не описана', () => {
    renderWithProviders(<PairPicker pairs={[1]} slots={undefined} selected={[]} busy={new Map()} onToggle={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Номери пар' })).not.toHaveAttribute('aria-describedby');
  });
});
