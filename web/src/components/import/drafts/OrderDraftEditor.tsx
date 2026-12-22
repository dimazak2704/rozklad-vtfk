import { useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, Save, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type OrderDraft, type OrderDraftRow, useSaveOrderDraft } from '@/api/import';
import { isApiError, STALE_DATA_MESSAGE } from '@/api/errors';
import { qk } from '@/api/queryKeys';
import type { OrderKind, OrderRowType, Uuid } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { Button, Field, IconButton, Input, Select, Textarea, notify } from '@/components/ui';
import { confirm } from '@/stores/confirm';
import { FormAlert } from '@/components/catalog/FormParts';
import { useUnsavedPart } from '../unsaved';
import { OrderProblems } from './OrderProblems';

/** Типи рядків розпорядження (DOMAIN §8) — усі до одного: тип без назви лишав би список у рядку порожнім. */
const ROW_TYPE_NAMES: Record<OrderRowType, string> = {
  REPLACEMENT: 'Заміна',
  CANCELLATION: 'Пари не буде',
  ADDITIONAL: 'Додатково',
  BLOCK: 'Блок пар',
  FINISHED: 'Вичитано',
  AS_SCHEDULED: 'За розкладом',
  MERGE_SUBGROUPS: 'Обʼєднання підгруп',
  ROOM_CHANGE: 'Заміна аудиторії',
};
/** «За текстом» — сервер визначить тип сам. */
const ROW_TYPES: ReadonlyArray<{ value: OrderRowType | 'AUTO'; label: string }> = [
  { value: 'AUTO', label: 'За текстом' },
  ...(Object.entries(ROW_TYPE_NAMES) as [OrderRowType, string][]).map(([value, label]) => ({ value, label })),
];

type TextField = 'groupCode' | 'pairLabel' | 'fromDiscipline' | 'fromTeacher' | 'reasonText' | 'toDiscipline' | 'toTeacher' | 'roomText';

const COLUMNS: ReadonlyArray<{ field: TextField; label: string; width: string }> = [
  { field: 'groupCode', label: 'Група', width: 'w-20' },
  { field: 'pairLabel', label: 'Пара', width: 'w-14' },
  { field: 'fromDiscipline', label: 'За розкладом: дисципліна', width: 'w-28' },
  { field: 'fromTeacher', label: 'За розкладом: викладач', width: 'w-32' },
  { field: 'reasonText', label: 'Причина', width: 'w-24' },
  { field: 'toDiscipline', label: 'По заміні: дисципліна', width: 'w-28' },
  { field: 'toTeacher', label: 'По заміні: викладач', width: 'w-32' },
  { field: 'roomText', label: 'Ауд', width: 'w-16' },
];

interface EditableRow extends OrderDraftRow {
  key: number;
  /** Тип рядка; AUTO — сервер визначить за текстом. */
  chosenType: OrderRowType | 'AUTO';
  /** Тип вибрав адміністратор у цьому редакторі; інакше правка тексту повертає «За текстом». */
  typeChosen: boolean;
}

const WEEKDAY_LABELS = ['НЕДІЛЯ', 'ПОНЕДІЛОК', 'ВІВТОРОК', 'СЕРЕДА', 'ЧЕТВЕР', "П'ЯТНИЦЯ", 'СУБОТА'] as const;

/** «ЧЕТВЕР» для дати YYYY-MM-DD (без часового поясу: дата календарна). */
function weekdayLabelOf(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  return WEEKDAY_LABELS[day] ?? null;
}

