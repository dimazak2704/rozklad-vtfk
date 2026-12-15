import { Archive, FileImage, FileText, Info, Search, WifiOff, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { buildUrl } from '@/api/client';
import { usePublicHistoryFrom, useTelegramEnabled } from '@/api/meta';
import { openOrderDocument, orderDocumentUrl, usePublicChanges } from '@/api/public';
import { savedCopyTimeLabel, useSavedCopy } from '@/api/saved-copy';
import type { DocumentFormat, IsoDate, Uuid } from '@/api/types';
import { usePublicViewer } from '@/auth/usePublicViewer';
import { CHANGES_AHEAD_HINT, changesBounds } from '@/components/public/changes/changes-bounds';
import { ChangesDatePicker } from '@/components/public/changes/ChangesDatePicker';
import { ChangesList } from '@/components/public/changes/ChangesList';
import { HeaderParity } from '@/components/public/HeaderParity';
import { CHANGES_HISTORY_HINT, historyBound, isHistoryClosed } from '@/components/public/history';
import { SavedCopyNote } from '@/components/public/SavedCopyNote';
import { dominantReason, filterChangeGroups, hasMyTargets, myTargets } from '@/components/public/changes/changes-filter';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { useOnline } from '@/components/public/useOnline';
import {
  Button,
  EmptyState,
  ErrorState,
  HoverDetails,
  IconButton,
  Input,
  LoadingRegion,
  notify,
  PageErrorScope,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StatusDot,
  type MoreMenuItem,
} from '@/components/ui';
import {
  compareIsoDates,
  formatDayMonth,
  formatInstant,
  formatInstantTime,
  formatNumericDate,
  formatShortWeekdayDate,
  formatWeekdayDate,
  formatWeekdayDateAfterNa,
  isIsoDate,
  nearestStudyDay,
  relativeDayLabel,
  shiftStudyDay,
  todayInKyiv,
} from '@/lib/date';
import { useHotkeys } from '@/hooks/useHotkeys';
import { toClockMs } from '@/lib/clock';
import { countLabel } from '@/lib/labels';
import { useFavoritesStore } from '@/stores/favorites';

/** Пошук групи зʼявляється, лише коли список довгий: на 3–4 групи він тільки заважає. */
const SEARCH_FROM = 6;
/** Місцевий: «у 4 групах». */
const GROUP_FORMS_LOC = ['групі', 'групах', 'групах'] as const;
/** Знахідний після дієслова: «мають 1 групу». */
const GROUP_FORMS_ACC = ['групу', 'групи', 'груп'] as const;
/**
 * «Змін», а не «замін»: у списку й скасовані пари, інші аудиторії, додаткові й вичитані, а «заміну» студент читає як
 * іншого викладача.
 */
const ROW_FORMS = ['зміна', 'зміни', 'змін'] as const;
/** Знахідний після «Показано» і родовий після «з»: «Показано 1 зміну з 2 змін». */
const ROW_FORMS_ACC = ['зміну', 'зміни', 'змін'] as const;
const ROW_FORMS_GEN = ['зміни', 'змін', 'змін'] as const;
/** Порожній стан — речення на тлі сторінки, без рамки. */
const EMPTY_BOX = 'py-2';

function ChangesSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо заміни…">
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-4 rounded-panel border border-default bg-surface p-3.5">
            <Skeleton className="h-9 w-20" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

/** «Розпорядження №35 від 19.10.2026.pdf» — заголовок вкладки, поки файл вантажиться, і назва, якщо сервер своєї не дав. */
function documentFileName(kind: 'Розпорядження' | 'Доповнення', number: number | null, date: IsoDate, format: DocumentFormat): string {
  return `${kind} №${number ?? 'без номера'} від ${formatNumericDate(date)}.${format}`;
}

/**
 * «Заміни»: сьогодні, наступний день чи будь-яка дата. Під заголовком — лише дата й парність; над списком —
 * один рядок підсумку («4 зміни у 4 групах»); файли розпорядження — у «⋯»; номер і час публікації —
 * у картці «Джерело» під списком, поруч зі спільною причиною. Гість бачить заміни лише з `publicHistoryFrom`
 * (давнішу дату календар не дає обрати, а посилання на неї пояснює, що архів — для персоналу).
 */
export default function ChangesPage() {
  const [params, setParams] = useSearchParams();
  const online = useOnline();
  const today = todayInKyiv();
  const telegram = useTelegramEnabled();
  const home = nearestStudyDay(today);
  const following = shiftStudyDay(home, 1);
  const rawDate = params.get('date');
  const date = nearestStudyDay(isIsoDate(rawDate) ? rawDate : home);
  const query = params.get('q') ?? '';
  const mineOnly = params.get('mine') === '1';
  const favorites = useFavoritesStore((state) => state.favorites);
  const mine = useMemo(() => myTargets(favorites), [favorites]);
  const changes = usePublicChanges(date, { refetchInterval: date === today ? 60_000 : undefined });
  const staff = usePublicViewer() === 'staff';
  // з якої дати гість бачить заміни (null — без меж); сервер давнішу дату гостю не віддає
  const historyFrom = usePublicHistoryFrom();
  const historyClosed = isHistoryClosed(changes.error);
  // перше й останнє опубліковане розпорядження: поки грузиться інша дата, лишаємо відомі межі
  const [span, setSpan] = useState<{ publishedFrom?: IsoDate | null; publishedUntil?: IsoDate | null }>({});
  const fresh = changes.data;
  if (fresh && (fresh.publishedFrom !== span.publishedFrom || fresh.publishedUntil !== span.publishedUntil)) {
    setSpan({ publishedFrom: fresh.publishedFrom, publishedUntil: fresh.publishedUntil });
  }
  const bounds = changesBounds({ home, following, historyFrom, ...span });
  const openFrom = (iso: IsoDate) => bounds.min === null || compareIsoDates(iso, bounds.min) >= 0;
  const openUntil = (iso: IsoDate) => bounds.max === null || compareIsoDates(iso, bounds.max) <= 0;

  // сервер не відповів за 5 с чи недоступний, а Service Worker віддав збережену копію: це не «наживо»
  const savedCopy = useSavedCopy(buildUrl('/public/changes', { date }));
  const showSavedNote = Boolean(changes.data) && (!online || savedCopy.fromCache);

  useDocumentTitle(`Заміни на ${formatShortWeekdayDate(date)}`);

  const patch = (changesToApply: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changesToApply)) {
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  const setDate = (next: IsoDate) => patch({ date: nearestStudyDay(next) === home ? null : nearestStudyDay(next) });
  const previousDay = () => {
    const previous = shiftStudyDay(date, -1);
    if (openFrom(previous)) setDate(previous);
    else if (bounds.guestLimited) notify.info(CHANGES_HISTORY_HINT);
    else notify.info('Раніших розпоряджень немає.');
  };
  const nextDay = () => {
    const next = shiftStudyDay(date, 1);
    if (openUntil(next)) setDate(next);
    else notify.info(CHANGES_AHEAD_HINT);
  };
  // ←/→ — попередній і наступний навчальний день; окремих кнопок для цього на екрані немає
  useHotkeys([
    { keys: 'arrowleft', handler: previousDay, description: 'Попередній день', group: 'Заміни' },
    { keys: 'arrowright', handler: nextDay, description: 'Наступний день', group: 'Заміни' },
  ]);

  const groups = useMemo(() => changes.data?.groups ?? [], [changes.data]);
  // однакова причина в кожному рядку — шум: пишемо її один раз під списком, у рядку — лише інші
  const commonReason = useMemo(() => dominantReason(groups), [groups]);
  const filtered = useMemo(
    () => filterChangeGroups(groups, { query, courses: [], mineOnly: mineOnly && hasMyTargets(mine) }, mine),
    [groups, query, mineOnly, mine],
  );
  const filtering = query.trim() !== '' || (mineOnly && hasMyTargets(mine));
  const rowCount = filtered.reduce((sum, g) => sum + g.items.length, 0);
  const order = changes.data?.order;
  const amendments = changes.data?.amendments ?? [];
  const past = compareIsoDates(date, today) < 0;

  const quickDay = (iso: IsoDate) => relativeDayLabel(iso, today) ?? formatShortWeekdayDate(iso);

  let content;
  if (changes.fetchStatus === 'paused' && !changes.data) {
    // без мережі запит дати стоїть на паузі (offlineFirst чекає мережу): пояснюємо, а не крутимо силуети
    content = (
      <EmptyState
        className={EMPTY_BOX}
        icon={<WifiOff aria-hidden="true" className="size-5" />}
        title="Заміни на цю дату не збережено на пристрої"
        description="Без інтернету відкриваються лише ті дні, які ви вже переглядали. Підключіться до мережі — заміни завантажаться самі."
        action={
          date !== home ? (
            <Button variant="secondary" onClick={() => setDate(home)}>
              {home === today ? 'Заміни на сьогодні' : `Заміни на ${quickDay(home).toLocaleLowerCase('uk')}`}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (changes.isPending) {
    content = <ChangesSkeleton />;
  } else if (historyClosed) {
    // не збій: гостю давні заміни не показують — пояснюємо й ведемо до найранішої відкритої дати
    const bound = historyBound(changes.error, historyFrom);
    const earliest = bound ? nearestStudyDay(bound) : null;
    content = (
      <EmptyState
        className={EMPTY_BOX}
        icon={<Archive aria-hidden="true" className="size-5" />}
        title="Цей день уже в архіві"
        description={
          bound
            ? `Без входу на сайті видно заміни з ${formatDayMonth(bound)} і на всі наступні дні. ${CHANGES_HISTORY_HINT}`
            : `Без входу на сайті видно заміни лише за останні дні й на майбутнє. ${CHANGES_HISTORY_HINT}`
        }
        action={
          <Button variant="secondary" onClick={() => setDate(earliest ?? home)}>
            {`Заміни на ${quickDay(earliest ?? home).toLocaleLowerCase('uk')}`}
          </Button>
        }
      />
    );
  } else if (changes.isError) {
    content = (
      <ErrorState
        error={changes.error}
        title="Не вдалося завантажити заміни"
        onRetry={() => void changes.refetch()}
        retrying={changes.isFetching}
      />
    );
  } else if (groups.length === 0 && !order && !changes.data.studyDay) {
    // свято, канікули чи день поза семестром: «діє звичайний розклад» тут неправда
    content = (
      <EmptyState
        className={EMPTY_BOX}
        title={past ? 'Цього дня занять не було' : 'Цього дня занять немає'}
        description={
          changes.data.parity === null
            ? 'Дата поза семестром — канікули. Розклад цього дня не діє, замін немає.'
            : 'Свято або день без занять для всього коледжу. Розклад цього дня не діє, замін немає.'
        }
        action={
          date !== home ? (
            <Button variant="secondary" onClick={() => setDate(home)}>
              {home === today ? 'Заміни на сьогодні' : `Заміни на ${quickDay(home).toLocaleLowerCase('uk')}`}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (groups.length === 0) {
    content = (
      <EmptyState
        className={EMPTY_BOX}
        title={order ? 'Змін для груп немає' : past ? 'Змін не було' : 'Розпорядження ще не опубліковано'}
        description={
          order
            ? `У розпорядженні №${order.number} змін для груп немає — заняття йдуть за розкладом.`
            : past
              ? 'Цього дня заняття йшли за розкладом.'
              : `Поки що діє звичайний розклад. Щойно диспетчер опублікує розпорядження, зміни зʼявляться тут${telegram ? ' і в Telegram-боті' : ''}.`
        }
        action={
          date !== home ? (
            <Button variant="secondary" onClick={() => setDate(home)}>
              {home === today ? 'Заміни на сьогодні' : `Заміни на ${quickDay(home).toLocaleLowerCase('uk')}`}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (filtered.length === 0) {
    content = (
      <EmptyState
        className={EMPTY_BOX}
        title="За цим фільтром змін немає"
        description={`Загалом зміни мають ${countLabel(groups.length, GROUP_FORMS_ACC)}. Перевірте код групи або скиньте фільтри.`}
        action={
          <Button variant="secondary" onClick={() => patch({ q: null, mine: null })}>
            Скинути фільтри
          </Button>
        }
      />
    );
  } else {
    content = (
      <ChangesList groups={filtered} date={date} myGroupIds={mine.groupIds} mainOrderNumber={order?.number ?? null} commonReason={commonReason} />
    );
  }

  // гість — звичайним посиланням; персонал — запитом з токеном (давні файли сервер віддає лише йому)
  const documentItem = (
    label: string,
    icon: MoreMenuItem['icon'],
    file: { id: Uuid; number: number | null; kind: 'Розпорядження' | 'Доповнення' },
    format: DocumentFormat,
  ): MoreMenuItem =>
    staff
      ? {
          label,
          icon,
          onSelect: () =>
            void openOrderDocument(file.id, format, documentFileName(file.kind, file.number, date, format)).catch((error: unknown) =>
              notify.error(error, 'Не вдалося відкрити розпорядження'),
            ),
        }
      : { label, icon, href: orderDocumentUrl(file.id, format) };
  const more: MoreMenuItem[] = [];
  if (order && !order.imported) {
    const main = { id: order.id, number: order.number, kind: 'Розпорядження' as const };
    more.push(
      documentItem(`Розпорядження №${order.number} — зображення`, <FileImage aria-hidden="true" className="size-4" />, main, 'png'),
      documentItem(`Розпорядження №${order.number} — PDF`, <FileText aria-hidden="true" className="size-4" />, main, 'pdf'),
    );
  }
  for (const amendment of amendments.filter((item) => !item.imported)) {
    more.push(
      documentItem(
        `Доповнення №${amendment.number} — PDF`,
        <FileText aria-hidden="true" className="size-4" />,
        { id: amendment.id, number: amendment.number, kind: 'Доповнення' },
        'pdf',
      ),
    );
  }

  const totalRows = groups.reduce((sum, g) => sum + g.items.length, 0);
  const updated = changes.dataUpdatedAt > 0 ? formatInstantTime(new Date(toClockMs(changes.dataUpdatedAt)).toISOString()) : null;
  // один рядок підсумку над списком: скільки змін (і «наживо», коли це сьогодні); час оновлення — у «Джерелі»
  const summary =
    groups.length > 0 ? (
      <h2 className="flex flex-wrap items-center gap-x-2 text-ui font-semibold text-primary" aria-live="polite">
        {date === today && online && !savedCopy.fromCache ? <StatusDot tone="live" label="Оновлюється наживо" /> : null}
        {filtering
          ? `Показано ${countLabel(rowCount, ROW_FORMS_ACC)} з ${countLabel(totalRows, ROW_FORMS_GEN)}`
          : `${countLabel(totalRows, ROW_FORMS)} у ${countLabel(groups.length, GROUP_FORMS_LOC)}`}
      </h2>
    ) : null;

  // номери документів і час публікації потрібні тим, хто звіряє з папером: вони в картці «Джерело», не в тексті
  const sourceDetails = order ? (
    <div className="flex flex-col gap-1 text-ui text-secondary">
      <p>
        Розпорядження{order.number !== null ? <span className="figures"> №{order.number}</span> : null}
        {/* паперове розпорядження внесене в систему пізніше: час імпорту — не час видання */}
        {order.imported ? (
          <> (паперове, внесене в систему)</>
        ) : order.publishedAt ? (
          <>
            , опубліковано <span className="figures">{formatInstant(order.publishedAt)}</span>
            {/* виправлене під тим самим номером: рядки вище — уже виправлена версія */}
            {order.correctedAt ? (
              <>
                , виправлено <span className="figures">{formatInstant(order.correctedAt)}</span>
              </>
            ) : null}
          </>
        ) : null}
        .
      </p>
      {/* рядки доповнень надруковані в їхніх власних документах, не в основному розпорядженні */}
      {amendments.length > 0 ? (
        <p>
          <span>
            доповнення{' '}
            {amendments.map((amendment, index) => (
              <span key={amendment.id} className="figures">
                {index > 0 ? ', ' : ''}№{amendment.number}
              </span>
            ))}
          </span>
          .
        </p>
      ) : null}
      {updated ? (
        <p className="text-muted">
          Сторінка оновлена о <span className="figures">{updated}</span>.
        </p>
      ) : null}
    </div>
  ) : null;

  const source = order ? (
    <p className="flex flex-wrap items-center gap-x-2 text-caption text-muted">
      {commonReason ? <span>Причина — {commonReason.toLocaleLowerCase('uk')}, якщо біля рядка не сказано інше.</span> : null}
      <HoverDetails content={sourceDetails} label="Джерело замін" side="top">
        <button
          type="button"
          className="-mx-1 inline-flex min-h-7 items-center gap-1 rounded-control px-1 font-semibold text-secondary focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11"
        >
          <Info aria-hidden="true" className="size-3.5" />
          <span className="u-line">Джерело</span>
        </button>
      </HoverDetails>
    </p>
  ) : null;

  const showSearch = groups.length >= SEARCH_FROM || query.trim() !== '';
  const showMine = hasMyTargets(mine) && groups.length > 1;

  return (
    // шапка — на всю ширину сторінки, як на /g/: перемикач днів і календар закінчуються на правому краї контейнера;
    // фільтри й список — колонкою для читання (max-w-4xl)
    // «архів недоступний» — не помилка сторінки: про нього каже сам список
    <PageErrorScope queries={[historyClosed ? null : changes]} title="Заміни зараз не завантажуються">
      <PageHeader
        size="headline"
        title={
          <>
            <span aria-hidden="true">Заміни</span>
            <span className="sr-only">{`Заміни на ${formatWeekdayDateAfterNa(date)}`}</span>
          </>
        }
        meta={
          <>
            <span>{formatWeekdayDate(date)}</span>
            {changes.data?.parity ? (
              <>
                <span aria-hidden="true">·</span>
                <HeaderParity parity={changes.data.parity} />
              </>
            ) : null}
          </>
        }
        controls={
          <>
            <SegmentedControl
              aria-label="Швидкий вибір дня"
              value={date === home ? 'home' : date === following ? 'next' : ''}
              onValueChange={(value) => setDate(value === 'home' ? home : following)}
              options={[
                { value: 'home', label: quickDay(home) },
                { value: 'next', label: quickDay(following) },
              ]}
            />
            <ChangesDatePicker
              value={date}
              today={today}
              onChange={setDate}
              minDate={bounds.min}
              maxDate={bounds.max}
              hint={bounds.guestLimited ? CHANGES_HISTORY_HINT : null}
            />
          </>
        }
        more={more}
      />

      {showSearch || showMine ? (
        <section aria-label="Фільтри" className="flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-2.5">
          {showSearch ? (
            <div className="w-full sm:w-72">
              <Input
                value={query}
                onChange={(event) => patch({ q: event.target.value })}
                placeholder="Група, напр. 4КІ1"
                aria-label="Знайти групу"
                iconStart={<Search aria-hidden="true" className="size-4" />}
                endSlot={
                  query ? (
                    <IconButton
                      label="Очистити пошук групи"
                      size="sm"
                      icon={<X aria-hidden="true" className="size-4" />}
                      onClick={() => patch({ q: null })}
                      className="size-7 text-muted hover:text-primary"
                    />
                  ) : undefined
                }
              />
            </div>
          ) : null}
          {showMine ? (
            <SegmentedControl
              aria-label="Які заміни показати"
              value={mineOnly ? 'mine' : 'all'}
              onValueChange={(value) => patch({ mine: value === 'mine' ? '1' : null })}
              options={[
                { value: 'all', label: 'Усі' },
                { value: 'mine', label: 'Лише мої' },
              ]}
            />
          ) : null}
        </section>
      ) : null}

      <div aria-busy={changes.isFetching && !changes.isPending ? true : undefined} className="flex max-w-4xl flex-col gap-3">
        {showSavedNote ? (
          <SavedCopyNote online={online} onRefresh={() => void changes.refetch()}>
            {savedCopy.fromCache && savedCopy.savedAt !== null
              ? `Показано заміни, збережені ${savedCopyTimeLabel(savedCopy.savedAt)} — могли змінитися.`
              : 'Показано збережені заміни — могли змінитися.'}
          </SavedCopyNote>
        ) : null}
        {summary}
        {content}
        {source}
      </div>
    </PageErrorScope>
  );
}
