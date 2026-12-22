import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { TemplateLessonDto, TimetableVersionDto, VersionDiffDto } from '@/api/types';
import { TEACHERS } from '@/mocks/fixtures';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { renderWithProviders } from '@/test/render';
import { DiffView } from './DiffView';
import { INITIAL_DIFF_STATE, movedKind, type DiffViewState } from './model/diff';

const lesson = (patch: Partial<TemplateLessonDto>): TemplateLessonDto => ({
  id: 'l',
  weekday: 4,
  pair: 3,
  parity: 'BOTH',
  group: { id: 'g-4ki2', code: '4КІ2', course: 4 },
  subgroup: 0,
  discipline: { id: 'd-ukr', name: 'Українська мова', shortName: 'Укр.мова', color: null },
  teacher: null,
  room: null,
  lessonKind: 'MIXED',
  pinned: false,
  online: false,
  ...patch,
});

const version = (id: string, name: string, status: TimetableVersionDto['status']): TimetableVersionDto =>
  ({ id, name, status, semesterId: 's', source: 'MANUAL', lessonCount: 0 }) as unknown as TimetableVersionDto;

describe('порівняння версій: що сталося з парою', () => {
  it('інший слот — «Переміщено», той самий слот з іншою аудиторією — «Інша аудиторія», аудиторія там, де не було, — «Аудиторію призначено»', () => {
    const room = (name: string) => ({ id: name, name, type: 'CLASSROOM' as const });
    expect(movedKind(lesson({ weekday: 1, pair: 4 }), lesson({ weekday: 1, pair: 1 }))).toBe('moved');
    expect(movedKind(lesson({ parity: 'NUMERATOR' }), lesson({ parity: 'DENOMINATOR' }))).toBe('moved');
    expect(movedKind(lesson({ room: room('301') }), lesson({ room: room('108') }))).toBe('room');
    expect(movedKind(lesson({ room: room('301') }), lesson({ room: null }))).toBe('room');
    expect(movedKind(lesson({ room: null }), lesson({ room: room('108') }))).toBe('roomAssigned');
  });

  it('лічильники перемикача рахують кожен вид окремо — як підсумок генерації', async () => {
    const diff: VersionDiffDto = {
      added: [],
      removed: [],
      moved: [
        { from: lesson({ id: 'a', weekday: 1, pair: 4, room: { id: '301', name: '301', type: 'CLASSROOM' } }), to: lesson({ id: 'a2', weekday: 1, pair: 1, room: { id: '10', name: '10', type: 'CLASSROOM' } }) },
        { from: lesson({ id: 'b' }), to: lesson({ id: 'b2', room: { id: '108', name: '108', type: 'CLASSROOM' } }) },
      ],
    };
    server.use(http.get(apiPath('/admin/timetable/versions/:a/diff/:b'), () => HttpResponse.json(diff)));
    renderWithProviders(
      <DiffView
        versions={[version('pub', 'Розклад 2025/26', 'PUBLISHED'), version('gen', 'Згенеровано', 'DRAFT')]}
        target={version('gen', 'Згенеровано', 'DRAFT')}
        today="2026-11-10"
        baseId="pub"
        onBaseChange={vi.fn()}
        onShowInGrid={vi.fn()}
      />,
    );
    const rows = await screen.findAllByRole('listitem');
    const filter = screen.getByRole('radiogroup', { name: 'Які зміни показати' });
    expect(within(filter).getByRole('radio', { name: 'Переміщено 1' })).toBeInTheDocument();
    expect(within(filter).getByRole('radio', { name: 'Аудиторію призначено 1' })).toBeInTheDocument();
    expect(within(filter).queryByRole('radio', { name: /Інша аудиторія/ })).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent(/Аудиторію призначено.*чт 3, ауд.\s108/);
  });
});

