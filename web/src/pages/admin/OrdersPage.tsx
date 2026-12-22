import { Archive, ArrowLeft, FileText, Send, Trash2, TriangleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavigationType, useNavigationType, useSearchParams } from 'react-router';
import {
  useChanges,
  useDailyLiveSync,
  useDashboard,
  useNextOrderNumber,
  useOrder,
  useOrderDraft,
  useOrders,
  usePublishOrder,
} from '@/api/admin-daily';
import { usePublicMeta, useTelegramEnabled } from '@/api/meta';
import { isApiError } from '@/api/errors';
import { qk } from '@/api/queryKeys';
import type { ChangeDto, IsoDate, OrderDto, Uuid } from '@/api/types';
import { useFreshSources } from '@/components/admin-daily/dashboard/useFreshSources';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { OutsideSemester } from '@/components/admin-daily/OutsideSemester';
import { changeHref } from '@/components/admin-daily/model';
import { outsideSemester } from '@/components/admin-daily/study-days';
import { DeliverySummary, MailDeliveryNote } from '@/components/admin-daily/orders/DeliverySummary';
import { CorrectionChanges, OrderVersions } from '@/components/admin-daily/orders/Correction';
import { LostNotes } from '@/components/admin-daily/orders/LostNotes';
import { NotesEditor } from '@/components/admin-daily/orders/NotesEditor';
import { applyArchiveSearch, type ArchiveSearch } from '@/components/admin-daily/orders/useArchiveSearch';
import { useDeleteImported } from '@/components/admin-daily/orders/useDeleteImported';
import { discardNotes, hasUnsavedNotes, saveUnsavedNotes, useUnsavedNoteIds } from '@/components/admin-daily/orders/unsaved-notes';
import { UnsavedNotesGuard } from '@/components/admin-daily/orders/UnsavedNotesGuard';
import { useOrderFiles } from '@/components/admin-daily/orders/OrderFiles';
import { OrderRows } from '@/components/admin-daily/orders/OrderRows';
import { OrderSheet } from '@/components/admin-daily/orders/OrderSheet';
import { OrdersArchive } from '@/components/admin-daily/orders/OrdersArchive';
import { PublishDialog } from '@/components/admin-daily/orders/PublishDialog';
import { leftOutOf } from '@/components/admin-daily/orders/left-out';
import { NoSemester } from '@/components/calendar/NoSemester';
import {
  Button,
  buttonClass,
  Chip,
  EmptyState,
  failedToLoad,
  LoadingRegion,
  PageErrorScope,
  PageHeader,
  Section,
  SegmentedControl,
  Skeleton,
  StaleNote,
  notify,
  type MoreMenuItem,
  type QueryLike,
} from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { usePushOnce } from '@/hooks/usePushOnce';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import {
  compareIsoDates,
  formatInstant,
  formatLongDate,
  formatWeekdayDate,
  formatWeekdayDateAfterDo,
  formatWeekdayDateAfterNa,
  isWeekend,
  shiftStudyDay,
} from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import { useRegisterCommands } from '@/stores/commands';
import { trackFinal } from '@/lib/undo/actions';

const ROWS = ['рядок', 'рядки', 'рядків'] as const;

function SheetSkeleton() {
  return (
    <LoadingRegion label="Складаємо розпорядження…" className="w-full max-w-[52rem]">
      <div className="flex flex-col gap-3 rounded-panel bg-sunken p-6">
        <Skeleton className="mx-auto h-5 w-1/2" />
        <Skeleton className="mx-auto mb-4 h-4 w-1/3" />
        {[0, 1, 2, 3].map((key) => (
          <Skeleton key={key} className="h-6 w-full" />
        ))}
      </div>
    </LoadingRegion>
  );
}

/** «Чернетка», «Чернетка доповнення», «Виправлення №35» — що зараз складають на дату. */
function draftLabel(kind: OrderDto['kind'], correctedNumber: number | null): string {
  if (kind === 'CORRECTION') return correctedNumber !== null ? `Виправлення №${correctedNumber}` : 'Виправлення';
  return kind === 'AMENDMENT' ? 'Чернетка доповнення' : 'Чернетка';
}

/**
 * Розпорядження: дату обирають у верхній панелі (одна на всі щоденні екрани), тут — чернетка на робочу дату у форматі коледжу, примітки, публікація з номером, файли й
 * розсилка після публікації, архів з пошуком. На телефоні аркуш A4 нечитабельний — там ті самі рядки списком.
 */
