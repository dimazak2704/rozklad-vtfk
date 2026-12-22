import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { absenceTouches, useDailyLiveSync, useIsCancellingAbsence, type ChangeOption } from '@/api/admin-daily';
import { usePublicMeta } from '@/api/meta';
import { useSettings } from '@/api/settings';
import type { AbsenceDto, Uuid } from '@/api/types';
import { AbsenceDialog } from '@/components/admin-daily/changes/AbsenceDialog';
import { AbsenceList } from '@/components/admin-daily/changes/AbsenceList';
import { AbsenceStrip } from '@/components/admin-daily/changes/AbsenceStrip';
import { LessonsPlaceholder, NoAbsencesState, WeekendState } from '@/components/admin-daily/changes/ChangesEmptyStates';
import { OUTDATED_LINK_TEXT } from '@/components/admin-daily/changes/changes-target';
import { ChangesHeader } from '@/components/admin-daily/changes/ChangesHeader';
import { ChangesPanes } from '@/components/admin-daily/changes/ChangesPanes';
import { LessonList } from '@/components/admin-daily/changes/LessonList';
import { prefillFromParams, prefillFromPublished, standaloneChanges } from '@/components/admin-daily/changes/new-change';
import { NewChangeDialog } from '@/components/admin-daily/changes/NewChangeDialog';
import { OptionsPanel } from '@/components/admin-daily/changes/OptionsPanel';
import { StandaloneChanges } from '@/components/admin-daily/changes/StandaloneChanges';
import { TargetNotice } from '@/components/admin-daily/changes/TargetNotice';
import { useAbsenceJournal } from '@/components/admin-daily/changes/useAbsenceJournal';
import { useChangesDialogs } from '@/components/admin-daily/changes/useChangesDialogs';
import { isChangesLevel, useChangesParams, useChangesSelection } from '@/components/admin-daily/changes/useChangesSelection';
import { useChangesShortcuts } from '@/components/admin-daily/changes/useChangesShortcuts';
import { useChangesWorkspace } from '@/components/admin-daily/changes/useChangesWorkspace';
import { useDecisionActions } from '@/components/admin-daily/changes/useDecisionActions';
import { useTeacherAnswerToasts } from '@/components/admin-daily/changes/useTeacherAnswerToasts';
import { WorkspaceSkeleton } from '@/components/admin-daily/changes/WorkspaceSkeleton';
import { waitingOutside } from '@/components/admin-daily/dashboard/waiting';
import { lessonTitle } from '@/components/admin-daily/format';
import { decisionsInRows, lessonButtonId, optionKey, refusedChanges, strandedChanges } from '@/components/admin-daily/model';
import { OfflineState } from '@/components/admin-daily/OfflineState';
import { OutsideSemester } from '@/components/admin-daily/OutsideSemester';
import { outsideSemester } from '@/components/admin-daily/study-days';
import { useContainerWidth } from '@/components/admin-daily/useContainerWidth';
import { NoSemester } from '@/components/calendar/NoSemester';
import { Drawer, DrawerContent, LoadingRegion, PageErrorBanner } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { usePulse } from '@/hooks/usePulse';
import { useWorkingDate } from '@/hooks/useWorkingDate';
import { isWeekend, nearestStudyDay, shiftStudyDay } from '@/lib/date';
import { useWorkingDateStore } from '@/stores/date';

/** Ширина робочої області, з якої поміщаються дві і три колонки. */
const TWO_PANES = 760;
const THREE_PANES = 1080;
const PULSE_MS = 2_400;

/**
 * Головний щоденний екран диспетчера: відсутні → їхні пари → варіанти рішення → підтвердження.
 * Широкий екран — одна панель з трьома колонками; ноутбук — відсутні рядком над двома колонками;
 * телефон і планшет — по рівнях: відсутні → пари → варіанти в шторці, з дорогою назад на кожному.
 */
