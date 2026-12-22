import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { Uuid } from '@/api/types';
import { Checkbox, Combobox, Field, Input, Select } from '@/components/ui';
import { roomLabel } from '@/lib/schedule';
import { useTeacherLabel } from '../useTeacherLabel';
import { FieldError, LessonPicker, PairPicker } from './NewChangePickers';
import { ReasonPicker } from './ReasonPicker';
import type { NewChangeForm } from './useNewChangeForm';

/** Додаткова пара: номери пар, дисципліна й викладач (з навантаження), підгрупа, аудиторія й примітка. */
export function AdditionalFields({ form }: { form: NewChangeForm }) {
  const name = useTeacherLabel();
  const { state, patch, values, errors, options, assigned, suggested } = form;
  const pairsErrorId = useId();
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-ui font-semibold text-primary">
          Пара <span className="font-normal text-muted">— одна чи кілька підряд</span>
        </legend>
        <PairPicker
          pairs={form.dayPairs}
          slots={form.slots}
          selected={state.pairs}
          busy={form.busyPairs}
          errorId={errors.pairs ? pairsErrorId : undefined}
          onToggle={(pair) =>
            patch({
              pairs: state.pairs.includes(pair) ? state.pairs.filter((p) => p !== pair) : [...state.pairs, pair],
            })
          }
        />
        {form.busyPairs.size > 0 ? <p className="text-caption text-secondary">Пунктиром — пари, які в групи цього дня вже є.</p> : null}
        {errors.pairs ? <FieldError id={pairsErrorId} text={errors.pairs} /> : null}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Дисципліна" required error={errors.disciplineId}>
          <Combobox
            value={state.disciplineId}
            onValueChange={(disciplineId) => patch({ disciplineId, teacherId: null, subgroup: null })}
            options={options.discipline}
            loading={options.disciplinesLoading}
            placeholder="Оберіть дисципліну"
            searchPlaceholder="Назва чи скорочення"
          />
        </Field>
        <Field
          label="Викладач"
          required
          error={errors.teacherId}
          hint={
            suggested && state.teacherId === null
              ? 'За навантаженням групи'
              : (form.declinedHint ?? (form.returning ? 'Обрати можна лише вільних на цій парі' : undefined))
          }
        >
          <Combobox
            value={values.teacherId}
            onValueChange={(teacherId) => patch({ teacherId })}
            options={form.returning ? options.freeTeacher : options.teacher}
            loading={form.returning ? form.loading.availability : form.loading.teachers}
            placeholder="Оберіть викладача"
            searchPlaceholder="Прізвище"
          />
        </Field>
      </div>

      {/* підгрупа відхиленої чи скасованої пари — видна й тоді, коли навантаження її не ділить */}
      {values.subgroup > 0 || assigned.some((t) => t.subgroup > 0) ? (
        <Field label="Для кого">
          <Select<string>
            value={String(values.subgroup)}
            onValueChange={(value) => {
              const subgroup = Number(value);
              patch({
                subgroup,
                teacherId: assigned.find((t) => t.subgroup === subgroup)?.teacher.id ?? state.teacherId,
              });
            }}
            options={[
              { value: '0', label: 'Уся група' },
              ...assigned
                .filter((t) => t.subgroup > 0)
                .map((t) => ({
                  value: String(t.subgroup),
                  label: `${t.subgroup} підгрупа — ${name(t.teacher)}`,
                })),
              ...(values.subgroup > 0 && !assigned.some((t) => t.subgroup === values.subgroup)
                ? [{ value: String(values.subgroup), label: `${values.subgroup} підгрупа` }]
                : []),
            ]}
          />
        </Field>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Аудиторія" hint="Можна не вказувати">
          <Combobox
            value={state.roomId}
            onValueChange={(roomId) => patch({ roomId })}
            options={options.room}
            loading={options.roomsLoading}
            clearable
            placeholder="Без аудиторії"
            searchPlaceholder="Номер аудиторії"
          />
        </Field>
        <Field label="Примітка" hint="Видно в історії зміни, наприклад «Відпрацювання»">
          <Input value={state.reasonText} maxLength={100} onChange={(event) => patch({ reasonText: event.target.value })} placeholder="Додаткова пара" />
        </Field>
      </div>
    </>
  );
}

/** Зміна наявної пари групи: обрати пару, а далі — нова аудиторія, інший викладач чи «пари не буде» з причиною. */
export function LessonChangeFields({ form }: { form: NewChangeForm }) {
  const name = useTeacherLabel();
  const { state, patch, values, errors, options, lesson, own } = form;
  const lessonErrorId = useId();
  const disciplineName = [...own, ...(lesson ? [lesson.discipline] : [])].find((d) => d.id === values.disciplineId)?.shortName;
  const splitBox = useRef<HTMLButtonElement>(null);
  const announcement = useAutoSplitFocus(form, splitBox, disciplineName);
  const disciplineSelect = (
    <Select<string>
      value={values.disciplineId ?? ''}
      disabled={!lesson || !state.teacherId}
      onValueChange={(disciplineId) => {
        announcement.picked();
        patch({ disciplineId });
      }}
      options={[
        ...own
          .filter((d) => d.id !== lesson?.discipline.id)
          .map((d) => ({
            value: d.id,
            label: `${d.shortName} — своя дисципліна`,
          })),
        ...(lesson
          ? [
              {
                value: lesson.discipline.id,
                label: `${lesson.discipline.shortName} — та сама`,
              },
            ]
          : []),
      ]}
    />
  );
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-ui font-semibold text-primary">{form.published ? 'Пара з розпорядження' : 'Пара групи'}</legend>
        <LessonPicker
          lessons={form.lessons}
          mode={state.mode}
          decided={form.decided}
          selectedId={lesson?.id ?? null}
          groupChosen={Boolean(state.groupId)}
          loading={form.scheduleLoading}
          failed={form.scheduleFailed}
          onSelect={(id) =>
            patch({
              lessonId: id,
              teacherId: null,
              disciplineId: null,
              roomId: null,
            })
          }
          teacherName={name}
          allPublished={form.published}
          errorId={errors.lesson ? lessonErrorId : undefined}
        />
        {errors.lesson ? <FieldError id={lessonErrorId} text={errors.lesson} /> : null}
      </fieldset>

      {state.mode === 'room' ? (
        <Field label="Нова аудиторія" required error={errors.roomId}>
          <Combobox
            value={state.roomId}
            onValueChange={(roomId) => patch({ roomId })}
            options={options.room}
            loading={options.roomsLoading}
            disabled={!lesson}
            placeholder={lesson ? 'Оберіть аудиторію' : 'Спершу оберіть пару'}
            searchPlaceholder="Номер аудиторії"
          />
        </Field>
      ) : null}

      {state.mode === 'teacher' ? (
        <>
          {form.split ? (
            // поділ на підгрупи: дисципліна одна, а викладач і аудиторія — у кожної підгрупи свої
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Дисципліна">{disciplineSelect}</Field>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Хто проведе"
                required
                error={errors.teacherId}
                hint={form.declinedHint ?? (lesson ? 'Обрати можна лише вільних на цій парі' : undefined)}
              >
                <Combobox
                  value={state.teacherId}
                  onValueChange={(teacherId) => {
                    announcement.picked();
                    patch({ teacherId, disciplineId: null });
                  }}
                  options={options.freeTeacher}
                  loading={form.loading.availability}
                  disabled={!lesson}
                  placeholder={lesson ? 'Оберіть викладача' : 'Спершу оберіть пару'}
                  searchPlaceholder="Прізвище"
                />
              </Field>
              <Field label="Дисципліна">{disciplineSelect}</Field>
            </div>
          )}
          {lesson?.mergedSubgroups && !form.split ? (
            // «Інший викладач» для обʼєднаної пари — не повернення підгруп: без цих слів обидві дістались би одному
            <p className="text-pretty text-caption text-secondary">
              Підгрупи обʼєднано, тож викладач візьме обидві. Щоб кожна знову мала свою пару, оберіть «Пари не буде», опублікуйте виправлення
              й поверніть пару 1 і 2 підгрупі окремо.
            </p>
          ) : null}
          {form.splitPossible ? (
            <Checkbox
              ref={splitBox}
              checked={form.split}
              onCheckedChange={(checked) => {
                announcement.clear();
                form.setSplit(checked === true);
              }}
              label="Поділити на підгрупи"
              description={
                form.splitFromLoad
                  ? `${disciplineName ?? 'Дисципліна'} за навантаженням іде підгрупами — кожна зі своїм викладачем`
                  : 'Кожна підгрупа — зі своїм викладачем і аудиторією'
              }
            />
          ) : null}
          {form.split ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <SubgroupFields
                subgroup={1}
                form={form}
                teacherId={values.teacherId}
                roomId={state.roomId}
                error={errors.teacherId}
                onTeacher={(firstTeacherId) => patch({ firstTeacherId })}
                onRoom={(roomId) => patch({ roomId })}
              />
              <SubgroupFields
                subgroup={2}
                form={form}
                teacherId={values.secondTeacherId ?? null}
                roomId={state.secondRoomId}
                error={errors.secondTeacherId}
                onTeacher={(secondTeacherId) => patch({ secondTeacherId })}
                onRoom={(secondRoomId) => patch({ secondRoomId })}
              />
            </div>
          ) : null}
          {form.joinPossible ? <JoinFields form={form} disciplineName={disciplineName} /> : null}
          {/* поділ, що увімкнувся сам після вибору викладача чи дисципліни, — уголос (поле «Хто проведе» зникло) */}
          <p className="sr-only" aria-live="polite">
            {announcement.text}
          </p>
        </>
      ) : null}
      {state.mode === 'teacher' || state.mode === 'cancel' ? (
        <>
          <ReasonPicker
            code={form.reasonCode}
            text={state.reasonText}
            onCodeChange={(code) => patch({ reasonCode: code })}
            onTextChange={(reasonText) => patch({ reasonText })}
          />
          {errors.reasonText ? <FieldError text={errors.reasonText} /> : null}
        </>
      ) : null}
    </>
  );
}

