import { CalendarDays, Copy, Download, Printer, Share2, Trash } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { generatedStudents } from '@/mocks/fixtures/students';
import { cn } from '@/lib/cn';
import { confirm } from '@/stores/confirm';
import {
  BottomActionBar,
  Button,
  Field,
  FilterSheet,
  Input,
  MoreMenu,
  notify,
  Section,
  SegmentedControl,
  Select,
  StickySubHeader,
  type ResponsiveTableColumn,
  ResponsiveTable,
} from '@/components/ui';

/** Рядок зведення пропусків: згенеровані студенти (не реальні люди), години — детерміновано за індексом. */
interface AbsenceRow {
  id: string;
  name: string;
  subgroup: 1 | 2;
  unexcused: number;
  excused: number;
  average: number;
}

const ROWS: AbsenceRow[] = generatedStudents(8).map((student, index) => ({
  id: String(index + 1),
  name: `${student.lastName} ${student.firstName}`,
  subgroup: index % 2 === 0 ? 1 : 2,
  unexcused: (index * 7) % 23,
  excused: (index * 5) % 9,
  average: Math.round((3 + ((index * 13) % 20) / 10) * 10) / 10,
}));

/** Поріг ризику DEC-20: 20 годин без поважної причини за семестр. */
const RISK_HOURS = 20;

const COLUMNS: Array<ResponsiveTableColumn<AbsenceRow>> = [
  { id: 'name', header: 'Студент', cell: (row) => row.name },
  { id: 'subgroup', header: 'Підгрупа', cell: (row) => row.subgroup, numeric: true, width: '6rem' },
  { id: 'unexcused', header: 'Без причини, год', cell: (row) => row.unexcused, numeric: true },
  { id: 'excused', header: 'З причиною, год', cell: (row) => row.excused, numeric: true },
  { id: 'average', header: 'Середній бал', cell: (row) => row.average.toFixed(1), numeric: true },
];

function Demo({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-3 rounded-panel border border-default bg-surface p-4', className)}>
      <h3 className="text-ui font-semibold text-primary">{title}</h3>
      {children}
    </div>
  );
}

/**
 * Примітиви телефона (DESIGN.md §11.11): таблиця, що ніколи не їде вбік, фільтри в шторці, дії «⋯» шторкою,
 * липкий підзаголовок і панель «Зберегти» над нижніми вкладками. Звузьте вікно до 360 px, щоб побачити
 * телефонні варіанти (меню «⋯» стає шторкою лише на дотиковому екрані).
 */