describe('порівняння версій: підписи викладачів', () => {
  // w10 planning-4: «СТП · Кренцін» поруч із «ФВ · Бурбела О. С.», хоч у сітці обидва з ініціалами
  it('ініціали беремо з каталогу, як у сітці, і за ними можна шукати', async () => {
    const teacher = TEACHERS.find((t) => t.shortName === 'Кренцін')!;
    const diff: VersionDiffDto = {
      added: [lesson({ id: 'a', teacher: { id: teacher.id, shortName: teacher.shortName } as TemplateLessonDto['teacher'] }), lesson({ id: 'b' })],
      removed: [],
      moved: [],
    };
    server.use(http.get(apiPath('/admin/timetable/versions/:a/diff/:b'), () => HttpResponse.json(diff)));
    const user = userEvent.setup();
    const list = [version('pub', 'Розклад 2025/26', 'PUBLISHED'), version('gen', 'Згенеровано', 'DRAFT')];
    renderWithProviders(<DiffView versions={list} target={list[1]!} today="2026-11-10" baseId="pub" onBaseChange={vi.fn()} onShowInGrid={vi.fn()} />);
    expect(await screen.findByText(/^Укр\.мова · Кренцін\sМ\.\sД\.$/)).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Пошук у змінах' }), 'Кренцін М. Д.');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('порівняння версій: повернення з сітки', () => {
  const diff: VersionDiffDto = {
    added: [lesson({ id: 'add-1ea1', group: { id: 'g-1ea1', code: '1ЕА1', course: 1 }, discipline: { id: 'd-phys', name: 'Фізика', shortName: 'Фіз.', color: null } })],
    removed: [],
    moved: [{ from: lesson({ id: 'm', weekday: 1 }), to: lesson({ id: 'moved-4ki2', weekday: 2 }) }],
  };
  const versions = [version('pub', 'Розклад 2025/26', 'PUBLISHED'), version('gen', 'Згенеровано', 'DRAFT')];

  /** Як TimetablePage: стан порівняння в батька, DiffView між сіткою й порівнянням розмонтовується. */
  function Host({ onShow }: { onShow: (id: string) => void }) {
    const [state, setState] = useState<DiffViewState>(INITIAL_DIFF_STATE);
    const [mode, setMode] = useState<'diff' | 'grid'>('diff');
    const [back, setBack] = useState<{ lessonId: string; nonce: number } | null>(null);
    if (mode === 'grid') {
      return (
        <button type="button" onClick={() => setMode('diff')}>
          Назад
        </button>
      );
    }
    return (
      <DiffView
        versions={versions}
        target={versions[1]!}
        today="2026-11-10"
        baseId="pub"
        onBaseChange={vi.fn()}
        state={state}
        onStateChange={setState}
        returnTo={back}
        onShowInGrid={(target) => {
          onShow(target.id);
          setBack((previous) => ({ lessonId: target.id, nonce: (previous?.nonce ?? 0) + 1 }));
          setMode('grid');
        }}
      />
    );
  }

  it('пошук і вид змін лишаються, а фокус повертається на «Показати в сітці» того самого рядка', async () => {
    server.use(http.get(apiPath('/admin/timetable/versions/:a/diff/:b'), () => HttpResponse.json(diff)));
    const user = userEvent.setup();
    const onShow = vi.fn();
    renderWithProviders(<Host onShow={onShow} />);
    await screen.findAllByRole('listitem');
    await user.type(screen.getByRole('searchbox', { name: 'Пошук у змінах' }), '4КІ2');
    const row = screen.getByRole('listitem');
    await user.click(within(row).getByRole('button', { name: 'Показати в сітці' }));
    expect(onShow).toHaveBeenCalledWith('moved-4ki2');

    await user.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByRole('searchbox', { name: 'Пошук у змінах' })).toHaveValue('4КІ2');
    const back = await screen.findByRole('listitem');
    expect(back).toHaveTextContent('Переміщено');
    expect(within(back).getByRole('button', { name: 'Показати в сітці' })).toHaveFocus();
  });

  it('без цілі повернення фокус не забирається', async () => {
    server.use(http.get(apiPath('/admin/timetable/versions/:a/diff/:b'), () => HttpResponse.json(diff)));
    renderWithProviders(
      <DiffView versions={versions} target={versions[1]!} today="2026-11-10" baseId="pub" onBaseChange={vi.fn()} onShowInGrid={vi.fn()} />,
    );
    await screen.findAllByRole('listitem');
    expect(document.body).toHaveFocus();
  });
});
