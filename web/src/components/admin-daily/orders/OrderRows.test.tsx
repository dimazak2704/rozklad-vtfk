import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OrderDto, OrderItemDto, OrderRowType } from '@/api/types';
import { setMockTelegram } from '@/mocks/features';
import { renderWithProviders } from '@/test/render';
import { CorrectionChanges } from './Correction';
import { OrderRowChange, OrderRows } from './OrderRows';

const order = {
  items: [
    { id: 'i1', groupCode: '4КІ1', pairLabel: '2', rowType: 'REPLACEMENT', fromDiscipline: 'СТП', fromTeacher: 'Кренцін', reasonText: 'Зв.зам.', toDiscipline: 'НДКС', toTeacher: 'Непийвода', roomText: '6', changeId: null },
    { id: 'i2', groupCode: '1ТК1', pairLabel: '1', rowType: 'CANCELLATION', fromDiscipline: 'Ін. мова', fromTeacher: 'Крисак Л. (п.)', reasonText: 'Відп.', toDiscipline: null, toTeacher: null, roomText: null, changeId: null },
    { id: 'i3', groupCode: '1ОП2', pairLabel: '4', rowType: 'ADDITIONAL', fromDiscipline: null, fromTeacher: null, reasonText: null, toDiscipline: 'БЖ', toTeacher: 'Погосян', roomText: '403', changeId: null },
  ],
  roomChanges: [{ id: 'r1', groupCode: '2КІ1', pairLabel: '3', rowType: 'ROOM_CHANGE', fromDiscipline: null, fromTeacher: null, reasonText: null, toDiscipline: null, toTeacher: null, roomText: '304/309', changeId: null }],
  notes: ['Групи 4КІ навчаються дистанційно.'],
} as unknown as OrderDto;

