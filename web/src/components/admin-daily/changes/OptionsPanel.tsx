import { CalendarRange, ChevronDown, UserRoundSearch } from 'lucide-react';
import { forwardRef, useId, useRef, useState } from 'react';
import { useLessonOptions, type ChangeOption } from '@/api/admin-daily';
import type { ReasonCode, Uuid } from '@/api/types';
import { Button, ErrorState, LoadingRegion, Skeleton, Tooltip } from '@/components/ui';
import type { RegisterRef } from '@/hooks/useElementRegistry';
import { useFocusRescue } from '@/hooks/useFocusRescue';
import { useNow } from '@/hooks/useNow';
import { plural } from '@/lib/labels';
import {
  actionLabel,
  assignsTeacher,
  bandHeading,
  effectiveOptionKey,
  EMPTY_POOL_TEXT,
  isOpen,
  lessonApprovalMode,
  lessonIsOver,
  optionButtonId,
  optionKey,
  optionsHeading,
  optionTitle,
  otherDecliners,
  poolIsEmpty,
  VISIBLE_OPTIONS,
  type LessonEntry,
  type PlanChoice,
} from '../model';
import { CallNote } from './CallNote';
import { DayPlanDialog } from './DayPlanDialog';
import { DayScheduleToggle } from './DaySchedule';
import { DecisionCard } from './DecisionCard';
import { OptionRow } from './OptionRow';
import { OtherTeacherDialog } from './OtherTeacherDialog';
import { ReasonPicker } from './ReasonPicker';
import { lessonTitle, momentText } from '../format';
import { useTeacherLabel } from '../useTeacherLabel';
import { MANUAL_KEY, type ManualChoice, type SavingDecision } from './useDecisionActions';
import { useOptionsFade } from './useOptionsFade';
import { useCallAhead } from './useTeacherReply';

const OPTION_FORMS = ['варіант', 'варіанти', 'варіантів'] as const;

/** Шапка колонки: яку пару вирішуємо, одним реченням — замість чого, коли й де. */
const LessonHeading = forwardRef<HTMLElement, { entry: LessonEntry; open: boolean; showTitle: boolean }>(function LessonHeading(
  { entry, open, showTitle },
  ref,
) {
  const { lesson } = entry.item;
  const name = useTeacherLabel();
  const what = lessonTitle(lesson);
  const decided = entry.change && entry.state !== 'uncovered';
  const where = [
    decided ? null : lesson.discipline.shortName,
    decided ? null : name(entry.absence.teacher),
    lesson.startsAt,
    lesson.room ? `ауд. ${lesson.room.name}` : null,
    lesson.online ? 'дистанційно' : null,
  ].filter(Boolean).join(' · ');
  return (
    // tabIndex -1: сюди повертається фокус, коли натиснута кнопка рішення зникла (useFocusRescue)
    <header ref={ref} tabIndex={-1} className="flex flex-col gap-1 border-b border-separator pb-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
      {showTitle ? <h3 className="text-heading font-bold text-pretty text-primary">{open ? `Варіанти для ${what}` : what}</h3> : null}
      {where ? <p className="text-ui text-secondary figures">{where}</p> : null}
    </header>
  );
});

