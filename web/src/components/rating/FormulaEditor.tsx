import { useMemo, useState } from 'react';
import { isApiError } from '@/api/errors';
import { useRatingScheme, useSaveRatingScheme, type RatingSchemeDto, type RatingScheme } from '@/api/rating';
import { BottomActionBar, Button, ErrorState, LoadingRegion, MoreMenu, notify, Skeleton } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { DEFAULT_SCHEME } from './defaults';
import { LiveSample } from './LiveSample';
import { SchemeForm } from './SchemeForm';
import { draftErrors, sameScheme, serverSchemeErrors, toWire, type SchemeErrors } from './scheme-draft';

/** The «Формула» tab: the formula form beside its live sample, saved as a whole with the version it was read at. */
export function FormulaEditor() {
  const query = useRatingScheme();
  if (query.isPending) return <FormulaSkeleton />;
  if (query.isError) {
    return <ErrorState error={query.error} title="Формулу рейтингу не завантажено" onRetry={() => void query.refetch()} retrying={query.isFetching} />;
  }
  return <FormulaForm saved={query.data} onReload={() => void query.refetch()} reloading={query.isFetching} />;
}

function FormulaSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо формулу рейтингу…" className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-24 w-full" />
      </div>
      <Skeleton className="h-80 w-full rounded-panel" />
    </LoadingRegion>
  );
}

function FormulaForm({ saved, onReload, reloading }: { saved: RatingSchemeDto; onReload: () => void; reloading: boolean }) {
  const [draft, setDraft] = useState<RatingScheme>(saved.scheme);
  const [base, setBase] = useState(saved);
  const [serverErrors, setServerErrors] = useState<SchemeErrors>({});
  const [stale, setStale] = useState(false);
  const save = useSaveRatingScheme();

  // a new record from the server (after saving or reloading): the draft starts from it again
  if (saved.version !== base.version) {
    setBase(saved);
    setDraft(saved.scheme);
    setStale(false);
    setServerErrors({});
  }

  const live = useMemo(() => draftErrors(draft), [draft]);
  const errors: SchemeErrors = { ...serverErrors, ...live };
  const invalid = Object.keys(live).length > 0;
  const dirty = !sameScheme(draft, base.scheme);

  const change = (next: RatingScheme) => {
    setDraft(next);
    setServerErrors({});
  };

  const submit = () => {
    if (invalid) return;
    save.mutate(
      { scheme: toWire(draft), version: base.version },
      {
        onSuccess: () => notify.success('Формулу рейтингу збережено'),
        onError: (error) => {
          const fields = serverSchemeErrors(error);
          if (fields) setServerErrors(fields);
          else if (isApiError(error) && error.isStaleData) setStale(true);
          else notify.error(error, 'Формулу не збережено');
        },
      },
    );
  };

  const status = stale
    ? 'Формулу щойно змінив інший адміністратор. Оновіть її: ваші зміни не збережені.'
    : invalid
      ? 'У формулі є помилка — вона підписана біля поля.'
      : dirty
        ? 'Є незбережені зміни.'
        : saved.updatedAt
          ? `Збережено ${formatInstant(saved.updatedAt)}${saved.updatedBy ? `, ${saved.updatedBy}` : ''}.`
          : 'Типова формула коледжу.';

  const moreMenu = (
    <MoreMenu
      label="Ще дії з формулою"
      items={[
        { label: 'Скасувати зміни', disabled: !dirty, onSelect: () => change(base.scheme) },
        { label: 'Повернути типову формулу', disabled: sameScheme(draft, DEFAULT_SCHEME), onSelect: () => change(structuredClone(DEFAULT_SCHEME)) },
      ]}
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <SchemeForm draft={draft} onChange={change} errors={errors} conversion={saved.conversion} disabled={save.isPending} />
        <div className="order-first lg:sticky lg:top-[calc(var(--sticky-top,4rem)+1rem)] lg:order-none">
          <LiveSample scheme={draft} conversion={saved.conversion} invalid={invalid} />
        </div>
      </div>
      {/* липка панель — лише коли є що зберігати чи пояснювати; без змін вона б накривала приклад на телефоні */}
      {dirty || invalid || stale || save.isPending ? (
        <BottomActionBar label="Збереження формули" status={<span className={stale || invalid ? 'text-danger' : undefined}>{status}</span>}>
          {stale ? (
            <Button variant="primary" loading={reloading} onClick={onReload}>
              Оновити формулу
            </Button>
          ) : (
            <>
              {moreMenu}
              <Button variant="primary" disabled={!dirty || invalid} loading={save.isPending} onClick={submit}>
                Зберегти формулу
              </Button>
            </>
          )}
        </BottomActionBar>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-ui text-secondary">{status}</p>
          {moreMenu}
        </div>
      )}
    </div>
  );
}
