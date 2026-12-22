import { useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCatalogOptions, type CatalogEntity, type CatalogRow } from '@/api/catalog';
import { isApiError, STALE_DATA_MESSAGE } from '@/api/errors';
import { supportsAlias, useSaveImportOptions, useSaveMappings, type ImportJob } from '@/api/import';
import { qk } from '@/api/queryKeys';
import type { MappingType } from '@/api/types';
import { applyServerErrors } from '@/components/catalog/forms';
import { FormAlert } from '@/components/catalog/FormParts';
import { Disclosure } from '@/components/ui/Disclosure';
import { Badge, Button, Combobox, EmptyState, RowActions, notify, type ComboboxOption, type RowAction } from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { formatTeacherName } from '@/lib/teacher-name';
import {
  catalogUnavailable,
  canCreate,
  decisionKey,
  decisionRows,
  isComplete,
  savedDecision,
  toMapping,
  type Decision,
  type EntityReportRow,
  type MappingAction,
} from './decisions';
import { ENTITY_ACCUSATIVE, ROW_TYPE_LABEL, scorePercent } from './labels';
import { useUnsavedPart } from './unsaved';

const CATALOG_OF = {
  TEACHER: 'teachers',
  DISCIPLINE: 'disciplines',
  GROUP: 'groups',
  ROOM: 'rooms',
} as const satisfies Record<MappingType, CatalogEntity>;

/**
 * Рішення щодо назв, яких немає в каталозі: зіставити з наявним записом, запамʼятати написання як
 * псевдонім (тоді наступний імпорт розпізнає його сам) або створити новий запис. Зберігаються разом.
 */
export function MappingPanel({ job }: { job: ImportJob }) {
  // до поділу за видом: без каталогу не звірено назв жодного файлу, і розпорядження теж
  if (catalogUnavailable(job)) return <CatalogRecheck job={job} />;
  if (job.kind === 'ORDER_DOCUMENT') return <OrderMatching job={job} />;
  return <MappingForm job={job} />;
}

/**
 * Файл читали, коли сервер розкладу не відповідав: назв ще не звірено, тож «усе знайдено» було б неправдою. Порожній
 * список рішень просить сервер звірити ще раз; збережені рішення лишаються.
 */
function CatalogRecheck({ job }: { job: ImportJob }) {
  const save = useSaveMappings(job.id);
  const [problem, setProblem] = useState<string | null>(null);
  const region = useRef<HTMLDivElement>(null);

  const recheck = async () => {
    setProblem(null);
    // після перевірки ця кнопка зникає: фокус лишаємо на вкладці, а не губимо на початку сторінки
    const tab = region.current?.closest<HTMLElement>('[role="tabpanel"]');
    try {
      const updated = await save.mutateAsync([]);
      tab?.focus();
      notify.success(updated.canApply ? 'Назви звірено — імпорт готовий до застосування' : 'Назви звірено з каталогом');
    } catch (error) {
      setProblem(applyServerErrors(error, () => undefined, []));
    }
  };

  return (
    <div ref={region} className="flex flex-col gap-3">
      <EmptyState
        size="sm"
        icon={<RefreshCw aria-hidden="true" />}
        title="Назви з файлу ще не звірено з каталогом"
        description="Коли файл розбирали, сервер розкладу не відповідав. Завантажувати файл ще раз не потрібно."
        action={
          <Button variant="primary" loading={save.isPending} onClick={() => void recheck()}>
            Перевірити знову
          </Button>
        }
      />
      <FormAlert message={problem} />
    </div>
  );
}

/**
 * Розпорядження зберігається як текст: каталог не змінюється, тож рішень немає — лише довідка, як назви з
 * розпорядження співвідносяться з каталогом (схожі записи допомагають помітити одруківку при звірці).
 */
