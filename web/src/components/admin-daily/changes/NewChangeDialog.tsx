import { TriangleExclamationPoint } from 'lucide-react';
import { Dialog as RadixDialog } from 'radix-ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChangeDto, IsoDate, SemesterRef } from '@/api/types';
import { DateInput } from '@/components/calendar/DateInput';
import { Button, Combobox, Dialog, DialogContent, Disclosure, Field, SegmentedControl, Select } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { assignLabel, lessonApprovalMode, lessonIsOver } from '../model';
import { CallNote } from './CallNote';
import { confirmDiscard } from './confirm-discard';
import { NEW_CHANGE_MODES, PUBLISHED_MODES, type NewChangeMode, type NewChangePrefill } from './new-change';
import { accountingContext, accountingHint, additionalSubmitLabel, hasUnsavedInput, modeHelp, publishedHelp } from './new-change-help';
import { AdditionalFields, LessonChangeFields } from './NewChangeFields';
import { useNewChangeForm } from './useNewChangeForm';
import { useCallAhead } from './useTeacherReply';

interface NewChangeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Робоча дата сторінки — дата зміни за замовчуванням. */
  date: IsoDate;
  semester: SemesterRef | null;
  /** З «Обліку годин»: вид, група й дисципліна вже обрані — диспетчер лише ставить дату й пару. */
  prefill: NewChangePrefill | null;
  approvalMode: string | null | undefined;
  onCreated?: (change: ChangeDto) => void;
}

const MODE_OPTIONS = NEW_CHANGE_MODES.map((m) => ({
  value: m.value,
  label: m.label,
}));
const PUBLISHED_OPTIONS = MODE_OPTIONS.filter((option) => PUBLISHED_MODES.includes(option.value));

/** Перше, що помилка валідації позначила у формі: поле з aria-invalid чи текст помилки під групою кнопок. */
const INVALID = '[aria-invalid="true"], [data-field-error]';
/** Що може взяти фокус у формі (вид зміни — група кнопок, яка сама віддає фокус обраній). */
const FOCUSABLE = 'form button, form input:not([type="hidden"]), form [tabindex]';

/**
 * «Нова зміна» — зміна розкладу без відсутності викладача: додаткова пара (відпрацювання), інша аудиторія,
 * інший викладач на пару групи, «пари не буде», вичитана дисципліна. Пари відсутніх вирішують у списку «Відсутні» —
 * там сервер підбирає варіанти; тут диспетчер усе обирає сам.
 *
 * З рішення, яке вже в опублікованому розпорядженні, форма відкривається на його парі («Змінити рішення», «Повернути
 * пару»): групу й дату вже відомо, лишається обрати нове рішення.
 *
 * Довідка — лише до вибраного виду. З «Обліку годин» замість неї — скільки пар бракує (пояснення — за запитом
 * «Як це працює»), і після кожного збереження форма лишається відкритою, доки бракує пар.
 */