/**
 * Пара підгрупи → дисципліна для всієї групи: прапорець «Для всієї групи» обʼєднує її з парою іншої підгрупи на цій
 * самій парі (обидві скасовуються, замість них — одна пара групи), а увімкнений — ще й аудиторія цієї пари.
 */
function JoinFields({ form, disciplineName }: { form: NewChangeForm; disciplineName: string | undefined }) {
  const name = useTeacherLabel();
  const { state, patch, options, joinPartner: partner } = form;
  const lessonRoom = roomLabel(form.lesson?.room?.name);
  const other = partner
    ? `${partner.subgroup} підгрупи (${[partner.discipline.shortName, partner.teacher ? name(partner.teacher) : null].filter(Boolean).join(', ')})`
    : 'іншої підгрупи';
  return (
    <>
      <Checkbox
        checked={form.join}
        onCheckedChange={(checked) => form.setJoin(checked === true)}
        label="Для всієї групи (обʼєднати підгрупи)"
        description={
          form.joinFromLoad
            ? `${disciplineName ?? 'Дисципліна'} за навантаженням іде всій групі — пару ${other} теж буде замінено`
            : `Пару ${other} теж буде замінено: одна пара для всієї групи`
        }
      />
      {form.join ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Аудиторія" hint={lessonRoom ? 'Не вкажете — лишиться аудиторія обраної пари' : 'Можна не вказувати'}>
            <Combobox
              aria-label="Аудиторія для всієї групи"
              value={state.roomId}
              onValueChange={(roomId) => patch({ roomId })}
              options={options.room}
              loading={options.roomsLoading}
              clearable
              placeholder={lessonRoom ? `Як у пари: ${lessonRoom}` : 'Без аудиторії'}
              searchPlaceholder="Номер аудиторії"
            />
          </Field>
        </div>
      ) : null}
    </>
  );
}

