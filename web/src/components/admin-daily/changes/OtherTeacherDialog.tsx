import { ChevronDown, Search } from 'lucide-react';
import { useDeferredValue, useId, useState, type ReactNode } from 'react';
import { useTeacherAvailability } from '@/api/admin-daily';
import type { AbsenceReasonCategory, IsoDate, LessonView, TeacherAvailabilityDto, Uuid } from '@/api/types';
import { Button, Dialog, DialogClose, DialogContent, ErrorState, Input, LoadingRegion, RadioGroup, Select, Skeleton, type RadioOption } from '@/components/ui';
import { assignLabel, availabilityLabel, reasonForOption } from '../model';
import type { TeacherLabel } from '../teacher-label';
import { useTeacherLabel } from '../useTeacherLabel';
import { CallNote } from './CallNote';
import { DayScheduleToggle } from './DaySchedule';
import {
  defaultDiscipline,
  disciplineChoiceLabel,
  disciplineChoices,
  manualChangeKind,
  manualSections,
  notOfferedText,
  ownDisciplines,
  sectionTitle,
} from './manual-teacher';
import { ReasonPicker } from './ReasonPicker';
import type { ManualChoice, ReasonInput } from './useDecisionActions';
import { useCallAhead } from './useTeacherReply';

type DialogLesson = Pick<LessonView, 'id' | 'pair' | 'group' | 'subgroup' | 'discipline'>;

interface OtherTeacherDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date: IsoDate;
  lesson: DialogLesson;
  /** Причина відсутності: від неї причина в розпорядженні для тієї самої дисципліни. */
  reasonCategory: AbsenceReasonCategory | undefined;
  approvalMode: string | null | undefined;
  busy: boolean;
  onAssign: (choice: ManualChoice) => void;
}

/** «Кренцін М. Д. — СТП»: викладач групи зі своїми дисциплінами (без дисципліни пари). */
function teacherLabel(item: TeacherAvailabilityDto, lesson: DialogLesson, name: TeacherLabel): string {
  const own = ownDisciplines(item, lesson);
  return own.length > 0 ? `${name(item.teacher)} — ${own.map((d) => d.shortName).join(', ')}` : name(item.teacher);
}

function description(item: TeacherAvailabilityDto, lesson: DialogLesson): ReactNode {
  const why = notOfferedText(item.notOfferedReason, lesson);
  return (
    <>
      {availabilityLabel(item)}
      {why ? <span className="block">{why}</span> : null}
    </>
  );
}

/**
 * Ручне «Інший викладач…» (DOMAIN §7, виняток): спершу ті, хто веде цій групі (кожен зі своєю дисципліною —
 * обравши його, пара стане «Зв.зам.»), далі ті, хто веде дисципліну пари в інших групах, решта — згорнуто.
 * Порядок усередині розділу — сервера: вільні першими, за абеткою. Вибір не надсилає нічого; дія — кнопка внизу.
 */