/** Надрукований день тижня збігається з датою (регістр, апостроф і пробіли не важать). */
function sameWeekday(printed: string, expected: string): boolean {
  const key = (text: string) => text.replace(/[ʼ'’`\s]/g, '').toLocaleUpperCase('uk');
  return key(printed) === key(expected);
}

type ParityChoice = 'CALENDAR' | 'ЧИСЕЛЬНИК' | 'ЗНАМЕННИК';

const PARITIES: ReadonlyArray<{ value: ParityChoice; label: string }> = [
  { value: 'CALENDAR', label: 'Як у календарі' },
  { value: 'ЧИСЕЛЬНИК', label: 'ЧИСЕЛЬНИК' },
  { value: 'ЗНАМЕННИК', label: 'ЗНАМЕННИК' },
];

const parityChoice = (label: string | null | undefined): ParityChoice => {
  const upper = (label ?? '').trim().toLocaleUpperCase('uk');
  return upper === 'ЧИСЕЛЬНИК' || upper === 'ЗНАМЕННИК' ? upper : 'CALENDAR';
};

const blank = (text: string | null | undefined) => (text && text.trim() !== '' ? text.trim() : null);

const KINDS: ReadonlyArray<{ value: OrderKind; label: string }> = [
  { value: 'ORDER', label: 'Розпорядження' },
  { value: 'AMENDMENT', label: 'Доповнення' },
];

/** Номер із поля: порожньо — не розпізнано (сервер не дасть застосувати), інакше ціле число. */
const parseNumber = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null);

/** Чого бракує в заголовку з самого початку: поля позначені одразу, а не після невдалого збереження. */
function missingHeader(draft: OrderDraft): Record<string, string> {
  return {
    ...(draft.number == null ? { number: 'Номер не розпізнано — впишіть його з оригіналу' } : {}),
    ...(draft.date == null ? { date: 'Дату не розпізнано — впишіть її з оригіналу' } : {}),
    ...(draft.kind === 'AMENDMENT' && draft.parentNumber == null ? { parentNumber: 'Впишіть номер розпорядження, яке доповнюють' } : {}),
  };
}

interface OrderDraftEditorProps {
  jobId: Uuid;
  /** Версія, з якою прочитано ці рядки: чужі правки після неї дадуть 409, а не зникнуть. */
  version: number;
  draft: OrderDraft;
  /** Що сервер просить виправити, перш ніж застосувати. */
  problems?: readonly string[];
  /** Рядки в завданні вже не ті, з якими редактор відкрили. */
  changed?: boolean;
  /** Імпорт уже застосували: введене видно, але зберегти його не можна. */
  locked?: boolean;
  /** Перечитати завдання й відкрити редактор зі свіжими рядками. */
  onReload: () => Promise<void>;
  onDone: () => void;
}

/**
 * Звірка розпорядження, прочитаного з фото чи з Word: заголовок (вид, номер, дата) і кожен рядок можна виправити,
 * рядок — додати чи видалити, а потім зберегти. Прочитане ШІ без звірки й розпорядження без номера чи дати
 * застосувати не можна (сервер тримає імпорт у NEEDS_REVIEW).
 */
export function OrderDraftEditor({ jobId, version, draft, problems = [], changed = false, locked = false, onReload, onDone }: OrderDraftEditorProps) {
  const queryClient = useQueryClient();
  const [outdated, setOutdated] = useState(false);
  const [reloading, setReloading] = useState(false);
  const save = useSaveOrderDraft(jobId);
  const [nextKey, setNextKey] = useState(draft.rows.length);
  const [rows, setRows] = useState<EditableRow[]>(() =>
    draft.rows.map((row, index) => ({ ...row, key: index, chosenType: row.rowType, typeChosen: false })),
  );
  const [notes, setNotes] = useState(draft.notes.join('\n'));
  // заголовок теж читає ШІ: без номера й дати core розпорядження не прийме
  const [number, setNumber] = useState(draft.number != null ? String(draft.number) : '');
  const [date, setDate] = useState(draft.date ?? '');
  const [kind, setKind] = useState<OrderKind>(draft.kind);
  const [parentNumber, setParentNumber] = useState(draft.parentNumber != null ? String(draft.parentNumber) : '');
  // день тижня, парність і підпис — як надруковано; день тижня звіряємо з датою одразу
  const [weekdayLabel, setWeekdayLabel] = useState(draft.weekdayLabel ?? '');
  const [parity, setParity] = useState<ParityChoice>(parityChoice(draft.parityLabel));
  const [signatoryPosition, setSignatoryPosition] = useState(draft.signatoryPosition ?? '');
  const [signatoryName, setSignatoryName] = useState(draft.signatoryName ?? '');
  const expectedWeekday = weekdayLabelOf(date);
  const weekdayMismatch =
    expectedWeekday !== null && weekdayLabel.trim() !== '' && !sameWeekday(weekdayLabel, expectedWeekday)
      ? `За датою це ${expectedWeekday} — перевірте дату або день тижня.`
      : null;
  const [errors, setErrors] = useState<Record<string, string>>(() => missingHeader(draft));
  /** Поле виправляють: стара помилка під ним більше не правда. */
  const clearError = (field: string) =>
    setErrors((current) => (field in current ? Object.fromEntries(Object.entries(current).filter(([key]) => key !== field)) : current));

  const snapshot = JSON.stringify([rows.map(({ key: _key, ...row }) => row), notes, number, date, kind, parentNumber, weekdayLabel, parity, signatoryPosition, signatoryName]);
  const [initial] = useState(snapshot);
  const dirty = snapshot !== initial;
  useUnsavedPart('draft', dirty);

  // відкрили, щоб виправити: фокус — на першому позначеному полі, а якщо все заповнено — на самій формі
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    const target = region.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? region.current;
    target?.focus();
  }, []);

  const cancel = async () => {
    if (
      dirty &&
      !(await confirm({
        title: 'Закрити без збереження?',
        description: 'Введені зміни буде втрачено.',
        confirmLabel: 'Закрити',
        cancelLabel: 'Повернутися до рядків',
        tone: 'danger',
      }))
    ) {
      return;
    }
    onDone();
  };

  const reload = async () => {
    if (
      dirty &&
      !(await confirm({
        title: 'Показати свіжі рядки?',
        description: 'Введені зміни буде втрачено.',
        confirmLabel: 'Показати свіжі рядки',
        cancelLabel: 'Повернутися до рядків',
        tone: 'danger',
      }))
    ) {
      return;
    }
    setReloading(true);
    await onReload();
    setReloading(false);
  };

  const update = (key: number, patch: Partial<EditableRow>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  /** Правка тексту: тип, який адміністратор не вибирав сам, знову визначить сервер за текстом. */
  const updateText = (row: EditableRow, field: TextField, value: string) =>
    update(row.key, row.typeChosen || row.chosenType === 'ROOM_CHANGE' ? { [field]: value } : { [field]: value, chosenType: 'AUTO' });

  const addRow = () => {
    setRows((current) => [
      ...current,
      { key: nextKey, section: 'CHANGES', groupCode: '', pairLabel: '', rowType: 'REPLACEMENT', chosenType: 'AUTO', typeChosen: false },
    ]);
    setNextKey((key) => key + 1);
  };

  const submit = async () => {
    setErrors({});
    setOutdated(false);
    try {
      const updated = await save.mutateAsync({
        version,
        number: parseNumber(number),
        kind,
        parentNumber: kind === 'AMENDMENT' ? parseNumber(parentNumber) : null,
        date: date === '' ? null : date,
        weekdayLabel: blank(weekdayLabel),
        parityLabel: parity === 'CALENDAR' ? null : parity,
        rows: rows.map((row) => ({
          section: row.chosenType === 'ROOM_CHANGE' ? 'ROOM_CHANGES' : 'CHANGES',
          groupCode: row.groupCode.trim(),
          pairLabel: row.pairLabel.trim(),
          rowType: row.chosenType === 'AUTO' ? null : row.chosenType,
          fromDiscipline: blank(row.fromDiscipline),
          fromTeacher: blank(row.fromTeacher),
          reasonText: blank(row.reasonText),
          toDiscipline: blank(row.toDiscipline),
          toTeacher: blank(row.toTeacher),
          roomText: blank(row.roomText),
        })),
        notes: notes.split('\n').map((note) => note.trim()).filter((note) => note !== ''),
        signatoryPosition: blank(signatoryPosition),
        signatoryName: blank(signatoryName),
      });
      // збережене ще може мати зауваження (дата не збігається з днем тижня): їх видно над документом
      notify.success('Рядки збережено', { description: updated.canApply ? 'Тепер розпорядження можна застосувати.' : 'Лишилося виправити позначене.' });
      onDone();
    } catch (error) {
      if (isApiError(error) && error.isStaleData) {
        // чи змінилися саме рядки, видно лише зі свіжого завдання; ті самі рядки можна зберегти ще раз
        await queryClient.invalidateQueries({ queryKey: qk.importer.job(jobId) });
        setOutdated(true);
        return;
      }
      if (isApiError(error) && error.errors.length > 0) setErrors(error.fieldErrors());
      notify.error(error, 'Не вдалося зберегти рядки');
    }
  };

  return (
    <section ref={region} tabIndex={-1} data-save-region aria-label="Звірка рядків розпорядження" className="flex flex-col gap-3 outline-none">
      <OrderProblems problems={problems} />
      <p className="text-ui text-secondary">
        Порівняйте кожен рядок з оригіналом: виправте групу, пару, прізвища й аудиторії, видаліть зайве. Тип «За текстом»
        визначиться сам за правилами розпорядження («Вичит.» без заміни — вичитано, діапазон пар — блок); коли ви правите
        текст рядка, його тип знову визначається за текстом, доки ви не виберете тип самі.
      </p>
      <fieldset className="grid gap-3 sm:grid-cols-4">
        <legend className="mb-2 text-ui font-semibold text-primary">Заголовок розпорядження</legend>
        <Field label="Вид" error={errors.kind}>
          <Select<OrderKind> value={kind} onValueChange={setKind} options={KINDS} />
        </Field>
        <Field label="Номер" required error={errors.number}>
          <Input
            inputMode="numeric"
            value={number}
            onChange={(event) => {
              setNumber(event.target.value);
              clearError('number');
            }}
          />
        </Field>
        <Field label="Дата" required error={errors.date}>
          <DateInput
            value={date}
            onChange={(value) => {
              setDate(value);
              clearError('date');
            }}
          />
        </Field>
        {kind === 'AMENDMENT' ? (
          <Field label="Доповнює розпорядження №" required error={errors.parentNumber}>
            <Input
              inputMode="numeric"
              value={parentNumber}
              onChange={(event) => {
                setParentNumber(event.target.value);
                clearError('parentNumber');
              }}
            />
          </Field>
        ) : null}
        <Field label="День тижня" error={errors.weekdayLabel ?? weekdayMismatch} hint="Як надруковано; порожньо — за датою">
          <Input value={weekdayLabel} onChange={(event) => setWeekdayLabel(event.target.value)} maxLength={20} />
        </Field>
        <Field label="Чисельник / знаменник" error={errors.parityLabel} hint="Перевіряється за календарем під час застосування">
          <Select<ParityChoice> value={parity} onValueChange={setParity} options={PARITIES} />
        </Field>
        <Field label="Посада в підписі" error={errors.signatoryPosition}>
          <Input value={signatoryPosition} onChange={(event) => setSignatoryPosition(event.target.value)} maxLength={200} />
        </Field>
        <Field label="Імʼя в підписі" error={errors.signatoryName} hint="Як надруковано, навіть з одруком">
          <Input value={signatoryName} onChange={(event) => setSignatoryName(event.target.value)} maxLength={200} />
        </Field>
      </fieldset>
      {/* relative: невидимий текст «Дії» в останній колонці інакше виштовхує за край усю сторінку на телефоні */}
      <div className="relative overflow-x-auto rounded-tag border border-default">
        <table className="w-full min-w-[64rem] border-collapse text-caption">
          <caption className="sr-only">Рядки розпорядження для звірки</caption>
          <thead>
            <tr className="bg-sunken text-start">
              <th scope="col" className="px-2 py-1.5 text-start font-semibold">
                №
              </th>
              {COLUMNS.map((column) => (
                <th key={column.field} scope="col" className="px-1 py-1.5 text-start font-semibold">
                  {column.label}
                </th>
              ))}
              <th scope="col" className="px-1 py-1.5 text-start font-semibold">
                Тип
              </th>
              <th scope="col" className="px-1 py-1.5">
                <span className="sr-only">Дії</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.key} className="border-t border-separator align-top">
                <td className="px-2 py-1.5 text-muted figures">{index + 1}</td>
                {COLUMNS.map((column) => {
                  const error = errors[`rows[${index}].${column.field}`];
                  return (
                    <td key={column.field} className="px-1 py-1">
                      <Input
                        size="sm"
                        className={column.width}
                        aria-label={`${column.label}, рядок ${index + 1}`}
                        aria-invalid={error ? true : undefined}
                        title={error}
                        value={row[column.field] ?? ''}
                        onChange={(event) => updateText(row, column.field, event.target.value)}
                      />
                    </td>
                  );
                })}
                <td className="px-1 py-1">
                  <Select<OrderRowType | 'AUTO'>
                    size="sm"
                    aria-label={`Тип, рядок ${index + 1}`}
                    value={row.chosenType}
                    onValueChange={(value) => update(row.key, { chosenType: value, typeChosen: value !== 'AUTO' })}
                    options={ROW_TYPES}
                    className="w-44"
                  />
                </td>
                <td className="px-1 py-1">
                  <IconButton
                    label={`Видалити рядок ${index + 1}`}
                    size="sm"
                    icon={<Trash2 aria-hidden="true" className="size-4" />}
                    onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button size="sm" variant="ghost" className="self-start" onClick={addRow} iconStart={<Plus aria-hidden="true" className="size-4" />}>
        Додати рядок
      </Button>
      <label className="flex flex-col gap-1 text-ui font-semibold text-primary">
        Примітки (кожна з нового рядка)
        <Textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </label>
      {locked ? (
        <FormAlert message="Імпорт уже застосував хтось інший, тож ваших правок зберегти не можна." />
      ) : outdated && !changed ? (
        <FormAlert message={STALE_DATA_MESSAGE} />
      ) : outdated ? (
        <div className="flex flex-col items-start gap-2">
          <FormAlert message="Ці рядки щойно змінив хтось інший, тому ваші правки не збережено. Вони ще тут: запишіть потрібне, тоді відкрийте свіжі рядки й внесіть його знову." />
          <Button size="sm" variant="secondary" loading={reloading} onClick={() => void reload()} iconStart={<RefreshCw aria-hidden="true" className="size-4" />}>
            Показати свіжі рядки
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button data-save-action variant="primary" disabled={locked} loading={save.isPending} onClick={() => void submit()} iconStart={<Save aria-hidden="true" className="size-4" />}>
          Зберегти звірені рядки
        </Button>
        <Button variant="secondary" disabled={save.isPending} onClick={() => void cancel()} iconStart={<Undo2 aria-hidden="true" className="size-4" />}>
          Скасувати
        </Button>
      </div>
    </section>
  );
}