interface SubgroupFieldsProps {
  subgroup: 1 | 2;
  form: NewChangeForm;
  teacherId: Uuid | null;
  roomId: Uuid | null;
  error: string | undefined;
  onTeacher: (id: Uuid | null) => void;
  onRoom: (id: Uuid | null) => void;
}

/**
 * Поділ увімкнувся сам: диспетчер обрав викладача чи дисципліну, а вони за навантаженням ідуть підгрупами. Поле, де
 * був фокус («Хто проведе», «Дисципліна»), зникає разом із формою без поділу — фокус переводимо на «Поділити на
 * підгрупи» (звідти видно, що сталося, і можна скасувати) і кажемо про це читачу екрана.
 */
function useAutoSplitFocus(form: NewChangeForm, splitBox: RefObject<HTMLButtonElement | null>, disciplineName: string | undefined) {
  const [text, setText] = useState('');
  // фокус був у полі форми без поділу, яке щойно зникло
  const picked = useRef(false);
  const wasSplit = useRef(form.split);
  const timer = useRef<number | undefined>(undefined);
  const auto = form.state.split === null;
  useEffect(() => {
    if (form.split === wasSplit.current) return;
    wasSplit.current = form.split;
    const fromField = picked.current;
    picked.current = false;
    if (!form.split || !auto || !fromField) return;
    // після того як закритий список спробує повернути фокус на поле, якого вже немає
    timer.current = window.setTimeout(() => {
      setText(`Пару поділено на підгрупи: ${disciplineName ?? 'дисципліна'} за навантаженням іде підгрупами. Оберіть викладача й аудиторію кожної підгрупи.`);
      splitBox.current?.focus();
    }, 0);
  }, [form.split, auto, disciplineName, splitBox]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    // поділ вимкнули — сказане вже не правда
    text: form.split ? text : '',
    picked: () => {
      picked.current = true;
    },
    // диспетчер перемикає поділ сам — оголошення про автоматичний поділ уже ні до чого
    clear: () => setText(''),
  };
}

