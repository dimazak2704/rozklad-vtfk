import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GradebookLabelDto, GradebookMarkDto } from '@/api/types';
import type { CellValue } from '@/components/gradebook/editing';
import { GRADE_SCALES, type GradeScaleRange } from '@/components/gradebook/grid-model';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { MarkPickerSheet, type CellPickerProps } from './MarkPickerSheet';

const mark = (code: string, meaning: string, extra: Partial<GradebookMarkDto> = {}): GradebookMarkDto => ({
  id: `mark-${code}`,
  scope: 'COLLEGE',
  code,
  meaning,
  absence: false,
  absenceHours: null,
  averageMode: 'IGNORE',
  numericValue: null,
  colorToken: null,
  builtin: true,
  active: true,
  position: 1,
  version: 0,
  ...extra,
});

const MARKS = [mark('н', 'відсутній', { absence: true }), mark('зв', 'звільнений', { position: 2 }), mark('з', 'зараховано', { position: 3 })];

const label = (id: string, name: string, extra: Partial<GradebookLabelDto> = {}): GradebookLabelDto => ({
  id,
  scope: 'TEACHER',
  target: 'CELL',
  name,
  meaning: `${name}: пояснення`,
  colorToken: 'accent',
  active: true,
  position: 1,
  version: 0,
  ...extra,
});

function renderCell(options: { value?: CellValue | null; scale?: GradeScaleRange | null; labels?: GradebookLabelDto[]; extra?: Partial<CellPickerProps> } = {}) {
  const onChange = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <TooltipProvider>
      <MarkPickerSheet
        open
        onOpenChange={onOpenChange}
        studentName="Студент01 Ім"
        marks={MARKS}
        cell={{
          description: '19.11 пара 3 · шкала 1–5',
          value: options.value ?? null,
          scale: options.scale === undefined ? GRADE_SCALES.FIVE : options.scale,
          labels: options.labels ?? [],
          onChange,
          ...options.extra,
        }}
      />
    </TooltipProvider>,
  );
  return { onChange, onOpenChange, dialog: screen.getByRole('dialog', { name: 'Студент01 Ім' }) };
}

beforeAll(() => {
  // vaul ловить вказівник на шторці; jsdom цього не вміє
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});

afterEach(() => vi.useRealTimers());

