import { Check, ChevronDown, Plus } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import {
  ASK_LIMIT_MAX,
  ASK_THRESHOLD_MAX,
  COMPARATOR_LABEL,
  GROUP_BY_LABEL,
  METRIC_LABEL,
  ORDER_LABEL,
  type AskOptions,
  type QueryComparator,
  type QueryDsl,
  type QueryGroupBy,
  type QueryMetric,
  type QueryOrder,
} from '@/api/ask';
import { Button, Field, Input, NumberInput, Popover, PopoverContent, PopoverTrigger, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { metricUnit, withDiscipline, withGroup, withoutStudent, type ChipView } from './model';

export interface QueryChipProps {
  chip: ChipView;
  dsl: QueryDsl;
  options: AskOptions | null;
  /** Дисципліни у `options` належать саме цій групі (групі з відповіді на питання). */
  disciplinesGroupId: string | null;
  onChange: (next: QueryDsl) => void;
}

/**
 * Одна частина питання як фішка: натиск відкриває невеликий редактор саме цієї частини. Вибір зі списку діє
 * одразу й закриває редактор; поля (дати, поріг, кількість) — після «Застосувати». Порожня обовʼязкова частина
 * виглядає як пунктирне «оберіть…», необовʼязкова — тихе «+ поріг».
 */
export function QueryChip({ chip, dsl, options, disciplinesGroupId, onChange }: QueryChipProps) {
  const [open, setOpen] = useState(false);
  const apply = (next: QueryDsl) => {
    onChange(next);
    setOpen(false);
  };
  const accessible = chip.state === 'set' ? `${chip.name}: ${chip.label}. Змінити` : chip.state === 'missing' ? `${chip.name}: ${chip.label}` : `Додати: ${chip.name.toLocaleLowerCase('uk')}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={accessible}
          data-chip={chip.field}
          data-chip-state={chip.state}
          className={cn(
            'inline-flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-full border px-3 text-ui font-[550] pointer-coarse:h-11',
            'transition-[background-color,border-color,color] duration-150 ease-out',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            chip.state === 'set' && 'border-default bg-surface text-primary hover:border-control hover:bg-hover',
            chip.state === 'missing' && 'border-dashed border-control bg-surface text-primary hover:bg-hover',
            chip.state === 'optional' && 'border-transparent text-secondary hover:bg-hover hover:text-primary',
            open && 'border-control bg-hover',
          )}
        >
          {chip.state === 'optional' ? <Plus aria-hidden="true" className="size-4 shrink-0" /> : null}
          <span className="truncate">{chip.state === 'optional' ? chip.label.replace(/^\+\s*/, '') : chip.label}</span>
          {chip.state === 'optional' ? null : <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />}
        </button>
      </PopoverTrigger>
      <PopoverContent title={chip.name} width="sm" aria-label={chip.name}>
        <ChipEditor chip={chip} dsl={dsl} options={options} disciplinesGroupId={disciplinesGroupId} onApply={apply} />
      </PopoverContent>
    </Popover>
  );
}

interface EditorProps {
  chip: ChipView;
  dsl: QueryDsl;
  options: AskOptions | null;
  disciplinesGroupId: string | null;
  onApply: (next: QueryDsl) => void;
}

function ChipEditor({ chip, dsl, options, disciplinesGroupId, onApply }: EditorProps) {
  switch (chip.field) {
    case 'metric':
      return (
        <OptionList<QueryMetric>
          label="Що рахувати"
          value={dsl.metric}
          options={(Object.keys(METRIC_LABEL) as QueryMetric[]).map((value) => ({ value, label: METRIC_LABEL[value] }))}
          onPick={(metric) => onApply({ ...dsl, metric })}
        />
      );
    case 'group':
      return options && options.groups.length > 0 ? (
        <OptionList
          label="Група"
          value={dsl.scope?.groupId ?? null}
          options={options.groups.map((g) => ({ value: g.id, label: g.code }))}
          onPick={(groupId) => onApply(withGroup(dsl, groupId))}
        />
      ) : (
        <Note>У цьому семестрі у вас немає груп, про які можна питати.</Note>
      );
    case 'discipline': {
      const sameGroup = Boolean(dsl.scope?.groupId) && dsl.scope?.groupId === disciplinesGroupId;
      if (!dsl.scope?.groupId) return <Note>Спершу оберіть групу.</Note>;
      if (!sameGroup || !options) return <Note>Щоб обрати дисципліну цієї групи, назвіть групу в питанні й запитайте ще раз.</Note>;
      return (
        <OptionList
          label="Дисципліна"
          value={dsl.scope?.disciplineId ?? ''}
          options={[{ value: '', label: 'Усі дисципліни' }, ...options.disciplines.map((d) => ({ value: d.id, label: d.shortName, hint: d.name }))]}
          onPick={(id) => onApply(withDiscipline(dsl, id || null))}
        />
      );
    }
    case 'student':
      return (
        <div className="flex flex-col gap-3">
          <Note>Питання лише про цього студента. Прибравши його, побачите всю групу.</Note>
          <Button variant="secondary" size="sm" onClick={() => onApply(withoutStudent(dsl))}>
            Уся група
          </Button>
        </div>
      );
    case 'period':
      return <PeriodEditor dsl={dsl} onApply={onApply} />;
    case 'threshold':
      return <ThresholdEditor dsl={dsl} onApply={onApply} />;
    case 'groupBy': {
      const single = Boolean(dsl.scope?.studentId);
      const values: QueryGroupBy[] = single ? ['DISCIPLINE', 'GROUP'] : ['STUDENT', 'DISCIPLINE', 'STUDENT_DISCIPLINE', 'GROUP'];
      return (
        <OptionList<QueryGroupBy>
          label="Рядки"
          value={dsl.groupBy}
          options={values.map((value) => ({ value, label: single && value === 'GROUP' ? 'загалом' : GROUP_BY_LABEL[value] }))}
          onPick={(groupBy) => onApply({ ...dsl, groupBy })}
        />
      );
    }
    case 'order':
      return (
        <OptionList<QueryOrder>
          label="Порядок"
          value={dsl.order ?? 'DESC'}
          options={(['DESC', 'ASC'] as const).map((value) => ({ value, label: ORDER_LABEL[value] }))}
          onPick={(order) => onApply({ ...dsl, order })}
        />
      );
    case 'limit':
      return <LimitEditor dsl={dsl} onApply={onApply} />;
  }
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-ui text-secondary text-pretty">{children}</p>;
}

interface Option<V extends string> {
  value: V;
  label: string;
  hint?: string;
}

/** Список варіантів: поточний позначено галочкою; натиск обирає й закриває редактор. */
function OptionList<V extends string>({ label, value, options, onPick }: { label: string; value: V | null; options: ReadonlyArray<Option<V>>; onPick: (value: V) => void }) {
  return (
    <ul aria-label={label} className="-mx-1 flex max-h-72 flex-col overflow-y-auto">
      {options.map((option) => {
        const current = option.value === value;
        return (
          <li key={option.value}>
            <button
              type="button"
              aria-pressed={current}
              onClick={() => onPick(option.value)}
              className={cn(
                'flex min-h-10 w-full items-center gap-2 rounded-control px-2 py-1.5 text-start text-ui pointer-coarse:min-h-12',
                'hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
                current ? 'font-semibold text-primary' : 'text-primary',
              )}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{option.label}</span>
                {option.hint && option.hint !== option.label ? <span className="truncate text-caption text-muted">{option.hint}</span> : null}
              </span>
              {current ? <Check aria-hidden="true" className="size-4 shrink-0 text-accent" /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function PeriodEditor({ dsl, onApply }: { dsl: QueryDsl; onApply: (next: QueryDsl) => void }) {
  const [from, setFrom] = useState(dsl.period?.from ?? '');
  const [to, setTo] = useState(dsl.period?.to ?? '');
  const inverted = Boolean(from && to && from > to);
  const error = inverted ? 'Кінець раніше за початок.' : null;
  const formId = useId();
  return (
    <form
      id={formId}
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!from || !to || inverted) return;
        onApply({ ...dsl, period: { from, to } });
      }}
    >
      <Field label="Від">
        <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} required />
      </Field>
      <Field label="До" error={error}>
        <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} required />
      </Field>
      <div>
        <Button type="submit" variant="primary" size="sm" disabled={!from || !to || inverted}>
          Застосувати
        </Button>
      </div>
    </form>
  );
}

function ThresholdEditor({ dsl, onApply }: { dsl: QueryDsl; onApply: (next: QueryDsl) => void }) {
  const [comparator, setComparator] = useState<QueryComparator>(dsl.comparator ?? 'GT');
  const [threshold, setThreshold] = useState<number | null>(dsl.threshold);
  const unit = metricUnit(dsl.metric);
  const has = dsl.comparator !== null && dsl.threshold !== null;
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (threshold === null) return;
        onApply({ ...dsl, comparator, threshold });
      }}
    >
      <Field label="Порівняння">
        <Select<QueryComparator>
          value={comparator}
          onValueChange={setComparator}
          options={(Object.keys(COMPARATOR_LABEL) as QueryComparator[]).map((value) => ({ value, label: COMPARATOR_LABEL[value] }))}
        />
      </Field>
      <Field label={unit ? `Значення, ${unit}` : 'Значення'}>
        <NumberInput value={threshold} onValueChange={setThreshold} min={0} max={ASK_THRESHOLD_MAX} precision={2} decrementLabel="Менше" incrementLabel="Більше" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={threshold === null}>
          Застосувати
        </Button>
        {has ? (
          <Button variant="quiet" size="sm" onClick={() => onApply({ ...dsl, comparator: null, threshold: null })}>
            Без порогу
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function LimitEditor({ dsl, onApply }: { dsl: QueryDsl; onApply: (next: QueryDsl) => void }) {
  const current = dsl.limit !== null && dsl.limit < ASK_LIMIT_MAX ? dsl.limit : null;
  const [limit, setLimit] = useState<number | null>(current ?? 10);
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (limit === null) return;
        onApply({ ...dsl, limit });
      }}
    >
      <Field label="Показати перші, рядків">
        <NumberInput value={limit} onValueChange={setLimit} min={1} max={ASK_LIMIT_MAX} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={limit === null}>
          Застосувати
        </Button>
        {current !== null ? (
          <Button variant="quiet" size="sm" onClick={() => onApply({ ...dsl, limit: ASK_LIMIT_MAX })}>
            Усі рядки
          </Button>
        ) : null}
      </div>
    </form>
  );
}