interface OptionsPanelProps {
  entry: LessonEntry;
  /** Режим погодження з налаштувань: CONFIRM — «Надіслати прохання» (чи «Запропонувати»), інакше «Призначити». */
  approvalMode: string | null | undefined;
  /** Причина, що піде в розпорядження (уже з урахуванням виду обраного варіанта). */
  reasonCode: ReasonCode;
  reasonText: string;
  onReasonCodeChange: (code: ReasonCode) => void;
  onReasonTextChange: (text: string) => void;
  /** Явний вибір диспетчера; без нього обрано рекомендований (якщо є). */
  selectedKey: string | null;
  /** Явний вибір, якого в оновленому списку вже немає. */
  lostOption?: ChangeOption | null;
  onSelect: (option: ChangeOption) => void;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Рішення цієї пари, яке зараз зберігається або чекає черги (збереження інших пар її не стосуються). */
  saving: SavingDecision | null;
  /** Зберігається план дня цього відсутнього. */
  planSaving: boolean;
  onAct: (option: ChangeOption) => void;
  onAssignManual: (choice: ManualChoice) => Promise<boolean>;
  /** Скільки пар цього відсутнього того ж дня ще без рішення (план дня — від двох). */
  planCount: number;
  onApplyPlan: (choices: PlanChoice[]) => Promise<boolean>;
  decisionBusy: 'resend' | 'confirm' | 'cancel' | null;
  onResend: () => void;
  onConfirm: () => void;
  onCancelDecision: () => void;
  /** Інше рішення замість того, що вже в опублікованому розпорядженні. */
  onRevise: () => void;
  /** Заголовок «Варіанти для 4КІ1, 3 пара»; у шторці його несе заголовок шторки. */
  showTitle?: boolean;
  /** Реєстр кнопок вибору (ключ — `optionButtonId`), щоб 1–9 переводили на них фокус. */
  registerOption?: RegisterRef;
}

/**
 * Колонка «Варіанти»: яку пару вирішуємо, ухвалене рішення (якщо є) і варіанти в порядку сервера.
 * Рекомендований перший — розгорнутий блок з єдиною головною дією; решта — назва й одне речення,
 * згруповані реченнями «Теж підходить», «З нюансами», «Крайній випадок». Видно три, решта — за «Ще…».
 */
