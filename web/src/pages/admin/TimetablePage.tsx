import { CopyPlus, Cpu, FileDiff, FilePlus, Info, Send, Trash2, TriangleAlert, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { usePublicMeta } from '@/api/meta';
import { useDeleteVersion, useTimetableVersions, useVersionConflicts } from '@/api/timetable';
import type { TemplateLessonDto, TimetableVersionDto, Uuid } from '@/api/types';
import { Button, buttonClass, ConfirmDialog, EmptyState, LoadingRegion, notify, OfflineState, PageErrorBanner, PageHeader, Skeleton, Tooltip, type MoreMenuItem } from '@/components/ui';
import { waitsForNetwork } from '@/components/admin-daily/network';
import { NoSemester } from '@/components/calendar/NoSemester';
import { BoardSkeleton } from '@/components/timetable/board/BoardSkeleton';
import { CreateVersionDialog } from '@/components/timetable/dialogs/CreateVersionDialog';
import { PublishDialog } from '@/components/timetable/dialogs/PublishDialog';
import { DiffView } from '@/components/timetable/DiffView';
import { INITIAL_DIFF_STATE, type DiffViewState } from '@/components/timetable/model/diff';
import { EMPTY_FILTERS } from '@/components/timetable/model/grid';
import { pickVersion, publishedVersion, readOnlyReason, versionSentence, versionState } from '@/components/timetable/model/versions';
import { TimetableEditor } from '@/components/timetable/TimetableEditor';
import { useEditorUrlState } from '@/components/timetable/useEditorUrlState';
import { ModeSwitch, VersionSelect } from '@/components/timetable/VersionBar';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { todayInKyiv } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { trackFinal } from '@/lib/undo/actions';
import { useRegisterCommands } from '@/stores/commands';

const CONFLICT_FORMS = ['жорсткий конфлікт', 'жорсткі конфлікти', 'жорстких конфліктів'] as const;

/**
 * Редактор базового розкладу: версії семестру (чернетки, опублікована, архів), сітка з перетягуванням,
 * конфлікти й метрики, порівняння версій і публікація з датою введення.
 */
export default function TimetablePage() {
  const meta = usePublicMeta();
  const semester = meta.data?.semester;
  const versions = useTimetableVersions(semester?.id);
  const [url, setUrl] = useEditorUrlState();
  const [createRequest, setCreateRequest] = useState<{ copyFromId: Uuid | null } | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [deleting, setDeleting] = useState<TimetableVersionDto | null>(null);
  const deleteVersion = useDeleteVersion();
  const [focusLessonId, setFocusLessonId] = useState<Uuid | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  // порівняння живе тут, а не в DiffView: після «Показати в сітці» й «Назад» вид змін, пошук і рядок,
  // з якого пішли, лишаються, і пару не треба шукати вдруге
  const [diffState, setDiffState] = useState<DiffViewState>(INITIAL_DIFF_STATE);
  const [diffReturn, setDiffReturn] = useState<{ lessonId: Uuid; nonce: number } | null>(null);

  const today = meta.data?.today ?? todayInKyiv();
  const list = versions.data ?? [];
  const selected = pickVersion(list, url.versionId);
  // посилання веде на версію, якої в семестрі немає: редактор відкриє іншу, тож про це треба сказати
  const linkOutdated = url.versionId !== null && selected !== null && selected.id !== url.versionId && !versions.isFetching;
  const published = publishedVersion(list);
  // той самий запит, що й у редакторі (кеш спільний): від жорстких конфліктів залежить головна дія
  const conflicts = useVersionConflicts(selected?.id);
  const hardCount = conflicts.data?.hard.length ?? selected?.hardConflicts ?? 0;
  const blocked = selected?.status === 'DRAFT' && hardCount > 0;
  // на телефоні редактор — для перегляду: дії версії переходять у єдине «⋯» біля пошуку
  const phone = useMediaQuery('(max-width: 767.98px)');

  useRegisterCommands(
    selected
      ? [
          {
            id: 'new-version',
            label: 'Нова версія розкладу (копія поточної)',
            group: 'Базовий розклад',
            perform: () => setCreateRequest({ copyFromId: selected.id }),
          },
          ...(selected.status === 'DRAFT'
            ? [{ id: 'publish-version', label: `Опублікувати «${selected.name}»`, group: 'Базовий розклад', perform: () => setPublishOpen(true) }]
            : []),
          {
            id: 'compare-versions',
            label: 'Порівняти з опублікованою версією',
            group: 'Базовий розклад',
            perform: () => setUrl({ mode: 'diff' }),
          },
        ]
      : [],
  );

  const showInGrid = (lesson: TemplateLessonDto) => {
    setFocusLessonId(lesson.id);
    setEditorKey((key) => key + 1);
    setDiffReturn((previous) => ({ lessonId: lesson.id, nonce: (previous?.nonce ?? 0) + 1 }));
    // новий запис історії: «Назад» у браузері веде до порівняння, а не геть зі сторінки
    setUrl({ mode: 'grid', view: 'group', filters: { ...EMPTY_FILTERS, query: lesson.group.code } }, { push: true });
  };

  const showConflicts = () => setUrl({ mode: 'grid', filters: { ...EMPTY_FILTERS, conflictsOnly: true } });

  // головна дія одна: для чернетки — опублікувати, для опублікованої чи архівної — почати чернетку з неї.
  // Поки є жорсткі конфлікти, «Опублікувати» вимкнена з причиною в підказці: шлях до конфліктів уже дає
  // речення «75 конфліктів не дають опублікувати — показати» і панель «Конфлікти», третій не потрібен.
  const primaryAction = selected ? (
    selected.status === 'DRAFT' ? (
      blocked ? (
        <Tooltip content={`Спершу виправте ${countLabel(hardCount, CONFLICT_FORMS)}`}>
          <Button
            variant="primary"
            aria-disabled="true"
            onClick={(event) => event.preventDefault()}
            iconStart={<Send aria-hidden="true" className="size-4" />}
            className="border border-separator bg-sunken text-disabled hover:bg-sunken active:bg-sunken"
            static
          >
            Опублікувати
          </Button>
        </Tooltip>
      ) : (
        <Button variant="primary" onClick={() => setPublishOpen(true)} iconStart={<Send aria-hidden="true" className="size-4" />}>
          Опублікувати
        </Button>
      )
    ) : (
      <Button variant="primary" onClick={() => setCreateRequest({ copyFromId: selected.id })} iconStart={<CopyPlus aria-hidden="true" className="size-4" />}>
        Створити чернетку
      </Button>
    )
  ) : undefined;

  const more: MoreMenuItem[] = selected
    ? [
        ...(url.mode === 'grid'
          ? [{ label: 'Порівняти з іншою версією', icon: <FileDiff aria-hidden="true" className="size-4" />, onSelect: () => setUrl({ mode: 'diff' }) }]
          : []),
        ...(selected.status === 'DRAFT'
          ? [
              {
                label: 'Нова версія (копія цієї)',
                icon: <CopyPlus aria-hidden="true" className="size-4" />,
                onSelect: () => setCreateRequest({ copyFromId: selected.id }),
                separatorBefore: true,
              },
            ]
          : []),
        {
          label: 'Порожня версія',
          icon: <FilePlus aria-hidden="true" className="size-4" />,
          onSelect: () => setCreateRequest({ copyFromId: null }),
          separatorBefore: selected.status !== 'DRAFT',
        },
        { label: 'Імпорт з Excel', icon: <Upload aria-hidden="true" className="size-4" />, to: '/admin/import', separatorBefore: true },
        { label: 'Генератор', icon: <Cpu aria-hidden="true" className="size-4" />, to: '/admin/generation' },
        ...(selected.status === 'DRAFT'
          ? [
              {
                label: 'Видалити чернетку',
                icon: <Trash2 aria-hidden="true" className="size-4" />,
                onSelect: () => setDeleting(selected),
                tone: 'danger' as const,
                separatorBefore: true,
              },
            ]
          : []),
      ]
    : [];

  // телефон у сітці: головна дія й «⋯» — у меню біля пошуку, а тут лише назва й версія
  const phoneGrid = phone && url.mode === 'grid' && Boolean(selected);
  const phoneMenu: MoreMenuItem[] = phoneGrid && selected
    ? [
        ...(selected.status === 'DRAFT'
          ? blocked
            ? [{ label: 'Показати конфлікти', icon: <TriangleAlert aria-hidden="true" className="size-4" />, onSelect: showConflicts }]
            : [{ label: 'Опублікувати', icon: <Send aria-hidden="true" className="size-4" />, onSelect: () => setPublishOpen(true) }]
          : [{ label: 'Створити чернетку', icon: <CopyPlus aria-hidden="true" className="size-4" />, onSelect: () => setCreateRequest({ copyFromId: selected.id }) }]),
        ...more,
      ]
    : [];

  const offline = waitsForNetwork(meta) || waitsForNetwork(versions);
  const header = (
    <PageHeader
      title="Базовий розклад"
      meta={
        selected ? (
          // на телефоні — лише стан: чернетка це чи чинний розклад, видно й без розкриття списку
          phone ? versionState(selected, list, today, { short: true }) : versionSentence(selected, list, today)
        ) : phone || offline ? undefined : versions.isPending && !(meta.data && !semester) ? (
          // місце під «Опублікована, діє з …», поки версії їдуть: заголовок не підстрибує
          <span aria-hidden="true" className="flex h-[1.375rem] items-center">
            <Skeleton className="h-3 w-48" />
          </span>
        ) : undefined
      }
      controls={
        selected ? (
          <>
            <VersionSelect versions={list} selected={selected} today={today} onSelect={(versionId) => setUrl({ versionId, mode: url.mode })} />
            {/* «Порівняння» живе в «⋯»; перемикач видно лише в самому порівнянні — щоб було як повернутись до сітки */}
            {url.mode === 'diff' ? <ModeSwitch mode={url.mode} onModeChange={(mode) => setUrl({ mode })} /> : null}
          </>
        ) : undefined
      }
      primaryAction={phoneGrid ? undefined : primaryAction}
      more={phoneGrid ? undefined : more}
    />
  );

  if (meta.error || versions.error) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <PageErrorBanner
          error={meta.error ?? versions.error}
          title="Версії розкладу не завантажено"
          retrying={meta.isFetching || versions.isFetching}
          onRetry={() => void (meta.error ? meta.refetch() : versions.refetch())}
        />
      </div>
    );
  }

  if (meta.data && !semester) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <NoSemester description="Розклад складають у межах семестру: задайте в календарі його дати й парність першого тижня і зробіть його активним." />
      </div>
    );
  }

  if (offline) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <OfflineState description="Версії розкладу ще не завантажені. Вони зʼявляться самі, щойно відновиться звʼязок." />
      </div>
    );
  }

  if (!semester || versions.isPending) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        {/* та сама будова, що в редакторі: речення якості, панель інструментів, сітки і праворуч бічна колонка, —
            тож коли версії приїдуть, силует не стрибає з однієї суцільної плити в сітку */}
        <LoadingRegion label="Завантажуємо версії розкладу…" className="flex flex-col gap-4">
          <Skeleton className="h-5 w-2/3 max-w-xl" />
          <div className="grid items-start gap-4 min-[1440px]:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-4">
              <Skeleton className="h-11 w-full max-w-2xl rounded-control" />
              <BoardSkeleton />
            </div>
            <Skeleton className="hidden h-80 rounded-panel min-[1440px]:block" />
          </div>
        </LoadingRegion>
      </div>
    );
  }

  if (!selected) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState
          title={`Для «${semester.name}» ще немає розкладу.`}
          description="Найшвидше — імпортувати розклад коледжу з Excel. Можна й створити порожню версію або згенерувати з навантаження."
          action={
            <Link to="/admin/import" className={buttonClass({ variant: 'primary' })}>
              <Upload aria-hidden="true" className="size-4" />
              Імпорт з Excel
            </Link>
          }
          secondaryAction={
            <span className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass()} onClick={() => setCreateRequest({ copyFromId: null })}>
                Порожня версія
              </button>
              <Link to="/admin/generation" className={buttonClass({ variant: 'ghost' })}>
                <Cpu aria-hidden="true" className="size-4" />
                Генератор
              </Link>
            </span>
          }
        />
        <CreateVersionDialog
          request={createRequest}
          onOpenChange={(open) => !open && setCreateRequest(null)}
          semesterId={semester.id}
          versions={list}
          today={today}
          onCreated={(version) => setUrl({ versionId: version.id, mode: 'grid' })}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {header}

      {linkOutdated ? (
        <p role="status" className="flex max-w-prose items-start gap-2 text-ui text-secondary">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
          <span>
            Версії з цього посилання немає в цьому семестрі: її видалили або вона з іншого семестру. Показано «{selected.name}».
          </span>
        </p>
      ) : null}

      {url.mode === 'diff' ? (
        <DiffView
          versions={list}
          target={selected}
          today={today}
          baseId={url.baseId}
          onBaseChange={(baseId) => setUrl({ baseId })}
          onShowInGrid={showInGrid}
          state={diffState}
          onStateChange={setDiffState}
          returnTo={diffReturn}
        />
      ) : (
        <TimetableEditor
          key={`${selected.id}-${editorKey}`}
          version={selected}
          readOnlyReason={readOnlyReason(selected, list, today)}
          baseline={published && published.id !== selected.id ? published.metrics : null}
          view={url.view}
          // код групи не шукають серед викладачів: пошук очищуємо, курс, відділення й «лише з конфліктами» лишаються
          onViewChange={(view, filters) => setUrl({ view, filters: filters ?? { ...url.filters, query: '' } })}
          filters={url.filters}
          onFiltersChange={(filters) => setUrl({ filters })}
          initialFocusLessonId={focusLessonId}
          phoneMenu={phoneMenu}
        />
      )}

      <CreateVersionDialog
        request={createRequest}
        onOpenChange={(open) => !open && setCreateRequest(null)}
        semesterId={semester.id}
        versions={list}
        today={today}
        onCreated={(version) => setUrl({ versionId: version.id, mode: 'grid' })}
      />
      <PublishDialog
        version={publishOpen ? selected : null}
        versions={list}
        onOpenChange={setPublishOpen}
        // без версії в адресі сторінка перейшла б на іншу чернетку, а не показала опубліковане
        onPublished={(version) => setUrl({ versionId: version.id })}
        semester={semester}
        today={today}
        hardConflicts={conflicts.data?.hard}
        onShowConflicts={showConflicts}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Видалити чернетку?"
        description="Видалену чернетку не можна відновити. Опублікований розклад не зміниться."
        objectName={deleting?.name}
        confirmLabel="Видалити чернетку"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          await deleteVersion.mutateAsync(deleting.id);
          setUrl({ versionId: published?.id ?? null, mode: 'grid' });
          trackFinal(`Видалено чернетку «${deleting.name}»`, 'Видалену чернетку не відновити: створіть нову');
          notify.success(`Чернетку «${deleting.name}» видалено`);
        }}
      />
    </div>
  );
}