describe('рядки розпорядження на телефоні', () => {
  it('кожен рядок — читабельним реченням: що було (закреслено), що стало, причина й аудиторія', () => {
    renderWithProviders(<OrderRows order={order} />);
    const rows = within(screen.getByRole('list', { name: 'Рядки розпорядження' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('4КІ1, 2 пара');
    expect(within(rows[0] as HTMLElement).getByText('СТП · Кренцін').tagName).toBe('S');
    expect(rows[0]).toHaveTextContent('НДКС · Непийвода');
    expect(rows[0]).toHaveTextContent('Зв.зам. · ауд. 6');
    expect(rows[1]).toHaveTextContent('пари не буде');
    expect(rows[2]).toHaveTextContent('Додатково: БЖ · Погосян');
    expect(screen.getByRole('region', { name: 'Заміна аудиторій' })).toHaveTextContent('2КІ1, 3 пара — ауд. 304/309');
    expect(screen.getByText('Групи 4КІ навчаються дистанційно.')).toBeInTheDocument();
  });

  it('заголовок «Заміна аудиторій» — другого рівня: на сторінці над ним лише h1', () => {
    renderWithProviders(<OrderRows order={order} />);
    expect(screen.getByRole('heading', { name: 'Заміна аудиторій' })).toHaveProperty('tagName', 'H2');
  });
});

type Texts = Partial<Pick<OrderItemDto, 'pairLabel' | 'fromDiscipline' | 'fromTeacher' | 'reasonText' | 'toDiscipline' | 'toTeacher' | 'roomText'>>;

function rowOf(rowType: OrderRowType, texts: Texts): OrderItemDto {
  return { id: rowType, groupCode: '4ОП1', pairLabel: '1', fromDiscipline: null, fromTeacher: null, reasonText: null, toDiscipline: null, toTeacher: null, roomText: null, changeId: null, rowType, ...texts };
}

const FROM = { fromDiscipline: 'ЗУ', fromTeacher: 'Ємельяненко' };
const TO = { toDiscipline: 'ФК', toTeacher: 'Феліксов' };

/** Тексти — як їх зберігає core (OrderRowComposer); закреслено лише заняття, якого не буде. */
const WORDS: Array<[name: string, item: OrderItemDto, text: string, struck: string | null]> = [
  ['заміна', rowOf('REPLACEMENT', { ...FROM, ...TO }), 'ЗУ · Ємельяненко → ФК · Феліксов', 'ЗУ · Ємельяненко'],
  ['скасування', rowOf('CANCELLATION', { ...FROM, toDiscipline: 'Пари не буде' }), 'ЗУ · Ємельяненко пари не буде', 'ЗУ · Ємельяненко'],
  ['додаткова', rowOf('ADDITIONAL', { fromDiscipline: 'ДОДАТКОВО', ...TO }), 'Додатково: ФК · Феліксов', null],
  ['блок', rowOf('BLOCK', FROM), 'Блок пар: ЗУ · Ємельяненко', null],
  ['блок замість іншої пари (паперове)', rowOf('BLOCK', { ...FROM, ...TO }), 'ЗУ · Ємельяненко → Блок пар: ФК · Феліксов', 'ЗУ · Ємельяненко'],
  ['додатковий блок (паперове)', rowOf('BLOCK', { fromDiscipline: 'ДОДАТКОВО', ...TO }), 'Блок пар: ФК · Феліксов', null],
  ['вичитано', rowOf('FINISHED', { ...FROM, reasonText: 'Вичит.' }), 'ЗУ · Ємельяненко вичитано, пари не буде', 'ЗУ · Ємельяненко'],
  ['вичитано, натомість інша', rowOf('FINISHED', { ...FROM, ...TO }), 'ЗУ · Ємельяненко вичитано → ФК · Феліксов', 'ЗУ · Ємельяненко'],
  ['за розкладом', rowOf('AS_SCHEDULED', { fromDiscipline: 'За розкладом' }), 'За розкладом', null],
  ['інша аудиторія', rowOf('ROOM_CHANGE', FROM), 'Інша аудиторія: ЗУ · Ємельяненко', null],
  ['обʼєднання підгруп', rowOf('MERGE_SUBGROUPS', { ...FROM, ...TO }), 'ЗУ · Ємельяненко → обидві підгрупи: ФК · Феліксов', 'ЗУ · Ємельяненко'],
];

describe('кожен вид рядка сказано словами', () => {
  it.each(WORDS)('%s', (_name, item, text, struck) => {
    const { container } = renderWithProviders(<OrderRowChange item={item} />);
    expect(container).toHaveTextContent(new RegExp(`^${text}$`));
    expect([...container.querySelectorAll('s')].map((node) => node.textContent)).toEqual(struck ? [struck] : []);
  });

  it('таблиця охоплює всі види рядків', () => {
    const all: Record<OrderRowType, true> = {
      REPLACEMENT: true, CANCELLATION: true, ADDITIONAL: true, BLOCK: true, FINISHED: true, AS_SCHEDULED: true, ROOM_CHANGE: true, MERGE_SUBGROUPS: true,
    };
    expect(new Set(WORDS.map(([, item]) => item.rowType))).toEqual(new Set(Object.keys(all)));
  });

  it('кілька пар — «2–3 пари» і в списку, і в рядках виправлення; «Вичит.» під словом «вичитано» не повторюється', () => {
    const block = rowOf('BLOCK', { ...FROM, pairLabel: '2-3', roomText: '204' });
    const finished = rowOf('FINISHED', { ...FROM, reasonText: 'Вичит.' });
    const empty = { ...order, items: [], roomChanges: [], notes: [] };
    const correction = { ...empty, items: [block, finished] };
    renderWithProviders(
      <>
        <OrderRows order={correction} />
        <CorrectionChanges published={empty} correction={correction} />
      </>,
    );
    const list = within(screen.getByRole('list', { name: 'Рядки розпорядження' })).getAllByRole('listitem');
    expect(list[0]).toHaveTextContent('4ОП1, 2–3 париБлок пар: ЗУ · Ємельяненкоауд. 204');
    expect(list[1]).not.toHaveTextContent('Вичит.');
    const changed = within(screen.getByRole('list', { name: 'Нові чи змінені рядки' })).getAllByRole('listitem');
    expect(changed[0]).toHaveTextContent('4ОП1, 2–3 париБлок пар: ЗУ · Ємельяненко, ауд. 204');
    expect(changed[1]).toHaveTextContent('вичитано, пари не буде');
  });

  it('кому піде виправлення: без бота — лист викладачам з обліковим записом, групам нічого; з ботом — групам теж', async () => {
    const empty = { ...order, items: [], roomChanges: [], notes: [], number: 60 };
    const changes = <CorrectionChanges published={empty} correction={{ ...empty, items: order.items }} />;
    const { unmount } = renderWithProviders(changes);
    expect(
      await screen.findByText(/викладачі цих рядків, які мають обліковий запис, отримають лист «Виправлено розпорядження №60»/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/групи й викладачі/)).not.toBeInTheDocument();
    unmount();

    setMockTelegram(true);
    renderWithProviders(changes);
    expect(await screen.findByText(/групи й викладачі цих рядків отримають «Виправлено розпорядження №60»/)).toBeInTheDocument();
  });
});