export function OptionsPanel(props: OptionsPanelProps) {
  const { entry, onSelect, saving, lostOption = null, expanded } = props;
  const open = isOpen(entry.state);
  const lessonId = entry.item.lesson.id;
  const options = useLessonOptions(open ? lessonId : null);
  // діалоги належать своїй парі: «Назад» чи живе оновлення на іншу пару не лишає відкритим вибір для попередньої
  const [teacherFor, setTeacherFor] = useState<Uuid | null>(null);
  const [planFor, setPlanFor] = useState<Uuid | null>(null);
  const teacherDialog = teacherFor === lessonId;
  const planDialog = planFor === lessonId;
  // закриття після запиту закриває лише діалог своєї пари, а не той, що вже відкрили для іншої
  const setTeacherDialog = (next: boolean) => setTeacherFor((current) => (next ? lessonId : current === lessonId ? null : current));
  const setPlanDialog = (next: boolean) => setPlanFor((current) => (next ? lessonId : current === lessonId ? null : current));
  // «Розклад дня» лишається розгорнутим, поки диспетчер перебирає варіанти цієї пари
  const [dayFor, setDayFor] = useState<Uuid | null>(null);
  const dayOpen = dayFor === lessonId;
  const listId = useId();
  const { now } = useNow();
  // минулу пару core підтверджує одразу, без прохання: тоді й кнопки кажуть «Призначити»
  const approvalMode = lessonApprovalMode(props.approvalMode, lessonIsOver(entry.item.date, entry.item.lesson.endsAt, now));

  const list = options.data?.options ?? [];
  const past = options.data?.past ?? false;
  const name = useTeacherLabel();
  const { earlier: declined, lastShownInList } = otherDecliners(options.data?.declined ?? [], entry);
  const shown = expanded ? list : list.slice(0, VISIBLE_OPTIONS);
  const hidden = list.length - shown.length;
  const heading = optionsHeading(list, past);
  const selectedKey = effectiveOptionKey(list, props.selectedKey);
  const recommended = Boolean(list[0]?.recommended);
  // кнопка дії є лише в обраному рядку: чи дійде прохання, питаємо тільки про його викладача
  const assignee = list.find((option) => optionKey(option) === selectedKey)?.teacher;
  const unreached = useCallAhead(assignee?.id, approvalMode === 'CONFIRM') !== null;
  const waitNote = (key: string): string | null => {
    if (!saving) return null;
    if (saving.key !== key) return 'Для цієї пари вже зберігається інше рішення.';
    return saving.after ? `Збережемо одразу після попереднього рішення: ${saving.after}.` : null;
  };
  // нова пара: шапка змінюється одразу, а блок під нею проявляється, коли його вміст готовий
  const fadeRef = useOptionsFade<HTMLDivElement>(lessonId, !(open && options.isPending));
  // «Надіслати прохання» зникає разом з варіантами, щойно рішення ухвалено: фокус — на шапку цієї ж пари, а не на body
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLElement>(null);
  useFocusRescue(rootRef, headingRef);

  return (
    <div ref={rootRef} className="@container flex flex-col gap-5">
      <LessonHeading ref={headingRef} entry={entry} open={open} showTitle={props.showTitle ?? true} />

      <div ref={fadeRef} className="flex flex-col gap-5 empty:hidden">
        {entry.change && entry.state !== 'uncovered' ? (
          // меню й історія належать своїй парі; нове рішення тієї ж пари картку не перемонтовує
          <DecisionCard
            key={`decision-${lessonId}`}
            change={entry.change}
            state={entry.state}
            lessonEndsAt={entry.item.lesson.endsAt}
            absentSubstitute={entry.item.asSubstitute ? entry.absence.teacher : null}
            replaced={entry.replaced}
            later={entry.later}
            returned={entry.returned}
            busy={props.decisionBusy}
            onResend={props.onResend}
            onConfirm={props.onConfirm}
            onCancel={props.onCancelDecision}
            onRevise={props.onRevise}
          />
        ) : null}

        {open ? (
          // розгорнуте, обране й введене (причина, «Інший викладач…», план дня) — теж лише своєї пари
          <section key={`options-${lessonId}`} aria-label="Варіанти рішення" className="flex flex-col gap-3">
            {options.isPending ? (
              <LoadingRegion label="Підбираємо варіанти…">
                <div className="flex flex-col gap-2">
                  <Skeleton className="h-28 w-full rounded-popover" />
                  <Skeleton className="h-14 w-full rounded-popover" />
                  <Skeleton className="h-14 w-full rounded-popover" />
                </div>
              </LoadingRegion>
            ) : options.isError ? (
              <ErrorState error={options.error} onRetry={() => void options.refetch()} size="sm" />
            ) : (
              <>
                {heading && list.length > 0 ? <p className="text-ui text-secondary">{heading}</p> : null}
                {declined.length > 0 ? (
                  <details className="group/declined text-caption text-secondary">
                    <summary className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1 rounded-control font-semibold hover-fine:text-primary focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                      {lastShownInList ? 'Попередні відмови' : 'Відмови'} · {declined.length}
                      <ChevronDown className="size-4 transition-transform group-open/declined:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
                    </summary>
                    <ul className="flex flex-col gap-1.5">
                      {declined.map((d) => (
                        <li key={`${d.teacher.id}-${d.at}`} className="flex flex-wrap justify-between gap-x-2">
                          <span>{name(d.teacher)}</span>
                          <span className="figures">{momentText(d.at)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {lostOption ? (
                  <p role="status" className="text-ui text-pretty text-change">
                    Варіант «{optionTitle(lostOption, name)}» уже недоступний. Оберіть інший.
                  </p>
                ) : null}
                {list.length > 0 && poolIsEmpty(list) ? <p className="text-ui text-secondary">{EMPTY_POOL_TEXT}</p> : null}
                {list.length === 0 ? (
                  <p className="text-ui text-secondary">Варіантів немає</p>
                ) : (
                  <ol id={`${listId}-list`} className="-mx-1.5 flex flex-col gap-1" aria-label="Варіанти">
                    {shown.map((option, index) => {
                      const key = optionKey(option);
                      const best = index === 0 && recommended;
                      // підзаголовок — коли змінюється смуга; перший рядок без рекомендації — без нього (є речення вище)
                      const label = bandHeading(option.band);
                      const previous = index === 0 ? null : index === 1 && recommended ? 'best' : bandHeading(shown[index - 1]?.band ?? 'CLEAN');
                      const showHeading = !best && (index === 0 ? label !== 'Теж підходить' : label !== previous);
                      const selected = selectedKey === key;
                      return (
                        <li key={key} className="flex flex-col">
                          {showHeading ? <p className="px-3.5 pt-3 pb-1 text-ui font-[650] text-secondary">{label}</p> : null}
                          <OptionRow
                            option={option}
                            selectId={optionButtonId(lessonId, index)}
                            selectRef={props.registerOption?.(optionButtonId(lessonId, index))}
                            hotkey={index < 9 ? index + 1 : null}
                            selected={selected}
                            best={best}
                            busy={saving?.key === key}
                            disabled={saving !== null}
                            waitNote={waitNote(key)}
                            actionLabel={actionLabel(option, approvalMode, unreached)}
                            onSelect={onSelect}
                            onAct={props.onAct}
                            details={
                              selected ? (
                                <DayScheduleToggle
                                  open={dayOpen}
                                  onOpenChange={(next) => setDayFor(next ? lessonId : null)}
                                  date={entry.item.date}
                                  lesson={entry.item.lesson}
                                  teacher={option.teacher ?? null}
                                  ignoreLessonId={option.swapLesson?.id ?? null}
                                />
                              ) : null
                            }
                            actionExtra={
                              <ReasonPicker
                                collapsible
                                code={props.reasonCode}
                                text={props.reasonText}
                                onCodeChange={props.onReasonCodeChange}
                                onTextChange={props.onReasonTextChange}
                              />
                            }
                            actionNote={selected && assignsTeacher(option) ? <CallNote teacher={option.teacher} approvalMode={approvalMode} /> : null}
                          />
                        </li>
                      );
                    })}
                  </ol>
                )}
                <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
                  {hidden > 0 || (expanded && list.length > 0) ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={expanded}
                      aria-controls={`${listId}-list`}
                      onClick={() => props.onExpandedChange(!expanded)}
                      iconEnd={<ChevronDown aria-hidden="true" className={expanded ? 'size-4 rotate-180' : 'size-4'} />}
                    >
                      {expanded ? 'Менше варіантів' : `Ще ${hidden} ${plural(hidden, OPTION_FORMS)}`}
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" onClick={() => setTeacherDialog(true)} iconStart={<UserRoundSearch aria-hidden="true" className="size-4" />}>
                    Інший викладач…
                  </Button>
                  {props.planCount >= 2 ? (
                    <Tooltip content="Вирішити всі пари викладача за раз">
                      <Button variant="ghost" size="sm" onClick={() => setPlanDialog(true)} iconStart={<CalendarRange aria-hidden="true" className="size-4" />}>
                        Запропонувати план дня
                      </Button>
                    </Tooltip>
                  ) : null}
                </div>
              </>
            )}

            <OtherTeacherDialog
              open={teacherDialog}
              onOpenChange={setTeacherDialog}
              date={entry.item.date}
              lesson={entry.item.lesson}
              reasonCategory={entry.absence.reasonCategory}
              approvalMode={approvalMode}
              busy={saving?.key === MANUAL_KEY}
              onAssign={(choice) => {
                void props.onAssignManual(choice).then((done) => done && setTeacherDialog(false));
              }}
            />
            {props.planCount >= 2 ? (
              <DayPlanDialog
                open={planDialog}
                onOpenChange={setPlanDialog}
                absence={entry.absence}
                date={entry.item.date}
                approvalMode={props.approvalMode}
                busy={props.planSaving}
                onApply={(choices) => {
                  void props.onApplyPlan(choices).then((done) => done && setPlanDialog(false));
                }}
              />
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
