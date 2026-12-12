import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { isApiError } from '@/api/errors';
import { EXTRA_TYPES_LIMITS, useExtraTypes, useSaveExtraTypes, type ExtraTypesDto } from '@/api/rating';
import {
  BottomActionBar,
  Button,
  buttonClass,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  LoadingRegion,
  notify,
  NumberInput,
  Skeleton,
  Switch,
} from '@/components/ui';
import { formatInstant } from '@/lib/date';
import {
  draftErrors,
  hasErrors,
  move,
  newRow,
  sameDraft,
  serverErrors,
  toDraft,
  toUpdate,
  type DraftErrors,
  type ExtraTypeRow,
  type ExtraTypesDraft,
} from './extra-types-draft';

/**
 * The «Додаткові бали» tab: the achievements students may claim points for (name, points, whether a photo or PDF is
 * required), their order in the student's wizard, and how many days after a semester claims are still accepted.
 * Saved as a whole with the catalogue's version; a removed achievement only turns inactive (old claims keep it).
 */
export function ExtraTypesEditor() {
  const query = useExtraTypes();
  if (query.isPending) {
    return (
      <LoadingRegion label="Завантажуємо перелік досягнень…" className="flex max-w-3xl flex-col gap-4">
        <Skeleton className="h-11 w-64" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-32 w-full" />
        ))}
      </LoadingRegion>
    );
  }
  if (query.isError) {
    return <ErrorState error={query.error} title="Перелік досягнень не завантажено" onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  }
  return <CatalogueForm saved={query.data} onReload={() => void query.refetch()} reloading={query.isFetching} />;
}