/** Одна підгрупа поділеної пари: хто веде (вільні на цій парі, спершу — з навантаження) і де (можна не вказувати). */
function SubgroupFields({ subgroup, form, teacherId, roomId, error, onTeacher, onRoom }: SubgroupFieldsProps) {
  const { options } = form;
  // 1 підгрупа без вказаної аудиторії лишається в аудиторії пари (як core), 2-га — ще без аудиторії
  const lessonRoom = subgroup === 1 ? roomLabel(form.lesson?.room?.name) : null;
  return (
    <fieldset className="flex flex-col gap-3 rounded-control border border-default px-3 pt-1 pb-3">
      <legend className="px-1 text-ui font-semibold text-primary">{subgroup} підгрупа</legend>
      <Field label="Викладач" required error={error} hint={form.splitFromLoad && teacherId ? 'За навантаженням групи' : undefined}>
        <Combobox
          aria-label={`Викладач ${subgroup} підгрупи`}
          value={teacherId}
          onValueChange={onTeacher}
          options={options.freeTeacher}
          loading={form.loading.availability}
          placeholder="Оберіть викладача"
          searchPlaceholder="Прізвище"
        />
      </Field>
      <Field label="Аудиторія" hint={lessonRoom ? 'Не вкажете — лишиться аудиторія пари' : 'Можна не вказувати'}>
        <Combobox
          aria-label={`Аудиторія ${subgroup} підгрупи`}
          value={roomId}
          onValueChange={onRoom}
          options={options.room}
          loading={options.roomsLoading}
          clearable
          placeholder={lessonRoom ? `Як у пари: ${lessonRoom}` : 'Без аудиторії'}
          searchPlaceholder="Номер аудиторії"
        />
      </Field>
    </fieldset>
  );
}