export function ResponsiveDemos() {
  const [narrow, setNarrow] = useState<'stack' | 'scroll'>('stack');
  const [subgroup, setSubgroup] = useState('all');
  const [query, setQuery] = useState('');
  const [state, setState] = useState<'data' | 'empty'>('data');
  const [dirty, setDirty] = useState(3);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('uk');
    return ROWS.filter(
      (row) =>
        (subgroup === 'all' || String(row.subgroup) === subgroup) && (!needle || row.name.toLocaleLowerCase('uk').includes(needle)),
    );
  }, [query, subgroup]);
  const activeCount = (subgroup === 'all' ? 0 : 1) + (query.trim() ? 1 : 0);
  const rows = state === 'empty' ? [] : filtered;

  return (
    <Section
      id="responsive"
      title="Телефон"
      description="Примітиви для 360 px: таблиця без прокрутки сторінки, фільтри й дії в шторках, липкий підзаголовок, панель «Зберегти». Діалог вужче 768 px — шторка знизу (розділ «Шари»)."
      actions={
        <SegmentedControl
          aria-label="Таблиця на телефоні"
          size="sm"
          value={narrow}
          onValueChange={setNarrow}
          options={[
            { value: 'stack', label: 'Список' },
            { value: 'scroll', label: 'Прокрутка' },
          ]}
        />
      }
    >
      <div className="flex min-w-0 flex-col gap-0 rounded-panel border border-default bg-surface px-4 pb-4">
        <StickySubHeader title="4КІ1 · Пропуски за листопад" className="bg-surface">
          <MoreMenu
            label="Дії зі зведенням"
            items={[
              { label: 'Завантажити XLSX', icon: <Download aria-hidden="true" />, onSelect: () => notify.success('Файл готується (демо)') },
              { label: 'Друк', icon: <Printer aria-hidden="true" />, onSelect: () => notify.info('Друк (демо)') },
              { label: 'Поділитися посиланням', icon: <Share2 aria-hidden="true" />, onSelect: () => notify.info('Посилання скопійовано (демо)') },
              { label: 'Копіювати таблицю', icon: <Copy aria-hidden="true" />, disabled: true },
              {
                label: 'Видалити чернетку',
                icon: <Trash aria-hidden="true" />,
                tone: 'danger',
                separatorBefore: true,
                onSelect: () => void confirm({ title: 'Видалити чернетку звіту?', tone: 'danger', confirmLabel: 'Видалити' }),
              },
            ]}
          />
        </StickySubHeader>

        <div className="flex flex-wrap items-end justify-between gap-3 pt-2 pb-3">
          <FilterSheet
            activeCount={activeCount}
            onReset={() => {
              setSubgroup('all');
              setQuery('');
            }}
            resultLabel={`Показати ${filtered.length}`}
          >
            <Field label="Підгрупа">
              <Select
                value={subgroup}
                onValueChange={setSubgroup}
                options={[
                  { value: 'all', label: 'Уся група' },
                  { value: '1', label: '1 підгрупа' },
                  { value: '2', label: '2 підгрупа' },
                ]}
              />
            </Field>
            <Field label="Студент">
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Прізвище" />
            </Field>
          </FilterSheet>
          <SegmentedControl
            aria-label="Стан таблиці"
            size="sm"
            value={state}
            onValueChange={setState}
            options={[
              { value: 'data', label: 'Дані' },
              { value: 'empty', label: 'Порожньо' },
            ]}
          />
        </div>

        <ResponsiveTable
          caption="4КІ1: пропуски за листопад"
          columns={COLUMNS}
          rows={rows}
          getRowId={(row) => row.id}
          narrow={narrow}
          surface="surface"
          mobileRow={(row) => ({
            title: row.name,
            caption: `${row.subgroup} підгрупа · середній ${row.average.toFixed(1)}`,
            trailing:
              row.unexcused >= RISK_HOURS ? (
                <span className="font-[650] text-danger">
                  {row.unexcused} год<span className="sr-only">, понад поріг {RISK_HOURS} год</span>
                </span>
              ) : (
                `${row.unexcused} год`
              ),
          })}
          empty={<p className="py-6 text-center text-ui text-secondary">Пропусків за листопад немає.</p>}
        />
      </div>

      <Demo title="Липка панель дій (над нижніми вкладками вужче 1024 px)">
        <p className="text-ui text-secondary">
          Панель стоїть у потоці сторінки: прокрутіть донизу — вона прилипне над вкладками, а в кінці сторінки стане на місце.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" iconStart={<CalendarDays aria-hidden="true" className="size-4" />} onClick={() => setDirty((count) => count + 1)}>
            Змінити ще клітинку
          </Button>
        </div>
        <BottomActionBar label="Збереження відмітки" status={dirty > 0 ? `Змінено клітинок: ${dirty}` : 'Усе збережено'}>
          <Button disabled={dirty === 0} onClick={() => setDirty(0)}>
            Скасувати
          </Button>
          <Button
            variant="primary"
            disabled={dirty === 0}
            onClick={() => {
              setDirty(0);
              notify.success('Збережено (демо)');
            }}
          >
            Зберегти
          </Button>
        </BottomActionBar>
      </Demo>
    </Section>
  );
}