function CatalogueForm({ saved, onReload, reloading }: { saved: ExtraTypesDto; onReload: () => void; reloading: boolean }) {
  const [base, setBase] = useState(saved);
  const [draft, setDraft] = useState<ExtraTypesDraft>(() => toDraft(saved));
  const [server, setServer] = useState<DraftErrors | null>(null);
  const [stale, setStale] = useState(false);
  const save = useSaveExtraTypes();

  // a new version from the server (saved or reloaded): the draft starts from it again
  if (saved.version !== base.version) {
    setBase(saved);
    setDraft(toDraft(saved));
    setServer(null);
    setStale(false);
  }

  const savedDraft = useMemo(() => toDraft(base), [base]);
  const live = useMemo(() => draftErrors(draft), [draft]);
  const invalid = hasErrors(live);
  const dirty = !sameDraft(draft, savedDraft);
  const errorOf = (row: ExtraTypeRow) => ({ ...server?.rows[row.key], ...live.rows[row.key] });
  const active = draft.rows.filter((r) => r.active);
  const inactive = draft.rows.filter((r) => !r.active && r.id !== null);

  const change = (next: ExtraTypesDraft) => {
    setDraft(next);
    setServer(null);
  };
  const patchRow = (key: string, patch: Partial<ExtraTypeRow>) =>
    change({ ...draft, rows: draft.rows.map((row) => (row.key === key ? { ...row, ...patch } : row)) });
  const removeRow = (row: ExtraTypeRow) =>
    change({ ...draft, rows: row.id === null ? draft.rows.filter((r) => r.key !== row.key) : [...draft.rows.filter((r) => r.key !== row.key), { ...row, active: false }] });
  const restoreRow = (row: ExtraTypeRow) => change({ ...draft, rows: [...draft.rows.filter((r) => r.active), { ...row, active: true }, ...draft.rows.filter((r) => !r.active && r.key !== row.key)] });

  const submit = () => {
    if (invalid) return;
    save.mutate(toUpdate(draft, base.version), {
      onSuccess: () => notify.success('Перелік досягнень збережено'),
      onError: (error) => {
        const fields = serverErrors(error, draft);
        if (fields) setServer(fields);
        else if (isApiError(error) && error.isStaleData) setStale(true);
        else notify.error(error, 'Перелік не збережено');
      },
    });
  };

  const status = stale
    ? 'Перелік щойно змінив інший адміністратор. Оновіть його: ваші зміни не збережені.'
    : invalid || server
      ? 'Є помилка — вона підписана біля поля.'
      : dirty
        ? 'Є незбережені зміни.'
        : saved.updatedAt
          ? `Збережено ${formatInstant(saved.updatedAt)}${saved.updatedBy ? `, ${saved.updatedBy}` : ''}.`
          : 'Перелік ще не зберігали.';

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <Field label="Скільки днів після семестру приймати заявки" error={server?.window ?? live.window} className="w-full sm:w-80">
          <NumberInput
            value={draft.claimWindowDays}
            onValueChange={(claimWindowDays) => change({ ...draft, claimWindowDays })}
            min={EXTRA_TYPES_LIMITS.windowMin}
            max={EXTRA_TYPES_LIMITS.windowMax}
            disabled={save.isPending}
          />
        </Field>
        <Link to="/me/curator/claims" className={buttonClass({ variant: 'ghost' })}>
          Заявки студентів
        </Link>
      </div>

      {active.length === 0 ? (
        <EmptyState align="start" size="sm" title="Досягнень ще немає." description="Додайте перше — і студенти зможуть подавати заявки на бали." />
      ) : (
        <ol className="flex flex-col" aria-label="Досягнення за порядком у заявці">
          {active.map((row, index) => (
            <TypeRow
              key={row.key}
              row={row}
              errors={errorOf(row)}
              first={index === 0}
              last={index === active.length - 1}
              disabled={save.isPending}
              onPatch={(patch) => patchRow(row.key, patch)}
              onMove={(direction) => change({ ...draft, rows: move(draft.rows, row.key, direction) })}
              onRemove={() => removeRow(row)}
            />
          ))}
        </ol>
      )}

      <Button
        variant="ghost"
        className="-ms-4 self-start"
        iconStart={<Plus aria-hidden="true" className="size-4" />}
        disabled={save.isPending || active.length >= EXTRA_TYPES_LIMITS.types}
        onClick={() => change({ ...draft, rows: [...active, newRow(), ...draft.rows.filter((r) => !r.active)] })}
      >
        Додати досягнення
      </Button>

      {inactive.length > 0 ? (
        <details className="group">
          <summary className="cursor-pointer text-ui text-secondary marker:text-muted">Прибрані: {inactive.length}</summary>
          <ul className="anim-reveal mt-2 flex flex-col">
            {inactive.map((row) => (
              <li key={row.key} className="flex min-h-11 items-center gap-3 border-t border-separator py-1 first:border-t-0">
                <span className="min-w-0 flex-1 text-ui text-secondary [overflow-wrap:anywhere]">{row.name}</span>
                <Button variant="ghost" size="sm" onClick={() => restoreRow(row)} disabled={save.isPending}>
                  Повернути
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {dirty || stale || save.isPending ? (
        <BottomActionBar label="Збереження переліку" status={<span className={stale || invalid || server ? 'text-danger' : undefined}>{status}</span>}>
          {stale ? (
            <Button variant="primary" loading={reloading} onClick={onReload}>
              Оновити перелік
            </Button>
          ) : (
            <>
              <Button disabled={save.isPending} onClick={() => change(savedDraft)}>
                Скасувати
              </Button>
              <Button variant="primary" disabled={invalid} loading={save.isPending} onClick={submit}>
                Зберегти перелік
              </Button>
            </>
          )}
        </BottomActionBar>
      ) : (
        <p className="text-ui text-secondary">{status}</p>
      )}
    </div>
  );
}

interface TypeRowProps {
  row: ExtraTypeRow;
  errors: Partial<Record<'name' | 'points' | 'description', string>>;
  first: boolean;
  last: boolean;
  disabled: boolean;
  onPatch: (patch: Partial<ExtraTypeRow>) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}

function TypeRow({ row, errors, first, last, disabled, onPatch, onMove, onRemove }: TypeRowProps) {
  const label = row.name.trim() || 'нове досягнення';
  return (
    <li className="flex flex-col gap-3 border-t border-separator py-4 first:border-t-0 first:pt-0" data-testid="extra-type-row">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <Field label="Назва" error={errors.name} className="min-w-0 flex-1">
          <Input value={row.name} maxLength={EXTRA_TYPES_LIMITS.name} onChange={(e) => onPatch({ name: e.target.value })} disabled={disabled} />
        </Field>
        <Field label="Бали" error={errors.points} className="sm:w-36">
          <NumberInput
            value={row.points}
            onValueChange={(points) => onPatch({ points })}
            min={EXTRA_TYPES_LIMITS.pointsMin}
            max={EXTRA_TYPES_LIMITS.pointsMax}
            step={0.5}
            precision={2}
            disabled={disabled}
            decrementLabel={`Менше балів: ${label}`}
            incrementLabel={`Більше балів: ${label}`}
          />
        </Field>
      </div>
      <Field label="Пояснення для студента" error={errors.description}>
        <Input value={row.description} maxLength={EXTRA_TYPES_LIMITS.description} onChange={(e) => onPatch({ description: e.target.value })} disabled={disabled} />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Switch label="Потрібне фото чи PDF" checked={row.evidenceRequired} onCheckedChange={(evidenceRequired) => onPatch({ evidenceRequired })} disabled={disabled} />
        <div className="flex items-center gap-1">
          <IconButton label={`Вище: ${label}`} icon={<ArrowUp aria-hidden="true" className="size-4" />} onClick={() => onMove(-1)} disabled={disabled || first} />
          <IconButton label={`Нижче: ${label}`} icon={<ArrowDown aria-hidden="true" className="size-4" />} onClick={() => onMove(1)} disabled={disabled || last} />
          <Button variant="quiet" size="sm" onClick={onRemove} disabled={disabled} aria-label={`Прибрати: ${label}`}>
            Прибрати
          </Button>
        </div>
      </div>
    </li>
  );
}
