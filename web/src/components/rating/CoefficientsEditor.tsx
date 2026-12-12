import { RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { isApiError } from '@/api/errors';
import { useCatalogOptions } from '@/api/catalog';
import { useSemesters } from '@/api/calendar';
import {
  useRatingCoefficients,
  useSaveRatingCoefficients,
  type CoefficientsFilter,
  type RatingCoefficientChange,
  type RatingCoefficientRow,
  type RatingCoefficientsDto,
} from '@/api/rating';
import type { Uuid } from '@/api/types';
import {
  BottomActionBar,
  Button,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  LoadingRegion,
  MoreMenu,
  notify,
  NumberInput,
  SegmentedControl,
  Select,
  Skeleton,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { countLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import {
  draftErrors,
  pendingChanges,
  previousValues,
  reconcile,
  serverRowErrors,
  shownValue,
  withDraft,
  withValues,
  type CoefficientDraft,
} from './coefficient-draft';
import { COEFFICIENT_SCALE } from './constants';
import { coefficientText } from './labels';
import { PasteCoefficientsDialog } from './PasteCoefficientsDialog';

const COURSES = [1, 2, 3, 4] as const;
const CHANGE_FORMS = ['коефіцієнт', 'коефіцієнти', 'коефіцієнтів'] as const;

/** What the page keeps in the address: any of the three may be missing until the admin picks it. */
export interface CoefficientsSelection {
  semesterId: Uuid | null;
  specialtyId: Uuid | null;
  course: number | null;
}

export interface CoefficientsEditorProps {
  selection: CoefficientsSelection;
  onSelect: (next: CoefficientsSelection) => void;
}

/**
 * The «Коефіцієнти» tab: one semester × specialty × course, a stepper per discipline (on phones too), paste from
 * Sheets and «як у минулому семестрі». Only changed rows are sent, each with the version it was read at.
 */
export function CoefficientsEditor({ selection, onSelect }: CoefficientsEditorProps) {
  const semesters = useSemesters();
  const specialties = useCatalogOptions('specialties');
  const [drafts, setDrafts] = useState<ReadonlyMap<Uuid, CoefficientDraft>>(new Map());

  // the defaults: the active semester, the first specialty, the 4th course (the graduating one the rating matters for)
  const semesterId = selection.semesterId ?? semesters.data?.find((s) => s.active)?.id ?? semesters.data?.[0]?.id ?? null;
  const specialtyList = useMemo(
    () => [...(specialties.items ?? [])].sort((a, b) => a.letters.localeCompare(b.letters, 'uk')),
    [specialties.items],
  );
  const specialtyId = selection.specialtyId ?? specialtyList[0]?.id ?? null;
  const course = selection.course ?? 4;
  const filter: CoefficientsFilter | null = semesterId && specialtyId ? { semesterId, specialtyId, course } : null;

  const choose = async (next: Partial<CoefficientsSelection>) => {
    if (drafts.size > 0) {
      const leave = await confirm({
        title: 'Перейти без збереження?',
        description: 'Змінені коефіцієнти цього курсу не збережені й зникнуть.',
        confirmLabel: 'Перейти',
        cancelLabel: 'Залишитися',
      });
      if (!leave) return;
      setDrafts(new Map());
    }
    onSelect({ semesterId, specialtyId, course, ...next });
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,14rem)_minmax(0,22rem)_auto] lg:items-end">
        <Field label="Семестр">
          <Select
            // Radix Select cannot switch from uncontrolled (no value yet) to controlled: remount once the value is known
            key={semesterId ? 'semester' : 'semester-empty'}
            value={semesterId}
            onValueChange={(id) => void choose({ semesterId: id })}
            options={(semesters.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            placeholder={semesters.isPending ? 'Завантажуємо…' : 'Оберіть семестр'}
            disabled={semesters.isPending}
          />
        </Field>
        <Field label="Спеціальність">
          <Select
            key={specialtyId ? 'specialty' : 'specialty-empty'}
            value={specialtyId}
            onValueChange={(id) => void choose({ specialtyId: id })}
            options={specialtyList.map((s) => ({ value: s.id, label: s.name === s.letters ? s.letters : `${s.letters} (${s.name})` }))}
            placeholder={specialties.isPending ? 'Завантажуємо…' : 'Оберіть спеціальність'}
            disabled={specialties.isPending}
          />
        </Field>
        <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-1">
          <span className="text-caption font-[650] text-primary" id="rating-course-label">
            Курс
          </span>
          <SegmentedControl<string>
            aria-label="Курс"
            value={String(course)}
            onValueChange={(value) => void choose({ course: Number(value) })}
            options={COURSES.map((c) => ({ value: String(c), label: String(c), ariaLabel: `${c} курс` }))}
            stretch
          />
        </div>
      </div>

      {semesters.isError || specialties.isError ? (
        <ErrorState
          error={semesters.error ?? specialties.error}
          title="Семестри або спеціальності не завантажено"
          onRetry={() => {
            void semesters.refetch();
            void specialties.refetch();
          }}
        />
      ) : !filter ? (
        semesters.isPending || specialties.isPending ? (
          <RowsSkeleton />
        ) : (
          <EmptyState title="Спершу додайте семестр і спеціальність у довідниках." />
        )
      ) : (
        <CohortCoefficients key={`${filter.semesterId}|${filter.specialtyId}|${filter.course}`} filter={filter} drafts={drafts} setDrafts={setDrafts} />
      )}
    </div>
  );
}

function RowsSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо коефіцієнти…" className="flex flex-col gap-3">
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
    </LoadingRegion>
  );
}

function CohortCoefficients({
  filter,
  drafts,
  setDrafts,
}: {
  filter: CoefficientsFilter;
  drafts: ReadonlyMap<Uuid, CoefficientDraft>;
  setDrafts: (next: ReadonlyMap<Uuid, CoefficientDraft>) => void;
}) {
  const query = useRatingCoefficients(filter);
  if (query.isPending) return <RowsSkeleton />;
  if (query.isError) {
    return <ErrorState error={query.error} title="Коефіцієнти не завантажено" onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  }
  return <CohortList dto={query.data} filter={filter} drafts={drafts} setDrafts={setDrafts} onReload={() => query.refetch()} />;
}

function CohortList({
  dto,
  filter,
  drafts,
  setDrafts,
  onReload,
}: {
  dto: RatingCoefficientsDto;
  filter: CoefficientsFilter;
  drafts: ReadonlyMap<Uuid, CoefficientDraft>;
  setDrafts: (next: ReadonlyMap<Uuid, CoefficientDraft>) => void;
  onReload: () => Promise<{ data?: RatingCoefficientsDto }>;
}) {
  const save = useSaveRatingCoefficients();
  const [serverErrors, setServerErrors] = useState<Map<Uuid, string>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);

  /** After a 409: reload the list and keep only the drafts made on the current versions. */
  const recover = async (error: unknown) => {
    const fresh = await onReload();
    if (!fresh.data) {
      notify.error(error, 'Коефіцієнти не збережено');
      return;
    }
    const { drafts: kept, dropped } = reconcile(fresh.data, drafts);
    setDrafts(kept);
    setNotice(
      dropped.length > 0
        ? `Інший адміністратор щойно змінив: ${dropped.join(', ')}. Показуємо його значення, решта ваших змін на місці.`
        : 'Список щойно оновився. Перевірте зміни й збережіть ще раз.',
    );
  };

  const changes = pendingChanges(dto, drafts);
  const errors = draftErrors(drafts);
  const invalid = errors.size > 0;
  const previous = previousValues(dto.rows);
  const groups = dto.groups.map((g) => g.code).join(', ');

  const set = (row: RatingCoefficientRow, value: number | null) => {
    setDrafts(withDraft(drafts, row, value));
    setServerErrors((current) => {
      if (!current.has(row.discipline.id)) return current;
      const next = new Map(current);
      next.delete(row.discipline.id);
      return next;
    });
  };

  const submit = () => {
    if (invalid) return;
    const sent: RatingCoefficientChange[] = changes;
    save.mutate(
      { filter, body: { rows: sent } },
      {
        onSuccess: () => {
          setDrafts(new Map());
          setServerErrors(new Map());
          setNotice(null);
          notify.success(`Збережено ${countLabel(sent.length, CHANGE_FORMS)}`);
        },
        onError: (error) => {
          if (isApiError(error) && error.isValidation) setServerErrors(serverRowErrors(error.fieldErrors(), sent));
          else if (isApiError(error) && error.isStaleData) void recover(error);
          else notify.error(error, 'Коефіцієнти не збережено');
        },
      },
    );
  };

  const status = invalid
    ? 'Є коефіцієнти з помилкою — вони підписані в рядках.'
    : changes.length > 0
      ? `Змінено ${countLabel(changes.length, CHANGE_FORMS)}.`
      : 'Усе збережено.';

  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 text-ui text-secondary text-pretty">
          {groups ? `Групи ${groups}. ` : 'Груп цього курсу немає. '}Без коефіцієнта дисципліна важить {coefficientText(dto.defaultCoefficient)}.
        </p>
        <div className="flex items-center gap-2">
          <PasteCoefficientsDialog rows={dto.rows} onApply={(values) => setDrafts(withValues(drafts, dto.rows, values))} disabled={dto.rows.length === 0 || save.isPending} />
          <MoreMenu
            label="Ще дії з коефіцієнтами"
            items={[
              {
                label: dto.previous ? `Як у семестрі «${dto.previous.name}»` : 'Як у минулому семестрі',
                disabled: previous.size === 0 || save.isPending,
                onSelect: () => setDrafts(withValues(drafts, dto.rows, previous)),
              },
              { label: 'Скасувати зміни', disabled: drafts.size === 0, onSelect: () => setDrafts(new Map()) },
            ]}
          />
        </div>
      </div>

      {notice ? (
        <p role="status" className="rounded-control border border-separator bg-sunken px-4 py-3 text-ui text-primary text-pretty">
          {notice}
        </p>
      ) : null}

      {dto.rows.length === 0 ? (
        <EmptyState title="У цього курсу в семестрі немає журналів, тож і коефіцієнтів ще немає." />
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--border-color-separator)] border-y border-separator" aria-label="Коефіцієнти дисциплін">
          {dto.rows.map((row) => (
            <CoefficientRow
              key={row.discipline.id}
              row={row}
              draft={drafts.get(row.discipline.id)}
              defaultCoefficient={dto.defaultCoefficient}
              error={errors.get(row.discipline.id) ?? serverErrors.get(row.discipline.id)}
              disabled={save.isPending}
              onChange={(value) => set(row, value)}
            />
          ))}
        </ul>
      )}

      {/* липка панель — лише з незбереженими змінами: порожня з вимкненими кнопками накривала б список на телефоні */}
      {drafts.size > 0 || invalid || save.isPending ? (
        <BottomActionBar label="Збереження коефіцієнтів" status={<span className={invalid ? 'text-danger' : undefined}>{status}</span>}>
          <Button disabled={drafts.size === 0 || save.isPending} onClick={() => setDrafts(new Map())}>
            Скасувати
          </Button>
          <Button variant="primary" disabled={changes.length === 0 || invalid} loading={save.isPending} onClick={submit}>
            Зберегти
          </Button>
        </BottomActionBar>
      ) : dto.rows.length > 0 ? (
        <p className="text-ui text-secondary">{status}</p>
      ) : null}
    </div>
  );
}