export function NewChangeDialog({ open, onOpenChange, date, semester, prefill, approvalMode, onCreated }: NewChangeDialogProps) {
  // з «Обліку годин»: скільки пар уже додано в цьому вікні; щойно бракує 0 — вікно закривається, як завжди
  const [added, setAdded] = useState(0);
  const keepOpen = useRef(false);
  const form = useNewChangeForm({
    open,
    date,
    semester,
    prefill,
    onCreated: (change) => {
      const pairs = change.pairTo - change.pairFrom + 1;
      const missing = change.kind === 'ADDITIONAL' ? accountingContext(prefill, form.state) : null;
      keepOpen.current = missing !== null && added + pairs < missing;
      if (keepOpen.current) setAdded((prev) => prev + pairs);
      onCreated?.(change);
    },
    onOpenChange: (next) => {
      // збережено, але пар ще бракує: форма лишається для наступного дня (з тією самою групою й дисципліною)
      if (!next && keepOpen.current) {
        keepOpen.current = false;
        return;
      }
      onOpenChange(next);
    },
  });
  const { state, patch, setMode, errors, formError, warnings, stopped, submit, saveAnyway, reset, pending, declinedName } = form;
  // з чим форма відкрилася (заготовка — не введення диспетчера); після збереження форма знову така сама
  const [baseline] = useState(state);
  const dirty = hasUnsavedInput(baseline, state);

  const missing = accountingContext(prefill, state);
  const restores = prefill?.restores === true;
  // з рішення: групу, дату й пару вже відомо — питаємо лише нове рішення
  const settled = form.published || restores;
  const title = form.published ? 'Змінити рішення' : restores ? 'Повернути пару' : 'Нова зміна';
  const modes = form.published ? PUBLISHED_OPTIONS : MODE_OPTIONS;
  const help = missing !== null ? accountingHint(missing, added) : prefill && settled ? publishedHelp(prefill) : modeHelp(state.mode);
  // прохання йде лише новому викладачеві й лише до кінця пари; поділ на підгрупи core підтверджує одразу (AUTO)
  const { now } = useNow();
  const lastPair = Math.max(...form.values.pairs);
  const endsAt = state.mode === 'additional' ? form.slots?.find((slot) => slot.pair === lastPair)?.endsAt : form.lesson?.endsAt;
  const requestMode = form.split ? 'AUTO' : lessonApprovalMode(approvalMode, lessonIsOver(state.date, endsAt, now));
  const newTeacher = form.teacherOf(form.values.teacherId);
  const unreached = useCallAhead(newTeacher?.id, requestMode === 'CONFIRM') !== null;
  const submitLabel =
    state.mode === 'teacher'
      ? assignLabel(requestMode, unreached)
      : state.mode === 'additional'
        ? restores && form.values.pairs.length <= 1
          ? 'Повернути пару'
          : additionalSubmitLabel(form.values.pairs.length)
        : 'Зберегти зміну';

  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const [announce, setAnnounce] = useState('');

  // не збереглося через помилку в полі (форма незаповнена чи сервер відмовив через саму пару): фокус — на перше таке поле, і саму помилку видно навіть над клавіатурою
  useEffect(() => {
    if (stopped === 0) return;
    const first = formRef.current?.querySelector<HTMLElement>(INVALID);
    if (!first) return;
    if (first.matches('[aria-invalid="true"]')) {
      setAnnounce('');
      first.focus();
      const errorId = first.getAttribute('aria-describedby')?.split(' ').find((id) => id.endsWith('-error'));
      (errorId ? document.getElementById(errorId) : first)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    // помилка під групою кнопок (пари): фокус — на першу кнопку групи, а текст помилки — уголос
    // (на низькому екрані група не вміщається вся — тоді важливіше видно саму помилку під нею)
    const group = first.closest('fieldset') ?? first;
    group.querySelector<HTMLElement>('button:not([disabled])')?.focus({ preventScroll: true });
    group.scrollIntoView({ block: 'nearest' });
    first.scrollIntoView({ block: 'nearest' });
    const text = first.textContent?.trim() ?? '';
    setAnnounce(text ? `Не збережено: ${text.charAt(0).toLocaleLowerCase('uk')}${text.slice(1)}` : '');
  }, [stopped]);

  // відмова сервера внизу форми: прокручуємо до неї, щоб не лишилась під краєм шторки
  useEffect(() => {
    if (formError || warnings) alertRef.current?.scrollIntoView({ block: 'nearest' });
  }, [formError, warnings]);

  const onSubmit = (event: FormEvent) => void submit(event);

  // повернулися до виду із заготовки — повертаємо й дисципліну з «Обліку годин», якщо її вже немає
  const changeMode = (mode: NewChangeMode) => {
    setAnnounce('');
    setMode(mode);
    if (prefill?.disciplineId && mode === prefill.mode && (mode === 'additional' || mode === 'finished') && !state.disciplineId) {
      patch({ disciplineId: prefill.disciplineId });
    }
  };

  /** Esc, хрестик, тап поза шторкою і «Скасувати» не гублять введене мовчки. */
  const requestClose = async () => {
    if (pending) return;
    if (dirty && !(await confirmDiscard(title))) return;
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else void requestClose();
      }}
    >
      <DialogContent
        title={title}
        size="lg"
        // фокус — туди, з чого починати: з «Обліку годин» — на дату (група й дисципліна вже обрані; на дотиковому
        // екрані поле з клавіатурою не відкриваємо), інакше — на вид зміни
        onOpenAutoFocus={(event) => {
          const root = event.currentTarget as HTMLElement | null;
          const fine = window.matchMedia('(pointer: fine)').matches;
          const target =
            (missing !== null && fine ? root?.querySelector<HTMLElement>('form input[inputmode], form input[type="text"]') : null) ??
            [...(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find(
              (el) => el.tabIndex >= 0 && !el.hasAttribute('disabled') && (el.checkVisibility?.() ?? true),
            );
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
        footer={
          <>
            {/* у підвалі, а не в кінці форми: на телефоні кінець форми під згином, а кнопка завжди на видноті */}
            <CallNote teacher={newTeacher} approvalMode={requestMode} className="basis-full" />
            <Button variant="secondary" onClick={() => void requestClose()} disabled={pending}>
              {added > 0 ? 'Закрити' : 'Скасувати'}
            </Button>
            <Button variant="primary" type="submit" form="new-change-form" loading={pending}>
              {submitLabel}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {missing !== null ? (
            <div className="flex flex-col gap-1 rounded-control bg-sunken px-3 pt-2 pb-1">
              <RadixDialog.Description asChild>
                <p role="note" aria-live="polite" className="text-ui text-primary">
                  {help}
                </p>
              </RadixDialog.Description>
              <Disclosure summary="Як це працює" contentClassName="pt-0 pb-2">
                <ul className="flex list-disc flex-col gap-1 ps-5 text-caption text-secondary">
                  <li>Одна зміна — одна пара або кілька пар підряд в один день.</li>
                  <li>Пари на інший день — окремою зміною: після збереження форма лишається відкритою, доки бракує пар.</li>
                  <li>{modeHelp('additional')}</li>
                </ul>
              </Disclosure>
            </div>
          ) : null}
          <form ref={formRef} id="new-change-form" noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
            {prefill?.replaces ? (
              <p role="note" className="rounded-control bg-change-subtle px-3 py-2 text-ui text-primary">
                {declinedName ?? 'Викладач'} не може провести цю пару. Оберіть іншого викладача — зміну з відмовою приберемо, щойно збережете нову.
              </p>
            ) : null}
            <div className="flex flex-col gap-1.5">
              {restores ? null : (
                <>
                  {/* усі види в один ряд не вміщаються на телефоні — там список вибору */}
                  <SegmentedControl<NewChangeMode>
                    aria-label="Що змінити"
                    value={state.mode}
                    onValueChange={changeMode}
                    options={modes}
                    className="self-start max-sm:hidden"
                  />
                  <div className="sm:hidden">
                    <Select<NewChangeMode> aria-label="Що змінити" value={state.mode} onValueChange={changeMode} options={modes} />
                  </div>
                </>
              )}
              {/* довідка лише до вибраного виду — вона ж опис вікна для читача екрана */}
              {missing === null ? (
                <RadixDialog.Description className="text-caption text-secondary">{help}</RadixDialog.Description>
              ) : null}
            </div>

            {settled ? null : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Група" required error={errors.groupId}>
                  <Combobox
                    value={state.groupId}
                    onValueChange={(groupId) =>
                      patch({
                        groupId,
                        lessonId: null,
                        teacherId: null,
                        subgroup: null,
                      })
                    }
                    options={form.options.group}
                    loading={form.loading.groups}
                    placeholder="Оберіть групу"
                    searchPlaceholder="Код групи, напр. 4КІ1"
                  />
                </Field>
                <Field label="Дата" required error={errors.date}>
                  <DateInput
                    value={state.date}
                    min={semester?.startsOn}
                    max={semester?.endsOn}
                    onChange={(next) => patch({ date: next, lessonId: null })}
                  />
                </Field>
              </div>
            )}

            {state.mode === 'additional' ? <AdditionalFields form={form} /> : <LessonChangeFields form={form} />}

            <div ref={alertRef} className="flex flex-col gap-4 empty:hidden">
              {formError ? (
                <p role="alert" className="flex items-start gap-2 rounded-control border border-cancel bg-danger-subtle px-3 py-2 text-ui text-danger">
                  <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {formError}
                </p>
              ) : null}
              {warnings ? (
                <div role="alert" className="flex flex-col gap-2 rounded-control border border-change bg-change-subtle px-3 py-2 text-ui text-primary">
                  <p className="flex items-start gap-2 font-medium">
                    <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-change" />
                    Аудиторія не зовсім підходить. Якщо так і задумано, збережіть зміну все одно.
                  </p>
                  <ul className="flex list-disc flex-col gap-1 pl-10">
                    {warnings.map((warning) => (
                      <li key={`${warning.kind}-${warning.message}`}>{warning.message}</li>
                    ))}
                  </ul>
                  <div>
                    <Button size="sm" variant="secondary" loading={pending} onClick={() => void saveAnyway()}>
                      Зберегти все одно
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
            {/* помилка під групою кнопок (пари) не має поля, яке її прочитає, — кажемо її окремо */}
            <p className="sr-only" aria-live="polite">
              {announce}
            </p>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