export default function ChangesPage() {
  const { date, isToday, setDate } = useWorkingDate();
  const { params, period, absenceParam, lessonParam, changeParam, updateParams, isCurrent, leftFrom } = useChangesParams();
  const meta = usePublicMeta();
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(rootRef);
  const panes = width >= THREE_PANES ? 3 : width >= TWO_PANES ? 2 : 1;
  const narrow = !useMediaQuery('(min-width: 640px)', true);

  useDailyLiveSync();
  const workspace = useChangesWorkspace(date, period);
  const actions = useDecisionActions();
  // напис дії залежить від режиму погодження; будь-який інший за CONFIRM — «Призначити»
  const approvalMode = useSettings().data?.approvalMode ?? null;
  // з «Обліку годин» («Додати 2 пари», «Оформити «Вичит.»») — одразу форма зміни для цієї групи й дисципліни,
  // а не перша-ліпша відсутність
  const urlPrefill = prefillFromParams(params);
  const [pulsing, pulse] = usePulse<Uuid>(PULSE_MS);
  const cancelling = useIsCancellingAbsence(absenceParam);
  const leaving = cancelling || leftFrom === params;
  const selection = useChangesSelection({ workspace, panes, absenceParam, lessonParam, changeParam, leaving, updateParams });
  const { selected, selectedAbsence, selectedAbsenceId, target } = selection;
  // телефон: відсутні → пари → шторка — це рівні, і кожен крок углиб — запис історії (системна «Назад» веде на рівень
  // вище); вихід з рівня кнопкою на сторінці — той самий крок назад, якщо рівень відкрив сам диспетчер
  const drill = panes === 1;
  const location = useLocation();
  const navigate = useNavigate();
  const levelPushed = isChangesLevel(location.state);

  // інша дата у верхній панелі, а пара чи зміна в адресі лишилася від попередньої: на новій даті її немає, і це не
  // «запис зник», а просто інший день — ціль скидаємо. Відсутній, якого видно й там, лишається обраним
  const targetKey = `${lessonParam ?? ''}|${absenceParam ?? ''}|${changeParam ?? ''}`;
  const seen = useRef({ date, targetKey, params });
  const { absences: knownAbsences, from, to } = workspace;
  useEffect(() => {
    const before = seen.current;
    seen.current = { date, targetKey, params };
    // день і ціль змінив сам екран (showAbsence): вони й так про одне. Новий день — робочий і для інших розділів
    if (before.params === leftFrom) {
      if (before.date !== date) useWorkingDateStore.getState().setDate(isToday ? null : date);
      return;
    }
    if (before.date === date || before.targetKey !== targetKey || targetKey === '||') return;
    const absence = absenceParam ? knownAbsences.find((a) => a.id === absenceParam) : undefined;
    const continues = absence && absenceTouches(absence, from, to);
    if (continues && !lessonParam && !changeParam) return;
    updateParams({ lesson: null, change: null, ...(continues ? {} : { absence: null }) });
  }, [date, isToday, from, to, targetKey, params, leftFrom, absenceParam, lessonParam, changeParam, knownAbsences, updateParams]);

  // прийшли за посиланням на конкретну пару чи зміну: коли вона знайдеться, фокус і прокрутка — на неї
  // (на телефоні пару відкриває шторка зі своїм фокусом); далі фокусом керують самі дії на сторінці
  const arrival = useRef<string | null>(targetKey === '||' ? null : targetKey);
  const noticeRef = useRef<HTMLDivElement>(null);
  const standaloneTarget = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (arrival.current === null || target.kind === 'pending') return;
    if (arrival.current !== targetKey) {
      arrival.current = null;
      return;
    }
    arrival.current = null;
    if (target.kind === 'lesson' && panes > 1) selection.focusLessonRow(lessonButtonId(target.entry));
    else if (target.kind === 'change') {
      standaloneTarget.current?.focus({ preventScroll: true });
      standaloneTarget.current?.scrollIntoView({ block: 'nearest' });
    } else if (target.kind === 'missing') noticeRef.current?.focus();
  });

  const act = (option: ChangeOption) => {
    if (!selected) return;
    const lessonId = selected.item.lesson.id;
    // закріплюємо пару в адресі: після рішення диспетчер бачить його й строк, а не наступну пару
    updateParams({ lesson: lessonId });
    // поки йде запит, диспетчер міг обрати варіант для іншої пари: забуваємо лише те, що збережено
    void actions.pick(option, selected, selection.reasonFor(option)).then((done) => {
      if (done) selection.forgetChoice(lessonId, optionKey(option));
    });
  };

  /** Інше рішення замість опублікованого: пару закріплюємо в адресі, щоб після збереження на екрані була саме вона. */
  const revise = () => {
    const prefill = selected?.change ? prefillFromPublished(selected.change) : null;
    if (!selected || !prefill) return;
    updateParams({ lesson: selected.item.lesson.id });
    dialogs.openChangeWith(prefill);
  };

  const dialogs = useChangesDialogs({
    onChangeDialogClosed: () => {
      if (urlPrefill) updateParams({ group: null, discipline: null, suggest: null, lessons: null });
    },
  });
  const { openNewAbsence, openNewChange } = dialogs;

  const weekend = period === 'day' && isWeekend(date);

  useChangesShortcuts({ date, move: selection.move, selectNumber: selection.selectNumber, openNewAbsence, openNewChange });
  useTeacherAnswerToasts({ workspace, isOwn: actions.isOwn, pulse });
  /** Показати відсутність: якщо цими днями її немає — на її першому навчальному дні, одним оновленням адреси. */
  const showAbsence = (absence: AbsenceDto) => {
    if (!weekend && absenceTouches(absence, from, to)) {
      updateParams({ absence: absence.id, lesson: null });
      return;
    }
    const day = nearestStudyDay(absence.dateFrom);
    updateParams({ date: day <= absence.dateTo ? day : absence.dateFrom, absence: absence.id, lesson: null });
  };
  /** Чи обрав диспетчер саме цю відсутність (її чи її пару), а не показав її сам екран. */
  const isChosen = (absence: AbsenceDto) => absence.id === (selection.explicit?.absence.id ?? absenceParam);
  const journal = useAbsenceJournal({
    onAbsenceCancelled: (absence) => {
      if (isChosen(absence)) updateParams({ absence: null, lesson: null });
    },
    onAbsenceRestored: (absence) => {
      if (isChosen(absence) && !absenceTouches(absence, from, to)) showAbsence(absence);
    },
  });

  const allChanges = [...workspace.changesById.values()];
  // рішення, яким змінили опубліковане, вже стоїть у рядку своєї пари — вдруге його не показуємо
  const inRows = decisionsInRows(workspace.entries);
  const others = standaloneChanges(allChanges, workspace.absences).filter((change) => !inRows.has(change.id));
  const stranded = strandedChanges(workspace.entries, allChanges);
  const outside = [...stranded, ...refusedChanges(workspace.entries, allChanges, workspace.absences)];
  const waiting = waitingOutside(workspace.entries, allChanges);
  const othersList = (
    <StandaloneChanges
      changes={others}
      allChanges={allChanges}
      showDates={period === 'week'}
      onCancel={(change) => void journal.cancelStandalone(change)}
      onConfirm={actions.confirm}
      onResend={actions.resend}
      busyFor={actions.busyFor}
      onReplace={dialogs.openChangeWith}
      targetId={target.kind === 'change' ? target.change.id : null}
      targetRef={(element) => {
        standaloneTarget.current = element;
      }}
    />
  );

  const nextStudyDay = shiftStudyDay(date, 1);
  // поза семестром пар немає; записи, що там усе ж лишилися (дати семестру змінили), показуємо як звичайно
  const semester = meta.data?.semester ?? null;
  const noStudies =
    Boolean(meta.data) && outsideSemester(workspace.from, workspace.to, semester) && workspace.absences.length === 0 && others.length === 0;
  const reason = selection.reasonForSelected;

  // посилання вело на запис, якого вже немає: пояснення з дорогою до дня, а не чужа пара на його місці
  const targetNotice =
    target.kind === 'missing' && !weekend ? (
      <TargetNotice
        ref={noticeRef}
        target={target}
        date={date}
        period={period}
        onShowDay={() => {
          updateParams({ lesson: null, absence: null, change: null });
          // фокус — на першу пару, яку тепер обрано (чи на список відсутніх на телефоні), а не в нікуди
          requestAnimationFrame(() => {
            const root = rootRef.current;
            (
              root?.querySelector<HTMLElement>('button[aria-current="true"]') ??
              root?.querySelector<HTMLElement>('[aria-label="Відсутні викладачі"] button')
            )?.focus();
          });
        }}
      />
    ) : null;

  const optionsPanel = (showTitle: boolean) =>
    selected ? (
      <>
        {target.kind === 'lesson' && target.outdated ? (
          <p role="status" className="mb-4 text-ui text-pretty text-change">
            {OUTDATED_LINK_TEXT}
          </p>
        ) : null}
        <OptionsPanel
          entry={selected}
          showTitle={showTitle}
          approvalMode={approvalMode}
          reasonCode={reason.code}
          reasonText={reason.text}
          onReasonCodeChange={(code) => selection.changeReason({ code })}
          onReasonTextChange={(text) => selection.changeReason({ text })}
          selectedKey={selection.explicitOptionKey}
          lostOption={selection.lostOption}
          onSelect={selection.selectOption}
          expanded={selection.expanded}
          onExpandedChange={selection.setExpanded}
          saving={actions.savingFor(selected.item.lesson.id)}
          planSaving={actions.savingPlan(selected.absence.id)}
          onAct={act}
          onAssignManual={async (choice) => {
            const lessonId = selected.item.lesson.id;
            updateParams({ lesson: lessonId });
            const done = await actions.assignManual(choice, selected);
            if (done) selection.forgetChoice(lessonId);
            return done;
          }}
          planCount={selection.planCount}
          onApplyPlan={async (choices) => {
            const done = await actions.applyPlan(choices, selected.absence, selected.item.date);
            if (done) for (const { lesson } of choices) selection.forgetChoice(lesson.id);
            return done;
          }}
          decisionBusy={actions.busyFor(selected.change?.id)}
          onResend={() => selected.change && actions.resend(selected.change)}
          onConfirm={() => selected.change && actions.confirm(selected.change)}
          onCancelDecision={() => selected.change && actions.cancelDecision(selected.change, selected)}
          onRevise={revise}
          registerOption={selection.registerOption}
        />
      </>
    ) : panes > 1 ? (
      // колонка рішення не порожня: пояснення про зниклу ціль або підказка, що тут з'явиться (а без пар обирати нема з чого)
      (targetNotice ??
      (selection.group ? <p className="px-1 py-2 text-ui text-secondary">Оберіть пару, щоб побачити варіанти рішення.</p> : null))
    ) : null;

  // перше завантаження дати чи періоду: панель чекає на всі запити (відсутні, їхні пари, рішення) і доти
  // показує силует тієї ж форми — без «напівзаповненої» панелі, що потім стрибає. Живі оновлення вже не ховають її.
  const viewKey = `${date}|${period}`;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  if (!workspace.loading && settledKey !== viewKey) setSettledKey(viewKey);
  const settling = workspace.unanswered || (workspace.loading && settledKey !== viewKey);

  // пари чи зміни не прийшли — «Усі пари вирішено» було б здогадом; поки їдуть (і в щойно доданого відсутнього) — силует
  const nothingToCount = weekend || (!settling && workspace.absences.length === 0 && outside.length === 0 && waiting.length === 0);
  const progress =
    nothingToCount || (!workspace.complete && !workspace.loading) ? 'hidden' : settling || !workspace.complete ? 'settling' : 'ready';

  const showDates = period === 'week' || workspace.absences.some((a) => a.dateFrom !== a.dateTo);
  const selectedLessons = selectedAbsenceId ? workspace.lessonsStatus.get(selectedAbsenceId) : undefined;
  // пар немає чи вони не прийшли — картка відсутності однаково тут: з неї змінюють дати й скасовують саму відсутність
  const shownGroup = selection.group ?? (selectedAbsence && selectedLessons !== 'pending' ? { absence: selectedAbsence, days: [] } : null);
  const lessons = (before?: ReactNode) =>
    shownGroup ? (
      <LessonList
        group={shownGroup}
        failed={selectedLessons === 'failed'}
        showDates={showDates}
        selectedKey={selection.selectedKey}
        pulsing={pulsing}
        onSelect={(entry) => selection.selectEntry(entry, false, drill)}
        onEditAbsence={(absence) => dialogs.openAbsence(absence)}
        onCancelAbsence={(absence) => {
          // пару відкрито посиланням без відсутнього: закріплюємо і його, щоб після скасування адреса про них забула
          if (selection.explicit && !absenceParam) selection.selectEntry(selection.explicit);
          void journal.cancelAbsenceFlow(absence, workspace.publishedAbsences.has(absence.id));
        }}
        before={before}
        registerLesson={selection.registerLesson}
      />
    ) : selectedAbsence || workspace.loading ? (
      <LessonsPlaceholder before={before} />
    ) : null;

  const absenceList = (drill: boolean) => (
    <AbsenceList
      absences={workspace.absences}
      entries={workspace.entries}
      stranded={stranded}
      lessonsStatus={workspace.lessonsStatus}
      selectedId={selectedAbsenceId}
      onSelect={(id) => selection.selectAbsence(id, drill)}
      onAdd={openNewAbsence}
      onAddChange={narrow ? openNewChange : undefined}
      loading={workspace.loading}
      drill={drill}
      showDates={period === 'week'}
    />
  );

  // робоча панель з колонками на екрані (а не порожній стан, помилка чи силует)
  const panesShown = !(workspace.error && workspace.absences.length === 0) && !weekend && !workspace.offline && !settling && workspace.absences.length > 0;
  let body;
  if (workspace.error && workspace.absences.length === 0) {
    body = <PageErrorBanner error={workspace.error} title="Не вдалося завантажити відсутності" onRetry={workspace.retry} retrying={workspace.loading} />;
  } else if (weekend) {
    body = <WeekendState date={date} nextStudyDay={nextStudyDay} onNextDay={() => setDate(nextStudyDay)} onShowWeek={() => updateParams({ period: 'week' })} />;
  } else if (workspace.offline) {
    body = <OfflineState />;
  } else if (settling) {
    body = (
      <LoadingRegion label="Завантажуємо відсутніх і їхні пари…">
        <WorkspaceSkeleton panes={panes} />
      </LoadingRegion>
    );
  } else if (noStudies) {
    body = semester ? (
      <OutsideSemester date={date} semester={semester} consequence="замін немає" onGoTo={setDate} />
    ) : (
      <NoSemester description="Заміни вносять на дні семестру: задайте в календарі його дати й зробіть його активним." />
    );
  } else if (workspace.absences.length === 0) {
    body = (
      <NoAbsencesState date={date} period={period} onNewAbsence={openNewAbsence} onNewChange={openNewChange} others={others.length > 0 ? othersList : null} />
    );
  } else {
    body = (
      <ChangesPanes
        panes={panes}
        absenceList={absenceList}
        lessons={lessons}
        optionsPanel={optionsPanel}
        absenceStrip={
          <AbsenceStrip
            absences={workspace.absences}
            entries={workspace.entries}
            stranded={stranded}
            lessonsStatus={workspace.lessonsStatus}
            selectedId={selectedAbsenceId}
            onSelect={(id) => selection.selectAbsence(id)}
            onAdd={openNewAbsence}
          />
        }
        othersList={othersList}
        hasOthers={others.length > 0}
        absenceOpen={Boolean(selectedAbsence)}
        onBackToAbsences={() => (levelPushed ? void navigate(-1) : selection.selectAbsence(null))}
      />
    );
  }

  // відсутні вже є, а пари чи рішення не прийшли — одна смуга з повтором над робочою панеллю
  const partialError =
    workspace.error && workspace.absences.length > 0 && !weekend ? (
      <PageErrorBanner error={workspace.error} title="Не вдалося завантажити пари відсутніх" onRetry={workspace.retry} retrying={workspace.loading} />
    ) : null;

  const explicit = selection.explicit;
  // рядок пари, з якої відкрита шторка: після закриття (чи коли вікно розширили і шторка стала колонкою)
  // фокус повертається на нього, навіть якщо шторку відкрили посиланням з «Сьогодні», а не з цього рядка
  const drawerLessonKey = useRef<string | null>(null);
  const explicitKey = explicit ? lessonButtonId(explicit) : null;
  useEffect(() => {
    if (explicitKey) drawerLessonKey.current = explicitKey;
  }, [explicitKey]);
  const closeDrawer = () => {
    // шторку відкрив сам диспетчер кроком углиб — закриття і є «Назад» до списку пар
    if (levelPushed) {
      void navigate(-1);
      return;
    }
    // відсутній лишається вибраним: пару могли відкрити посиланням лише з ?lesson, і без нього екран
    // повернувся б до списку відсутніх
    updateParams(explicit ? { lesson: null, absence: explicit.absence.id } : { lesson: null });
  };
  const returnFocusToLesson = (event: Event) => {
    const key = drawerLessonKey.current;
    if (key && selection.focusLessonRow(key)) event.preventDefault();
  };

  return (
    // запас знизу, поки видно сповіщення: кнопку дії можна підняти над ним (`useClearOfToast`)
    <div ref={rootRef} className="flex flex-col gap-6 pb-(--toast-reserve)">
      <ChangesHeader
        date={date}
        period={period}
        onPeriodChange={(value) => {
          // відсутній іншого дня тижня: на екрані дня його немає, тож і в адресі не лишаємо
          const leaves = value === 'day' && selectedAbsence && !absenceTouches(selectedAbsence, date, date);
          updateParams({ period: value === 'day' ? null : value, lesson: null, ...(leaves ? { absence: null } : {}) });
        }}
        progress={progress}
        entries={workspace.entries}
        outside={outside}
        waiting={waiting}
        newAbsenceInMenu={panes === 1 && Boolean(selectedAbsence) && !weekend}
        narrow={narrow}
        onNewAbsence={openNewAbsence}
        onNewChange={openNewChange}
      />

      {/* у колонках пояснення стоїть на місці рішення; на телефоні й без колонок — над списком */}
      {panesShown && panes > 1 ? null : targetNotice}
      {partialError}
      {body}

      {panes === 1 ? (
        <Drawer direction="right" open={Boolean(explicit)} onOpenChange={(open) => !open && closeDrawer()}>
          <DrawerContent
            side="right"
            title={explicit ? lessonTitle(explicit.item.lesson) : 'Варіанти'}
            onCloseAutoFocus={returnFocusToLesson}
          >
            <div className="pb-(--toast-reserve)">{optionsPanel(false)}</div>
          </DrawerContent>
        </Drawer>
      ) : null}

      <NewChangeDialog
        key={urlPrefill ? `url:${params.get('group')}:${params.get('discipline')}:${params.get('suggest')}` : `seq:${dialogs.changeDialog.seq}`}
        open={dialogs.changeDialog.open || urlPrefill !== null}
        onOpenChange={dialogs.setChangeDialogOpen}
        date={date}
        semester={semester}
        prefill={urlPrefill ?? dialogs.changeDialog.prefill}
        approvalMode={approvalMode}
      />

      <AbsenceDialog
        key={dialogs.absenceDialog.seq}
        open={dialogs.absenceDialog.open}
        onOpenChange={dialogs.setAbsenceDialogOpen}
        date={date}
        absence={dialogs.absenceDialog.absence}
        semester={semester}
        onSaved={(absence, created, before) => {
          // поки зберігалося, диспетчер міг перейти деінде («Назад») — тоді його не повертаємо
          if (isCurrent()) showAbsence(absence);
          journal.journalAbsence(created ? null : before, absence);
        }}
      />
    </div>
  );
}