function rowCaption(row: RatingCoefficientRow, draft: CoefficientDraft | undefined, defaultCoefficient: number): string {
  const parts: string[] = [];
  if (draft) parts.push(draft.value === null ? `стане типовим (${coefficientText(defaultCoefficient)})` : 'змінено');
  if (row.previousCoefficient !== null) parts.push(`у минулому семестрі ${coefficientText(row.previousCoefficient)}`);
  if (!row.inGradebooks) parts.push('журналу в цьому семестрі немає');
  return parts.join(', ');
}

function CoefficientRow({
  row,
  draft,
  defaultCoefficient,
  error,
  disabled,
  onChange,
}: {
  row: RatingCoefficientRow;
  draft: CoefficientDraft | undefined;
  defaultCoefficient: number;
  error: string | undefined;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  const value = shownValue(row, draft, defaultCoefficient);
  const inputId = `coefficient-${row.discipline.id}`;
  const errorId = `${inputId}-error`;
  const canReset = draft ? draft.value !== null && (row.stored || draft.value !== defaultCoefficient) : row.stored;
  const caption = rowCaption(row, draft, defaultCoefficient);
  return (
    <li className="flex flex-col gap-1 py-3">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <label htmlFor={inputId} className={cn('text-cell font-[650] text-pretty', row.inGradebooks ? 'text-primary' : 'text-secondary')}>
            {row.discipline.name}
          </label>
          {caption ? <span className={cn('text-caption', draft ? 'text-accent' : 'text-secondary')}>{caption}</span> : null}
        </div>
        {canReset ? (
          <IconButton
            label={`Повернути типовий коефіцієнт (${coefficientText(defaultCoefficient)})`}
            icon={<RotateCcw aria-hidden="true" className="size-4" />}
            disabled={disabled}
            onClick={() => onChange(null)}
          />
        ) : null}
        <NumberInput
          id={inputId}
          className="w-36 shrink-0"
          value={Number.isNaN(value) ? null : value}
          onValueChange={(next) => onChange(next === null ? Number.NaN : next)}
          step={0.1}
          precision={COEFFICIENT_SCALE}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          decrementLabel={`Зменшити коефіцієнт «${row.discipline.shortName}»`}
          incrementLabel={`Збільшити коефіцієнт «${row.discipline.shortName}»`}
        />
      </div>
      {error ? (
        <p id={errorId} className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}