export function OtherTeacherDialog({ open, onOpenChange, date, lesson, reasonCategory, approvalMode, busy, onAssign }: OtherTeacherDialogProps) {
  const name = useTeacherLabel();
  const othersId = useId();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Uuid | null>(null);
  const [disciplineId, setDisciplineId] = useState<Uuid | null>(null);
  const [reason, setReason] = useState<ReasonInput | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [dayOpen, setDayOpen] = useState(false);
  const deferred = useDeferredValue(query);
  const list = useTeacherAvailability(open ? lesson.id : null, deferred);
  const items = list.data ?? [];
  const sections = manualSections(items);
  const chosenItem = items.find((item) => item.teacher.id === chosen && item.status === 'FREE') ?? null;
  const discipline = chosenItem ? (disciplineId ?? defaultDiscipline(chosenItem, lesson)) : null;
  const unreached = useCallAhead(chosenItem?.teacher.id, approvalMode === 'CONFIRM') !== null;
  const kind = manualChangeKind(discipline, lesson);
  const reasonNow: ReasonInput = reason ?? { code: reasonForOption(kind, reasonCategory), text: '' };

  // причину, яку диспетчер змінив сам, тримаємо на весь діалог: стрілка в групі перемикачів не має її стирати
  const choose = (id: Uuid) => {
    setChosen(id);
    setDisciplineId(null);
  };

  const reset = () => {
    setQuery('');
    setChosen(null);
    setDisciplineId(null);
    setReason(null);
    setOthersOpen(false);
    setDayOpen(false);
  };

  /** Під обраним: яку дисципліну проведе, причина в розпорядженні, розклад його дня. */
  const chosenDetails = (item: TeacherAvailabilityDto) => {
    const choices = disciplineChoices(item, lesson);
    return (
      <>
        <CallNote teacher={item.teacher} approvalMode={approvalMode} />
        {choices.length > 1 ? (
          <Select<Uuid>
            aria-label="Дисципліна"
            size="sm"
            value={discipline}
            onValueChange={setDisciplineId}
            options={choices.map((choice) => ({ value: choice.discipline.id, label: disciplineChoiceLabel(choice, lesson) }))}
            className="max-w-full sm:w-72"
          />
        ) : null}
        <ReasonPicker
          collapsible
          code={reasonNow.code}
          text={reasonNow.text}
          onCodeChange={(code) => setReason({ ...reasonNow, code })}
          onTextChange={(text) => setReason({ ...reasonNow, text })}
        />
        <DayScheduleToggle open={dayOpen} onOpenChange={setDayOpen} date={date} lesson={lesson} teacher={item.teacher} />
      </>
    );
  };

  const options = (group: readonly TeacherAvailabilityDto[]): RadioOption<Uuid>[] =>
    group.map((item) => ({
      value: item.teacher.id,
      label: teacherLabel(item, lesson, name),
      description: description(item, lesson),
      disabled: item.status !== 'FREE',
      after: chosenItem?.teacher.id === item.teacher.id ? chosenDetails(item) : undefined,
    }));

  // «Інші викладачі» розгорнуто, коли диспетчер шукає прізвище, коли лише вони й лишились або коли обраний серед них
  const others = sections?.find((section) => section.relation === 'OTHER');
  // розгорнуто примусово (пошук, лише вони, обраний серед них): перемикач нічого б не змінив
  const othersForced = query.trim() !== '' || sections?.length === 1 || Boolean(others?.items.some((item) => item.teacher.id === chosenItem?.teacher.id));
  const othersShown = othersOpen || othersForced;

  let body: ReactNode;
  if (list.isPending) {
    body = (
      <LoadingRegion label="Завантажуємо викладачів…">
        <div className="flex flex-col gap-2">
          {[0, 1, 2, 3, 4].map((key) => (
            <Skeleton key={key} className="h-8 w-full" />
          ))}
        </div>
      </LoadingRegion>
    );
  } else if (list.isError) {
    body = <ErrorState error={list.error} onRetry={() => void list.refetch()} size="sm" />;
  } else if (items.length === 0) {
    body = <p className="text-ui text-secondary">Нікого не знайдено. Спробуйте інше прізвище.</p>;
  } else if (!sections) {
    body = <RadioGroup<Uuid> aria-label="Викладачі" value={chosen} onValueChange={choose} options={options(items)} />;
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {sections.map((section) =>
          section.relation === 'OTHER' ? (
            <div key={section.relation} className="flex flex-col gap-2">
              {/* розгорнуто примусово — перемикач нічого б не змінив: звичайний заголовок; сам список не перемонтовується */}
              {othersForced ? (
                <p className="text-caption font-semibold text-secondary">{`${sectionTitle('OTHER', lesson)} (${section.items.length})`}</p>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  aria-expanded={othersShown}
                  aria-controls={othersShown ? othersId : undefined}
                  onClick={() => setOthersOpen(!othersOpen)}
                  iconEnd={<ChevronDown aria-hidden="true" className={othersShown ? 'size-4 rotate-180' : 'size-4'} />}
                >
                  {`${sectionTitle('OTHER', lesson)} (${section.items.length})`}
                </Button>
              )}
              {othersShown ? (
                <div id={othersId}>
                  <RadioGroup<Uuid>
                    aria-label={`${sectionTitle('OTHER', lesson)} (${section.items.length})`}
                    value={chosen}
                    onValueChange={choose}
                    options={options(section.items)}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <RadioGroup<Uuid>
              key={section.relation}
              legend={sectionTitle(section.relation, lesson)}
              value={chosen}
              onValueChange={choose}
              options={options(section.items)}
            />
          ),
        )}
      </div>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent
        title={`Інший викладач на ${lesson.pair} пару`}
        description="Викладач групи веде свою дисципліну («Зв.зам.»), інші — цю саму. Обрати можна лише вільних."
        footer={
          <>
            <p className="me-auto text-caption text-muted">Ручне призначення — лише як виняток.</p>
            <DialogClose asChild>
              <Button variant="secondary">Закрити</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={!chosenItem}
              loading={busy}
              onClick={() =>
                chosenItem &&
                onAssign({ teacher: chosenItem.teacher, disciplineId: kind === 'REPLACE_DISCIPLINE' ? discipline : null, reason: reasonNow })
              }
            >
              {assignLabel(approvalMode, unreached)}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input
            type="search"
            aria-label="Пошук викладача"
            placeholder="Прізвище"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            iconStart={<Search aria-hidden="true" className="size-4" />}
            className="text-body sm:text-ui"
            autoComplete="off"
          />
          {body}
        </div>
      </DialogContent>
    </Dialog>
  );
}