function OrderMatching({ job }: { job: ImportJob }) {
  const rows = useMemo(() => decisionRows(job), [job]);
  if (rows.length === 0) {
    return (
      <EmptyState
        size="sm"
        icon={<Check aria-hidden="true" />}
        title="Усі назви є в каталозі"
        description="Групи, викладачі, дисципліни й аудиторії розпорядження знайдено в каталозі."
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-ui text-secondary">
        Розпорядження зберігається як текст — каталог не змінюється, рішень тут не потрібно. Назви, яких немає в каталозі,
        варто ще раз звірити з оригіналом на вкладці «Чернетка»: схожий запис часто підказує одруківку.
      </p>
      <ol className="flex flex-col divide-y divide-[var(--border-color-separator)] rounded-panel border border-default bg-surface">
        {rows.map((row) => (
          <li key={decisionKey(row)} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3">
            <Badge size="sm" tone="neutral">
              {ROW_TYPE_LABEL[row.type]}
            </Badge>
            <span className="text-heading font-bold break-words text-primary">«{row.raw}»</span>
            {row.suggestions.length > 0 ? (
              <span className="text-caption text-secondary">
                схоже: {row.suggestions.map((s) => `«${s.label}»`).join(', ')}
              </span>
            ) : (
              <span className="text-caption text-muted">немає в каталозі</span>
            )}
            <span className="text-meta font-normal text-muted">{row.location}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function MappingForm({ job }: { job: ImportJob }) {
  const rows = useMemo(() => decisionRows(job), [job]);
  const queryClient = useQueryClient();
  const save = useSaveMappings(job.id);
  const saveOptions = useSaveImportOptions(job.id);
  const saving = save.isPending || saveOptions.isPending;
  const applied = job.status === 'APPLIED';
  // FAILED з чернеткою — застосування не вдалося: рішення виправляють і застосовують ще раз
  const editable = job.status === 'NEEDS_REVIEW' || job.status === 'READY' || (job.status === 'FAILED' && job.draft != null);
  // лише змінене тут і ще не збережене: решту завжди беремо з завдання, тож збережене на сусідній вкладці чи нова
  // перевірка міняють рядки, а не стирають вибране людиною
  const [changes, setChanges] = useState<ReadonlyMap<string, Decision>>(new Map());
  const decisionOf = (row: EntityReportRow): Decision => (editable ? changes.get(decisionKey(row)) : undefined) ?? savedDecision(job, row);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const dirty = editable && rows.some((row) => changes.has(decisionKey(row)));
  useUnsavedPart('decisions', dirty);

  const update = (row: EntityReportRow, patch: Partial<Decision>) => {
    const key = decisionKey(row);
    setChanges((current) => new Map(current).set(key, { ...(current.get(key) ?? savedDecision(job, row)), ...patch }));
    if (missing.has(key)) setMissing(new Set([...missing].filter((k) => k !== key)));
  };

  // кнопка-відповідь зникає разом з питанням: фокус іде до наступного рядка без рішення (немає — лишається в цьому), а
  // не на початок сторінки. На сам рядок, а не на його «Так»: затиснутий Enter відповів би й за нього
  const list = useRef<HTMLOListElement>(null);
  const answeredKey = useRef<string | null>(null);
  useEffect(() => {
    if (answeredKey.current === null) return;
    const index = rows.findIndex((row) => decisionKey(row) === answeredKey.current);
    answeredKey.current = null;
    const items = list.current?.querySelectorAll<HTMLElement>(':scope > li');
    const picker = items?.[index]?.querySelector<HTMLElement>('[role="combobox"]');
    const next = rows.findIndex((row, i) => i > index && !isComplete(decisionOf(row)));
    (picker ?? items?.[next === -1 ? index : next])?.focus();
  });

  const undecided = rows.filter((row) => !isComplete(decisionOf(row)));
  const skippable = job.kind === 'ACADEMIC_CALENDAR_XLSX';

  const submit = async () => {
    setProblem(null);
    if (undecided.length > 0) {
      setMissing(new Set(undecided.map(decisionKey)));
      setProblem(`Вирішіть ${countLabel(undecided.length, ['рядок', 'рядки', 'рядків'])}: оберіть дію і запис каталогу.`);
      return;
    }
    const mappings = rows.map((row) => toMapping(row, decisionOf(row))).filter((m) => m !== null);
    const skipGroups = rows.filter((row) => decisionOf(row).action === 'skip').map((row) => row.raw);
    const skipped = job.options?.skipGroups ?? [];
    try {
      let updated = job;
      // пропущені групи — параметр імпорту; спершу він, бо зіставляти можна лише групу, яку імпортують
      if (job.version !== undefined && (skipGroups.length !== skipped.length || skipGroups.some((code) => !skipped.includes(code)))) {
        updated = await saveOptions.mutateAsync({ version: job.version, options: { ...job.options, skipGroups } });
      }
      if (mappings.length > 0) updated = await save.mutateAsync(mappings);
      setChanges(new Map());
      notify.success(
        updated.summary.conflicts === 0
          ? 'Рішення збережено — імпорт готовий до застосування'
          : `Рішення збережено. Лишилось вирішити: ${updated.summary.conflicts}`,
      );
    } catch (error) {
      if (isApiError(error) && error.isStaleData) {
        // завдання перечитуємо, вибране тут лишається: наступне збереження піде вже з новою версією
        setProblem(STALE_DATA_MESSAGE);
        void queryClient.invalidateQueries({ queryKey: qk.importer.job(job.id) });
        return;
      }
      setProblem(applyServerErrors(error, () => undefined, []));
    }
  };

  if (rows.length === 0) {
    return (
      <EmptyState
        size="sm"
        icon={<Check aria-hidden="true" />}
        title="Рішень не потрібно"
        description="Усі назви з файлу знайдено в каталозі — нових записів чи можливих дублікатів немає."
      />
    );
  }

  return (
    <div data-save-region className="flex flex-col gap-4">
      {applied ? null : (
        <Disclosure summary="Як це працює?">
          <p className="max-w-prose ps-5.5 text-ui text-secondary">
            {skippable
              ? 'Тут групи й аудиторії графіка, яких немає в каталозі. Оберіть для кожної запис каталогу. Групу можна й пропустити: її періоди не потраплять у календар.'
              : 'Тут назви з файлу, яких немає в каталозі. «Так» чи назва запису на кнопці зіставляє назву зі схожим записом і запамʼятовує написання — наступного разу його розпізнають самі. Інший запис чи новий — у «⋯» рядка.'}
          </p>
        </Disclosure>
      )}
      <ol ref={list} className="flex flex-col divide-y divide-[var(--border-color-separator)] rounded-panel border border-default bg-surface">
        {rows.map((row) => (
          <MappingRow
            key={decisionKey(row)}
            row={row}
            decision={decisionOf(row)}
            onChange={(patch) => update(row, patch)}
            onAnswer={() => {
              answeredKey.current = decisionKey(row);
            }}
            missing={missing.has(decisionKey(row))}
            disabled={!editable || saving}
            applied={applied}
            creatable={canCreate(job.kind, row)}
            skippable={skippable && row.type === 'GROUP'}
          />
        ))}
      </ol>
      <FormAlert message={problem} />
      {editable ? (
        <div className="flex flex-wrap items-center justify-end gap-3 lg:justify-start">
          <span className="text-caption text-muted" aria-live="polite">
            {undecided.length > 0
              ? `Без рішення: ${undecided.length}`
              : dirty
                ? 'Рішення не збережено'
                : 'Рішення збережено'}
          </span>
          <Button data-save-action variant="primary" loading={saving} disabled={!dirty && undecided.length === 0} onClick={() => void submit()}>
            Зберегти рішення
          </Button>
        </div>
      ) : applied ? (
        <p className="text-caption text-muted">Імпорт уже застосовано — рішення змінити не можна.</p>
      ) : job.status === 'APPLYING' ? (
        <p className="text-caption text-muted">Імпорт застосовується — рішення поки змінити не можна.</p>
      ) : null}
    </div>
  );
}

interface MappingRowProps {
  row: EntityReportRow;
  decision: Decision;
  onChange: (patch: Partial<Decision>) => void;
  /** Відповіли кнопкою чи списком у самому рядку: вони зникають, тож фокус треба перенести. */
  onAnswer: () => void;
  missing: boolean;
  disabled: boolean;
  /** Імпорт уже застосовано: рішення — те, що зроблено, а не намір. */
  applied: boolean;
  /** Цей імпорт може створити такий запис (інакше — лише зіставити з наявним). */
  creatable: boolean;
  /** Групу графіка можна не імпортувати взагалі. */
  skippable: boolean;
}

/**
 * Один рядок — одна відповідь: «Схоже на «Гарболінська»» і «Так»; за однакового збігу — кнопка з назвою на кожен запис.
 * Решта варіантів (інший запис, новий запис, без псевдоніма) — у «⋯», що зʼявляється при наведенні чи фокусі (на дотику —
 * завжди).
 */
function MappingRow({ row, decision, onChange, onAnswer, missing, disabled, applied, creatable, skippable }: MappingRowProps) {
  const [picking, setPicking] = useState(false);
  const matching = decision.action === 'existing' || decision.action === 'alias';
  const catalog = useCatalogOptions(CATALOG_OF[row.type], {}, { enabled: matching });
  const top = row.suggestions[0];
  // однаковий відсоток збігу: система не знає, котрий правильний, тож не пропонує перший як відповідь
  const equal = top ? row.suggestions.filter((s) => scorePercent(s.score) === scorePercent(top.score)) : [];
  const aliasable = supportsAlias(row.type);
  const matchAction: MappingAction = aliasable ? 'alias' : 'existing';
  const accusative = ENTITY_ACCUSATIVE[row.type];
  // чому новий запис не пропонуємо: пояснення сервера, доки рядок без рішення. За схожих записів сервер пояснює не це,
  // а загальне «оберіть або підтвердіть створення», якого тут саме й немає
  const reason = row.creatable === false && !top && !isComplete(decision) ? row.message : undefined;
  const reasonId = useId();

  const options = useMemo<ComboboxOption[]>(() => {
    const suggested = new Set(row.suggestions.map((s) => s.id));
    const items = (catalog.items ?? []).map(catalogOption);
    const fromSuggestions = row.suggestions.map((s) => ({
      value: s.id,
      label: s.label,
      description: `схоже на ${scorePercent(s.score)}%`,
      keywords: items.find((item) => item.value === s.id)?.keywords,
    }));
    const rest = items.filter((item) => !suggested.has(item.value));
    return [...fromSuggestions, ...rest];
  }, [row.suggestions, catalog.items]);
  const targetLabel = decision.targetId ? options.find((o) => o.value === decision.targetId)?.label : undefined;
  const showPicker = matching && (picking || !decision.targetId);

  const pickOther = () => {
    onChange({ action: matchAction, targetId: decision.targetId });
    setPicking(true);
  };
  const create = () => {
    onChange({ action: 'create', targetId: null });
    setPicking(false);
  };
  const skip = () => {
    onChange({ action: 'skip', targetId: null });
    setPicking(false);
  };
  const reset = () => {
    onChange({ action: null, targetId: null });
    setPicking(false);
  };

  const answerWith = (decide: () => void) => {
    decide();
    onAnswer();
  };

  const menu: RowAction[] = [
    ...(showPicker ? [] : [{ label: 'Інший запис каталогу…', onSelect: pickOther }]),
    ...(aliasable && decision.action === 'alias' && decision.targetId
      ? [{ label: 'Не запамʼятовувати написання', onSelect: () => onChange({ action: 'existing' }) }]
      : []),
    ...(aliasable && decision.action === 'existing' && decision.targetId
      ? [{ label: 'Запамʼятати написання', onSelect: () => onChange({ action: 'alias' }) }]
      : []),
    ...(creatable && decision.action !== 'create' ? [{ label: `Створити ${accusative}`, onSelect: create }] : []),
    ...(skippable && decision.action !== 'skip' ? [{ label: 'Пропустити групу', onSelect: skip }] : []),
    ...(decision.action !== null ? [{ label: 'Скасувати рішення', separatorBefore: true, onSelect: reset }] : []),
  ];

  let answer: ReactNode;
  if (showPicker) {
    answer = (
      <Combobox
        value={decision.targetId}
        onValueChange={(targetId) => {
          onChange({ targetId });
          if (!targetId) return;
          setPicking(false);
          onAnswer();
        }}
        options={options}
        placeholder={`Оберіть ${accusative}`}
        searchPlaceholder="Пошук у каталозі"
        loading={catalog.isPending}
        disabled={disabled}
        aria-label={`Запис каталогу для «${row.raw}»`}
        aria-invalid={missing && !decision.targetId ? true : undefined}
        className="w-full sm:w-64"
      />
    );
  } else if (matching) {
    answer = (
      <span className="flex items-center gap-1.5 text-ui text-primary">
        <Check aria-hidden="true" className="size-4 shrink-0 text-add" />
        <span>
          Це «{targetLabel ?? top?.label ?? '…'}»
          {decision.action === 'alias' ? <span className="text-secondary">, написання {applied ? 'запамʼятали' : 'запамʼятаємо'}</span> : null}
        </span>
      </span>
    );
  } else if (decision.action === 'create') {
    answer = (
      <span className="flex items-center gap-1.5 text-ui text-primary">
        <Check aria-hidden="true" className="size-4 shrink-0 text-add" />
        {applied ? 'Створено' : 'Створимо'} {NEW_ENTITY[row.type]}
      </span>
    );
  } else if (decision.action === 'skip') {
    answer = (
      <span className="flex items-center gap-1.5 text-ui text-primary">
        <Check aria-hidden="true" className="size-4 shrink-0 text-add" />
        <span>
          {applied ? 'Групу пропущено' : 'Групу пропустимо'}
          <span className="text-secondary">, її періодів у календарі не буде</span>
        </span>
      </span>
    );
  } else if (top) {
    answer = (
      <>
        <span className="text-ui text-secondary">{equal.length > 1 ? 'Схоже на:' : `Схоже на «${top.label}»`}</span>
        {equal.map((candidate) => (
          <Button
            key={candidate.id}
            size="sm"
            variant="secondary"
            disabled={disabled}
            aria-label={`Так, це «${candidate.label}»`}
            onClick={() => answerWith(() => onChange({ action: matchAction, targetId: candidate.id }))}
          >
            {equal.length > 1 ? `«${candidate.label}»` : 'Так'}
          </Button>
        ))}
      </>
    );
  } else {
    answer = (
      <>
        {reason ? null : <span className="text-ui text-secondary">Немає в каталозі</span>}
        {creatable ? (
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => answerWith(create)}>
            Створити {accusative}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" disabled={disabled} aria-describedby={reason ? reasonId : undefined} onClick={() => answerWith(pickOther)}>
            Обрати {accusative}
          </Button>
        )}
        {skippable ? (
          <Button size="sm" variant="secondary" disabled={disabled} onClick={() => answerWith(skip)}>
            Пропустити групу
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <li
      tabIndex={-1}
      className={cn(
        'group flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 focus-visible:rounded-panel focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
        missing && 'bg-danger-subtle',
      )}
    >
      <div className="flex min-w-0 flex-[1_1_14rem] flex-col">
        {/* де трапилось написання — у підказці над ним; тип — тихим словом, не табличкою */}
        <span className="text-cell font-[650] break-words text-primary" title={row.location || undefined}>
          «{row.raw}»
        </span>
        <span className="text-caption text-muted">{ROW_TYPE_LABEL[row.type]}</span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {answer}
        {!disabled && menu.length > 0 ? <RowActions rowLabel={`«${row.raw}»`} actions={menu} /> : null}
      </div>
      {reason ? (
        <p id={reasonId} className="basis-full text-caption text-secondary">
          <span className="block max-w-prose">{reason}</span>
        </p>
      ) : null}
      {missing ? (
        <p className="basis-full text-caption font-medium text-danger">
          Оберіть дію{matching ? ' і запис каталогу' : ''}.
        </p>
      ) : null}
    </li>
  );
}

/** «Створимо нового викладача». */
const NEW_ENTITY: Record<MappingType, string> = {
  TEACHER: 'нового викладача',
  DISCIPLINE: 'нову дисципліну',
  GROUP: 'нову групу',
  ROOM: 'нову аудиторію',
};

/**
 * Запис каталогу в списку: підпис — як у розкладі (скорочення, код), під ним — повна назва, якщо вона інша. Шукати можна
 * за обома: у програмах дисципліну пишуть повністю, і без цього її вважали б новою.
 */
function catalogOption(item: CatalogRow<(typeof CATALOG_OF)[MappingType]>): ComboboxOption {
  if ('lastName' in item) {
    const full = formatTeacherName(item, 'full');
    return { value: item.id, label: item.shortName, description: fullName(full, item.shortName), keywords: [full, item.displayName] };
  }
  if ('shortName' in item) return { value: item.id, label: item.shortName, description: fullName(item.name, item.shortName), keywords: [item.name] };
  return { value: item.id, label: 'code' in item ? item.code : item.name };
}

/** «Байдачна Ю. В.» і «Байдачна Ю.В.» — те саме написання: другим рядком його не повторюємо. */
const fullName = (full: string, short: string) => (full.replace(/\s/g, '') === short.replace(/\s/g, '') ? undefined : full);