describe('MarkPickerSheet: клітинка журналу', () => {
  it('оцінки шкали клавішами від найвищої; поточна натиснута й у фокусі', () => {
    const { dialog } = renderCell({ value: { grade: 4, markCode: null, comment: null, labelId: null } });
    const keys = within(within(dialog).getByRole('group', { name: 'Оцінки' })).getAllByRole('button');
    expect(keys.map((key) => key.textContent)).toEqual(['5', '4', '3', '2', '1']);
    const current = within(dialog).getByRole('button', { name: '4, стоїть зараз: зняти' });
    expect(current).toHaveAttribute('aria-pressed', 'true');
    expect(current).toHaveFocus();
    expect(within(dialog).getByText('19.11 пара 3 · шкала 1–5')).toBeInTheDocument();
  });

  it('дотик до оцінки закриває шторку й записує; пропуск прибирає оцінку', async () => {
    const user = userEvent.setup();
    const { dialog, onChange, onOpenChange } = renderCell({ value: { grade: null, markCode: 'н', comment: null, labelId: null } });
    await user.click(within(dialog).getByRole('button', { name: '5' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onChange).toHaveBeenCalledWith({ grade: 5, markCode: null });
  });

  it('позначки з назвою для читача екрана; поточна — «стоїть зараз»', async () => {
    const user = userEvent.setup();
    const { dialog, onChange } = renderCell({ value: { grade: 5, markCode: null, comment: null, labelId: null } });
    const group = within(dialog).getByRole('group', { name: 'Позначки' });
    expect(within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['«н», відсутній', '«зв», звільнений', '«з», зараховано']);
    await user.click(within(group).getByRole('button', { name: '«н», відсутній' }));
    expect(onChange).toHaveBeenCalledWith({ grade: null, markCode: 'н' });
  });

  it('12-бальна: сітка 4 × 3; стрілки ходять клавішами, вниз — на ряд нижче', async () => {
    const user = userEvent.setup();
    const { dialog } = renderCell({ scale: GRADE_SCALES.TWELVE });
    const group = within(dialog).getByRole('group', { name: 'Оцінки' });
    expect(within(group).getAllByRole('button')).toHaveLength(12);
    within(group).getByRole('button', { name: '12' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(within(group).getByRole('button', { name: '11' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(group).getByRole('button', { name: '7' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(within(group).getByRole('button', { name: '1' })).toHaveFocus();
  });

  it('з клавіатури: «1» і «2» підряд — 12, одразу після другої цифри', () => {
    const { dialog, onChange } = renderCell({ scale: GRADE_SCALES.TWELVE });
    const key = within(dialog).getByRole('button', { name: '12' });
    fireEvent.keyDown(key, { key: '1' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(key, { key: '2' });
    expect(onChange).toHaveBeenCalledWith({ grade: 12, markCode: null });
  });

  it('з клавіатури: «1» з 1–12 ставиться після паузи', () => {
    vi.useFakeTimers();
    const { dialog, onChange } = renderCell({ scale: GRADE_SCALES.TWELVE });
    fireEvent.keyDown(within(dialog).getByRole('button', { name: '12' }), { key: '1' });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(onChange).toHaveBeenCalledWith({ grade: 1, markCode: null });
  });

  it('з клавіатури: «н» — одразу (інших кодів на «н» немає), «з» чекає, чи не буде «зв»', () => {
    vi.useFakeTimers();
    const { dialog, onChange } = renderCell();
    const key = within(dialog).getByRole('button', { name: '5' });
    fireEvent.keyDown(key, { key: 'Н' });
    expect(onChange).toHaveBeenLastCalledWith({ grade: null, markCode: 'н' });
    fireEvent.keyDown(key, { key: 'з' });
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(key, { key: 'в' });
    expect(onChange).toHaveBeenLastCalledWith({ markCode: 'зв' });
  });

  it('набір у коментарі не ставить оцінок', async () => {
    const user = userEvent.setup();
    const { dialog, onChange } = renderCell();
    await user.type(within(dialog).getByRole('textbox', { name: 'Коментар' }), '5 н');
    expect(onChange).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти коментар' }));
    expect(onChange).toHaveBeenCalledWith({ comment: '5 н' });
  });

  it('100-бальна: оцінка числом з поясненням помилки', async () => {
    const user = userEvent.setup();
    const { dialog, onChange } = renderCell({ scale: GRADE_SCALES.HUNDRED });
    expect(within(dialog).queryByRole('group', { name: 'Оцінки' })).not.toBeInTheDocument();
    const input = within(dialog).getByRole('textbox', { name: 'Оцінка числом' });
    await user.type(input, '120');
    await user.click(within(dialog).getByRole('button', { name: 'Поставити' }));
    expect(within(dialog).getByText('Оцінка в цьому журналі — від 0 до 100.')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, '87{Enter}');
    expect(onChange).toHaveBeenCalledWith({ grade: 87, markCode: null });
  });

  it('мітка клітинки ставиться й знімається, шторка лишається відкритою; чужа — лише якщо вже стоїть', async () => {
    const user = userEvent.setup();
    const labels = [label('l1', 'Відпрацьовано'), label('l2', 'Чужа', { foreign: true }), label('l3', 'Студента', { target: 'STUDENT' })];
    const { dialog, onChange, onOpenChange } = renderCell({ labels, value: { grade: 5, markCode: null, comment: null, labelId: null } });
    const list = within(dialog).getByRole('list', { name: 'Мітки клітинки' });
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: /Відпрацьовано/ }));
    expect(onChange).toHaveBeenCalledWith({ labelId: 'l1' });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('очистити, історія й усі оцінки студента', async () => {
    const user = userEvent.setup();
    const onHistory = vi.fn();
    const onStudent = vi.fn();
    const { dialog, onChange } = renderCell({ value: { grade: 3, markCode: null, comment: null, labelId: null }, extra: { onHistory, onStudent } });
    await user.click(within(dialog).getByRole('button', { name: 'Історія' }));
    expect(onHistory).toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Усі оцінки студента' }));
    expect(onStudent).toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Очистити' }));
    expect(onChange).toHaveBeenCalledWith({ grade: null, markCode: null });
  });

  it('порожня клітинка: «Очистити» немає', () => {
    const { dialog } = renderCell();
    expect(within(dialog).queryByRole('button', { name: 'Очистити' })).not.toBeInTheDocument();
  });
});

describe('MarkPickerSheet: перекличка', () => {
  it('як і раніше: «Присутній» і позначки, вибір закриває шторку', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    const onOpenChange = vi.fn();
    render(<MarkPickerSheet open onOpenChange={onOpenChange} studentName="Студент02 Ім" current="н" marks={MARKS} onPick={onPick} />);
    const list = screen.getByRole('list', { name: 'Позначки' });
    expect(within(list).getByRole('button', { name: /відсутній/ })).toHaveAttribute('aria-current', 'true');
    await user.click(within(list).getByRole('button', { name: /Присутній/ }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onPick).toHaveBeenCalledWith(null);
    expect(screen.queryByRole('group', { name: 'Оцінки' })).not.toBeInTheDocument();
  });
});