export default function OrdersPage() {
  const { date, today, setDate } = useWorkingDate();
  const meta = usePublicMeta();
  useDailyLiveSync();
  const fresh = useFreshSources();
  const wide = useMediaQuery('(min-width: 640px)', true);
  const semester = meta.data?.semester ?? null;
  // поза семестром (чи без нього) чернетки немає: сервер відповів би 422. Поки семестр не відомий, питаємо як звичайно
  const noStudies = Boolean(meta.data) && outsideSemester(date, date, semester);
  const weekend = isWeekend(date);

  const draft = useOrderDraft(date, !weekend && !noStudies);
  const queryClient = useQueryClient();
  const draftSignature = draft.data ? `${draft.data.id}:${draft.data.items.length + draft.data.roomChanges.length}` : null;
  // сервер будує чернетку під час запиту — списки (тиждень, архів) мають побачити її одразу
  useEffect(() => {
    if (draftSignature) void queryClient.invalidateQueries({ queryKey: [...qk.admin.orders.all, 'list'] });
  }, [draftSignature, queryClient]);
  const dayOrders = useOrders({ from: date, to: date, status: 'PUBLISHED' });
  // список попередньої дати (keepPreviousData) — не документи цієї дати
  const dayOrdersData = dayOrders.isPlaceholderData ? undefined : dayOrders.data;
  // щойно видалене паперове розпорядження: список дати ще перечитується, а відкривати його вже не можна
  const [deletedId, setDeletedId] = useState<Uuid | null>(null);
  const publishedOfDay = useMemo(
    () => (dayOrdersData?.items ?? []).filter((item) => item.id !== deletedId).sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
    [dayOrdersData, deletedId],
  );
  // документ з архіву (чи щойно опублікований), відкритий на цій робочій даті
  const [viewed, setViewed] = useState<{ id: Uuid; forDate: IsoDate } | null>(null);
  // ?order=… — посилання на конкретний документ (зі стрічки подій, з картки рішення): відкриваємо саме його,
  // навіть коли на дату вже є новіша чернетка; «Назад/Вперед» між такими адресами теж міняє документ
  const [params, setParams] = useSearchParams();
  const orderParam = params.get('order');
  const shouldPushOrder = usePushOnce(params.toString());
  const [syncedParam, setSyncedParam] = useState<string | null>(null);
  if (orderParam !== syncedParam) {
    setSyncedParam(orderParam);
    if (orderParam) setViewed({ id: orderParam, forDate: date });
  }
  const viewedId = viewed && viewed.forDate === date ? viewed.id : null;
  // диспетчер відкрив інший документ чи іншу дату — адреса більше не вказує на старий
  useEffect(() => {
    if (orderParam && orderParam !== viewedId) {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('order');
          return next;
        },
        { replace: true },
      );
    }
  }, [orderParam, viewedId, setParams]);
  // справжня чернетка — лише DRAFT з рядками; сервер на дату з опублікованим документом може віддати сам документ,
  // а самі автопримітки періодів (НС) — ще не зміни, заради яких варто відкривати чернетку замість документа
  const draftHasRows = Boolean(
    draft.data && draft.data.status === 'DRAFT' && draft.data.items.length + draft.data.roomChanges.length > 0,
  );
  // незбережені примітки живуть за id документа, доки відкрита сторінка: сусідній документ дати й архів їх не стирають
  const unsaved = useUnsavedNoteIds();
  useEffect(() => () => discardNotes(), []);
  const dayDraft = draft.data?.status === 'DRAFT' ? draft.data : null;
  const dayDraftUnsaved = dayDraft !== null && unsaved.includes(dayDraft.id);
  const draftOpen = draftHasRows || dayDraftUnsaved;
  // чернетка ще їде: чи відкривати замість неї документ, поки невідомо
  const defaultPublishedId = !draftOpen && !draft.isLoading && publishedOfDay.length > 0 ? (publishedOfDay.at(-1)?.id ?? null) : null;
  const detailId = viewedId ?? defaultPublishedId;
  const detail = useOrder(detailId);
  // документа з посилання вже немає (видалено чи хибний id): кажемо про це, а не показуємо інший замість нього
  const targetGone = detailId !== null && detailId === orderParam && isApiError(detail.error) && detail.error.status === 404;
  const source = detailId ? detail : draft;
  const order: OrderDto | undefined = source.data;
  const parent = useOrder(order?.parentId ?? null);
  const changes = useChanges(order?.date ?? date);
  const changesById = useMemo(() => new Map<Uuid, ChangeDto>((changes.data ?? []).map((c) => [c.id, c])), [changes.data]);
  // пари без рішення, очікування й відмови без нового кандидата — це знає сервер (панель на дату)
  const dayDashboard = useDashboard(order?.date ?? date);
  const leftOut = leftOutOf(dayDashboard.isPlaceholderData ? undefined : dayDashboard.data);
  const unresolved = leftOut.undecided + leftOut.pending + leftOut.declined;
  // архів — у адресі (?view=archive): з документа, відкритого з архіву, «Назад» повертає до того самого архіву
  // з тим самим пошуком і сторінкою, а не виходить з розпоряджень
  const view: 'document' | 'archive' = params.get('view') === 'archive' ? 'archive' : 'document';
  const inArchive = view === 'archive';
  const setView = (next: 'document' | 'archive') =>
    setParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        if (next === 'archive') copy.set('view', 'archive');
        else copy.delete('view');
        return copy;
      },
      { replace: true },
    );
  // повернулися в архів «Назад» з документа: фокус — на номер щойно відкритого документа, а не на початок сторінки
  // (перемикач «Документ/Архів» фокус не забирає: це лише кроки історії). Відкрили документ з архіву — фокус на
  // «Документ» угорі, щоб наступний Tab ішов документом
  const archiveRef = useRef<HTMLElement>(null);
  const navigationType = useNavigationType();
  const prevInArchive = useRef(inArchive);
  useEffect(() => {
    const was = prevInArchive.current;
    prevInArchive.current = inArchive;
    if (was === inArchive) return;
    if (inArchive && navigationType === NavigationType.Pop) {
      archiveRef.current?.querySelector<HTMLElement>('[aria-current="true"] [data-row-open]')?.focus();
    } else if (!inArchive && navigationType === NavigationType.Push) {
      document.querySelector<HTMLElement>('#orders-view [aria-checked="true"]')?.focus({ preventScroll: true });
    }
  }, [inArchive, navigationType]);
  const next = useNextOrderNumber(semester ?? undefined);
  const publish = usePublishOrder();
  const telegram = useTelegramEnabled();
  // вікно публікації належить одній чернетці: над іншим документом чи датою воно само не відкривається
  const [publishFor, setPublishFor] = useState<{ id: Uuid; date: IsoDate } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [takenDraft, setTakenDraft] = useState<typeof publishFor>(null);
  // публікація не вдалася чи відповідь загубилась: доки документ не перечитано, він може бути вже опублікований
  const [failedPublish, setFailedPublish] = useState<{ id: Uuid; at: number } | null>(null);
  // так само чернетка, відкрита за посиланням, з памʼяті: її могли опублікувати, поки нас тут не було
  const maybePublished =
    (failedPublish !== null && failedPublish.id === order?.id && source.dataUpdatedAt < failedPublish.at) || (detailId !== null && !detail.isFetchedAfterMount);
  const files = useOrderFiles(order);
  const deleteImported = useDeleteImported();

  const isDraft = order?.status === 'DRAFT';
  const rows = order ? order.items.length + order.roomChanges.length : 0;
  const empty = Boolean(order && rows + order.notes.length === 0);
  const canPublish = Boolean(isDraft && order && !empty);
  const archived = Boolean(viewedId && order && order.date !== date);

  // чернетка виправлення: номер не новий — це те саме опубліковане розпорядження
  const correcting = isDraft && order?.kind === 'CORRECTION';
  const correctedNumber = correcting ? (parent.data?.number ?? null) : null;

  // «Вичитано», якого ще немає в опублікованому: лише воно зніме наступні пари дисципліни. Рядок документа каже це й
  // тоді, коли змін дати ще немає чи їх не вдалося завантажити: краще зайве попередження, ніж мовчання
  const finishesDiscipline = Boolean(
    order?.items.some(
      (item) => item.rowType === 'FINISHED' && (item.changeId ? changesById.get(item.changeId)?.status : undefined) !== 'APPLIED',
    ),
  );

  // що на екрані зараз, поки публікація в дорозі: людина могла піти («Назад», інша дата, архів, інший розділ)
  const place = useRef<{ date: IsoDate; inArchive: boolean; orderId: Uuid | null; draftId: Uuid | null } | null>(null);
  const [orderId, draftId] = [order?.id ?? null, dayDraft?.id ?? null];
  useEffect(() => {
    place.current = { date, inArchive, orderId, draftId };
    return () => {
      place.current = null;
    };
  }, [date, inArchive, orderId, draftId]);
  const hasLeft = (id: Uuid, forDate: IsoDate) => {
    const now = place.current;
    return !now || now.inArchive || now.date !== forDate || (now.orderId !== id && now.draftId === id);
  };

  const runPublish = async () => {
    if (!order) throw new Error('Немає чернетки');
    const corrected = order.kind === 'CORRECTION';
    setPublishing(true);
    let published: OrderDto;
    try {
      published = await publish.mutateAsync(order.id);
      setPublishFor(null);
      setViewed({ id: published.id, forDate: date });
    } catch (error) {
      setFailedPublish({ id: order.id, at: Date.now() });
      // відмову показує вікно публікації; людина вже не біля документа — вікна немає, і про неї каже сповіщення
      if (hasLeft(order.id, date)) {
        notify.error(error, `Не вдалося опублікувати ${corrected ? 'виправлення' : 'розпорядження'} на ${formatWeekdayDateAfterNa(order.date)}`);
      }
      throw error;
    } finally {
      setPublishing(false);
    }
    const title = `${published.kind === 'AMENDMENT' ? 'Доповнення' : 'Розпорядження'} №${published.number ?? '—'}`;
    if (corrected) {
      notify.success(`${title} виправлено`);
      trackFinal(
        `Виправлено: ${title.toLocaleLowerCase('uk')}`,
        'Виправлення не скасовується: нові зміни на цю дату підуть у наступне виправлення того самого розпорядження',
        telegram
          ? 'Групам і викладачам змінених рядків, які підключили Telegram, надсилаємо виправлення.'
          : 'Викладачам змінених рядків, які мають обліковий запис, надсилаємо листи. На сайті вже виправлений документ.',
      );
      return published;
    }
    notify.success(`${title} опубліковано`);
    trackFinal(
      `Опубліковано: ${title.toLocaleLowerCase('uk')}`,
      'Опубліковане розпорядження не скасовується: нові зміни на цю дату підуть у його виправлення під тим самим номером',
      telegram
        ? 'Групам і викладачам, які підключили Telegram, надсилаємо їхні рядки.'
        : 'Викладачам, які мають обліковий запис, надсилаємо листи з їхніми рядками. Зміни вже на сайті.',
    );
    return published;
  };

  const editedId = isDraft && order ? order.id : null;
  const dayDraftLabel = dayDraft ? draftLabel(dayDraft.kind, publishedOfDay.find((item) => item.id === dayDraft.parentId)?.number ?? null) : null;
  // документа вже не правлять на цій сторінці: чернетку опублікували чи прибрали, поки диспетчер писав
  const lost = draft.isPending && draft.isEnabled ? [] : unsaved.filter((id) => id !== dayDraft?.id && id !== editedId);
  // публікація без незбережених приміток назавжди лишила б документ без них (номер наскрізний)
  const requestPublish = async () => {
    if (!order) return;
    if (hasUnsavedNotes(order.id)) {
      const draftId = order.id;
      const saved = await confirm({
        title: 'Спершу зберегти примітки?',
        description: 'Незбережені зміни в примітках не потраплять у розпорядження. Після публікації його змінюють лише виправленням.',
        confirmLabel: 'Зберегти примітки',
        cancelLabel: 'Залишитися',
        onConfirm: async () => {
          if (!(await saveUnsavedNotes(draftId))) throw new Error('Примітки не збережено. Виправте їх і спробуйте ще раз.');
        },
      });
      if (!saved) return;
    }
    setPublishFor({ id: order.id, date });
  };

  // чернетки, для якої відкрили вікно, на екрані вже немає. Поки йде власна публікація, це ще не новина: чекаємо відповіді
  if (publishFor && !publishing && (inArchive || !canPublish || order?.id !== publishFor.id)) {
    setPublishFor(null);
    // пояснюємо лише зміну самої чернетки; людина сама пішла на іншу дату, документ чи в архів — вікно просто закривається
    if (!inArchive && publishFor.date === date && (order?.id === publishFor.id || dayDraft?.id !== publishFor.id)) setTakenDraft(publishFor);
  }
  useEffect(() => {
    if (takenDraft) notify.info('Цю чернетку вже опублікували або змінили', { description: 'На сторінці — свіжий стан розпорядження.' });
  }, [takenDraft]);

  useRegisterCommands(
    canPublish && !inArchive ? [{ id: 'publish-order', label: 'Опублікувати розпорядження', group: 'Розпорядження', icon: Send, perform: () => void requestPublish() }] : [],
  );

  const selectDay = (day: IsoDate) => {
    setViewed(null);
    setDate(day);
  };

  // не вирішено лише одну зміну, і вона чекає відповіді — ведемо просто до неї
  const pendingChanges = (changes.data ?? []).filter((change) => change.status === 'PENDING_CONFIRMATION');
  const onlyPending = unresolved === 1 && leftOut.pending === 1 && pendingChanges.length === 1 ? pendingChanges[0] : undefined;
  const changesLink = onlyPending ? changeHref(onlyPending) : `/admin/changes?date=${order?.date ?? date}`;
  const publishedAt = order?.publishedAt ?? publishedOfDay.find((o) => o.id === order?.id)?.publishedAt ?? null;
  // один рядок контексту: що це за документ і в якому він стані
  const status = !order
    ? null
    : order.status === 'PUBLISHED'
      ? `№${order.number ?? '—'} на ${formatWeekdayDateAfterNa(order.date)}${publishedAt ? ` · опубліковано ${formatInstant(publishedAt)}` : ''}${order.correctedAt ? ` · виправлено ${formatInstant(order.correctedAt)}` : ''}`
      : `${draftLabel(order.kind, correctedNumber)} на ${formatWeekdayDateAfterNa(order.date)}${rows > 0 ? ` · ${countLabel(rows, ROWS)}` : ''}`;

  const primary = canPublish ? (
    <Button variant="primary" onClick={() => void requestPublish()} iconStart={<Send aria-hidden="true" className="size-4" />}>
      {correcting
        ? `Опублікувати виправлення${correctedNumber !== null ? ` №${correctedNumber}` : ''}`
        : next.nextNumber !== null
          ? `Опублікувати №${next.nextNumber}`
          : 'Опублікувати'}
    </Button>
  ) : (
    files.pdfButton
  );
  // «⋯» — лише справжні другорядні дії з документом (файли); «До замін» уже є в реченні про очікування й у меню розділів
  const more: MoreMenuItem[] = files.menu;

  // одна помилка на сторінку: чернетка чи документ дати; повтор перечитує всі списки розпоряджень (і архів)
  // (не вдалося лише оновити вже показане — документ лишається, про збій каже StaleNote)
  const documentQueries = [detailId ? (targetGone ? null : detail) : noStudies ? null : draft, dayOrders];
  const failed = documentQueries.find(failedToLoad) ?? documentQueries.find((query) => query?.isError);
  const pageQuery: QueryLike = {
    isError: Boolean(failed),
    error: failed?.error,
    data: failed?.data,
    isFetching: draft.isFetching || detail.isFetching || dayOrders.isFetching,
    refetch: () => void queryClient.refetchQueries({ queryKey: qk.admin.orders.all }),
  };

  const removeImported = async (imported: OrderDto) => {
    if (!(await deleteImported(imported))) return;
    setDeletedId(imported.id);
    setViewed(null);
  };

  const openArchived = (id: Uuid, search: ArchiveSearch) => {
    setViewed({ id, forDate: date });
    // новий запис історії: «Назад» з документа — знову архів, а не попередня сторінка. Подвійний клік по номеру
    // другого такого самого запису не додає: інакше перше «Назад» лишало б той самий документ
    const next = applyArchiveSearch(params, search);
    next.delete('view');
    next.set('order', id);
    if (shouldPushOrder(next.toString())) setParams(next);
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  // після публікації незакрите теж видно: воно піде у виправлення. Минулі дні, архів і паперові документи — вже історія
  const stillOpen = isDraft || Boolean(order && !order.imported && !archived && compareIsoDates(order.date, today) >= 0);
  const waiting =
    stillOpen && unresolved > 0 ? (
      <Link
        to={changesLink}
        aria-label="До замін"
        aria-describedby="unresolved-orders"
        className="group/missing flex flex-col gap-1.5 rounded-panel border border-separator bg-surface px-3.5 py-2.5 text-start text-ui transition-colors hover-fine:border-accent focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex grow items-center gap-2 font-semibold text-primary">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-change" />
            Ще не вирішено · {unresolved}
          </span>
          <span className="font-semibold text-accent group-hover/missing:underline">До замін</span>
        </span>
        <span id="unresolved-orders" className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-secondary figures sm:ps-6">
          {leftOut.undecided > 0 ? <span>Без викладача — {leftOut.undecided}</span> : null}
          {leftOut.pending > 0 ? <span>Очікують підтвердження — {leftOut.pending}</span> : null}
          {leftOut.declined > 0 ? <span>Після відмови — {leftOut.declined}</span> : null}
        </span>
      </Link>
    ) : null;

  let main;
  if (targetGone) {
    main = (
      <EmptyState
        title="Цього розпорядження вже немає."
        description="Посилання могло застаріти. Чернетка й опубліковані документи дати — за кнопкою нижче."
        action={
          <Button variant="secondary" onClick={() => setViewed(null)}>
            До розпорядження на {formatWeekdayDateAfterNa(date)}
          </Button>
        }
      />
    );
  } else if (weekend && !archived) {
    main = (
      <EmptyState
        title={`${formatWeekdayDate(date)} — вихідний, розпорядження не складають.`}
        action={
          <Button variant="secondary" onClick={() => selectDay(shiftStudyDay(date, 1))}>
            До {formatWeekdayDateAfterDo(shiftStudyDay(date, 1))}
          </Button>
        }
      />
    );
  } else if (noStudies && !detailId) {
    main = semester ? (
      <OutsideSemester
        date={date}
        semester={semester}
        consequence="розпорядження не складають"
        note="Опубліковані розпорядження — в архіві."
        onGoTo={selectDay}
      />
    ) : (
      <NoSemester description="Розпорядження складають на дні семестру: задайте в календарі його дати й зробіть його активним." />
    );
  } else if (!order) {
    const error = detailId ? detail.error : draft.error;
    const offline = detailId ? waitsForNetwork(detail) : waitsForNetwork(draft) || waitsForNetwork(dayOrders);
    // помилку показує одна смуга над сторінкою (PageErrorScope), тут — нічого
    main = error ? null : offline ? <OfflineState /> : <SheetSkeleton />;
  } else if (isDraft && empty && publishedOfDay.length === 0) {
    // порожня чернетка — речення, а не порожній аркуш A4 з водяним знаком
    main = (
      <EmptyState
        title={`На ${formatWeekdayDateAfterNa(order.date)} підтверджених змін ще немає.`}
        description={waiting ?? 'Щойно викладач підтвердить заміну, рядок зʼявиться в чернетці сам.'}
        action={
          waiting ? null : (
            <Link to={changesLink} className={buttonClass({ variant: 'ghost', className: '-ms-4' })}>
              До замін
            </Link>
          )
        }
      />
    );
  } else {
    main = (
      <div className="grid items-start gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1fr)_18rem] 2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {publishedOfDay.length > 0 && !archived ? (
            <div role="group" aria-label="Документи на цю дату" className="flex flex-wrap gap-1.5">
              {publishedOfDay.map((item) => (
                <Chip key={item.id} selected={order.id === item.id} onToggle={() => setViewed({ id: item.id, forDate: date })}>
                  {item.kind === 'AMENDMENT' ? 'Доповнення' : 'Розпорядження'} №{item.number ?? '—'}
                </Chip>
              ))}
              {draftOpen ? (
                <Chip selected={isDraft} onToggle={() => setViewed(null)}>
                  {dayDraftLabel}
                  {dayDraftUnsaved ? <span className="font-normal">· не збережено</span> : null}
                </Chip>
              ) : null}
            </div>
          ) : null}
          {archived ? (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-secondary">
              Документ з архіву на {formatLongDate(order.date)}.
              <Button size="sm" variant="ghost" iconStart={<ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />} onClick={() => setViewed(null)}>
                До {formatWeekdayDateAfterDo(date)}
              </Button>
              {dayDraftUnsaved ? <span>Там є незбережені примітки.</span> : null}
            </p>
          ) : null}
          {waiting}
          {correcting && parent.data ? <CorrectionChanges published={parent.data} correction={order} /> : null}
          {isDraft && empty ? (
            <p className="text-body text-secondary">Нових підтверджених змін після опублікованого документа ще немає.</p>
          ) : wide ? (
            <div className="rounded-panel bg-sunken p-4 sm:p-6">
              <OrderSheet order={order} parentNumber={parent.data?.number ?? null} changes={changesById} fresh={fresh} />
            </div>
          ) : (
            <>
              <OrderRows order={order} />
              <details className="group">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-control text-ui font-semibold text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
                  <span className="group-open:hidden">Показати аркуш, як надрукують</span>
                  <span className="hidden group-open:inline">Сховати аркуш</span>
                </summary>
                {/* аркуш у натуральну ширину, щоб текст лишався читабельним; гортається вбік, як PDF */}
                <div className="mt-2 -mx-4 overflow-x-auto overscroll-x-contain bg-sunken px-4 py-4">
                  <div className="w-[40rem]">
                    <OrderSheet order={order} parentNumber={parent.data?.number ?? null} changes={changesById} fresh={fresh} />
                  </div>
                </div>
              </details>
            </>
          )}
        </div>

        <aside aria-label={isDraft ? 'Примітки' : 'Розсилка й версії'} className="flex min-w-0 flex-col gap-8 lg:sticky lg:top-[calc(var(--sticky-top)+1rem)]">
          {isDraft ? (
            <Section title="Примітки" className="gap-2 rounded-panel border border-separator bg-surface p-4" headingLevel={2}>
              {maybePublished ? (
                <p className="text-ui text-secondary">Примітки відкриються, щойно стане відомо, чи розпорядження вже опубліковане.</p>
              ) : (
                <NotesEditor key={order.id} order={order} />
              )}
            </Section>
          ) : (
            <>
              <Section title={telegram ? 'Розсилка в Telegram' : 'Розсилка'} className="gap-3" headingLevel={2}>
                {order.imported ? (
                  <div className="flex flex-col items-start gap-2">
                    <p className="text-ui text-secondary">Паперове розпорядження, внесене як текст: файлів і розсилки для нього немає.</p>
                    <Button size="sm" variant="secondary" onClick={() => void removeImported(order)} iconStart={<Trash2 aria-hidden="true" className="size-4" />}>
                      Видалити імпортоване
                    </Button>
                  </div>
                ) : telegram ? (
                  <DeliverySummary orderId={order.id} publishedAt={order.correctedAt ?? publishedAt} />
                ) : (
                  <MailDeliveryNote />
                )}
              </Section>
              <OrderVersions order={order} />
            </>
          )}
        </aside>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Розпорядження"
        meta={inArchive ? null : status}
        controls={
          <div id="orders-view" className="contents">
            <SegmentedControl
              aria-label="Подання розпоряджень"
              value={view}
              onValueChange={setView}
              options={[
                { value: 'document', label: 'Документ', icon: <FileText className="size-4" aria-hidden="true" /> },
                { value: 'archive', label: 'Архів', icon: <Archive className="size-4" aria-hidden="true" /> },
              ]}
            />
          </div>
        }
        primaryAction={!inArchive && primary}
        more={inArchive ? [] : more}
      />

      {/* Preserve the search, page, and any draft notes while browsing the archive. */}
      {lost.map((id) => (
        <LostNotes key={id} orderId={id} onOpen={(lostId) => setViewed({ id: lostId, forDate: date })} />
      ))}
      <div hidden={inArchive}>
        <PageErrorScope queries={[pageQuery]} title="Не вдалося скласти розпорядження">
          <StaleNote queries={[pageQuery, changes, dayDashboard]} what="розпорядження" />
          {main}
        </PageErrorScope>
      </div>
      <section ref={archiveRef} id="archive" aria-label="Архів" hidden={!inArchive}>
        <OrdersArchive semester={semester} selectedId={viewedId} onOpen={(row, search) => openArchived(row.id, search)} />
      </section>

      {unsaved.length > 0 ? (
        <UnsavedNotesGuard date={date} elsewhere={dayDraftUnsaved && editedId !== dayDraft?.id ? dayDraftLabel : null} />
      ) : null}

      {order && canPublish ? (
        <PublishDialog
          key={order.id}
          open={publishFor?.id === order.id}
          onOpenChange={(open) => {
            if (!open) setPublishFor(null);
          }}
          order={order}
          parentNumber={parent.data?.number ?? null}
          nextNumber={correcting ? correctedNumber : next.nextNumber}
          leftOut={leftOut}
          finishesDiscipline={finishesDiscipline}
          onPublish={runPublish}
        />
      ) : null}
    </div>
  );
}
