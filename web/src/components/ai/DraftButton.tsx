import { PenLine } from 'lucide-react';
import { useId, useState } from 'react';
import { useAssistMode } from '@/api/assist';
import {
  DRAFT_CONTEXT_MAX,
  DRAFT_DISCIPLINE_MAX,
  DRAFT_KIND_LABEL,
  DRAFT_TONE_LABEL,
  useDraftText,
  type DraftDto,
  type DraftKind,
  type DraftTone,
} from '@/api/ask';
import { Button, Field, SegmentedControl, Select, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { AiSuggestionPanel } from './AiSuggestionPanel';

export interface DraftButtonProps {
  /** Що написати: коментар до оцінки, повідомлення батькам, оголошення групі, повідомлення студентові. */
  kind: DraftKind;
  /** Факти, з яких почати (наприклад, оцінка й тема): людина може дописати їх перед запитом. */
  context?: string;
  /** Група, про яку текст. Адміністраторові без `studentId` обовʼязкова (інакше core відповість 400). */
  groupId?: string | null;
  /** Студент, до якого звертається текст: core підставить імʼя вже після ШІ. */
  studentId?: string | null;
  /** Назва дисципліни, коли вона важлива. */
  discipline?: string | null;
  /** Вставити обраний варіант туди, де людина пише (коментар, нотатка). */
  onInsert: (text: string) => void;
  /** Підпис кнопки; типово «Чернетка з ШІ». */
  label?: string;
  insertLabel?: string;
  className?: string;
}

const TONES = Object.keys(DRAFT_TONE_LABEL) as DraftTone[];

/**
 * Чернетка тексту з ШІ поруч із полем, де людина пише (A-03). Тиха кнопка відкриває блок на місці, без
 * діалогу — тож працює і всередині діалогу коментаря, і в картці студента на телефоні: що написати своїми словами,
 * тон і «Написати чернетку». Імена студентів до ШІ не йдуть: core замінює їх позначками й повертає вже в готовий
 * текст. Варіантів до трьох; «Вставити» віддає обраний у поле — далі людина править його сама.
 *
 * Коли ціль `TEXT_DRAFT` вимкнено (чи режим ще невідомий), кнопки немає: правил для чернеток немає, обіцяти нічого.
 */
export function DraftButton({
  kind,
  context = '',
  groupId = null,
  studentId = null,
  discipline = null,
  onInsert,
  label = 'Чернетка з ШІ',
  insertLabel = 'Вставити',
  className,
}: DraftButtonProps) {
  const mode = useAssistMode('TEXT_DRAFT');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (mode === undefined || mode === 'OFF') return null;

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div>
        <Button variant="ghost" size="sm" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((v) => !v)} className="-ms-3">
          <PenLine aria-hidden="true" className="size-4" />
          {label}
        </Button>
      </div>
      {open ? (
        <DraftPanel
          id={panelId}
          kind={kind}
          initialContext={context}
          groupId={groupId}
          studentId={studentId}
          discipline={discipline}
          insertLabel={insertLabel}
          onInsert={(text) => {
            onInsert(text);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

interface DraftPanelProps {
  id: string;
  kind: DraftKind;
  initialContext: string;
  groupId: string | null;
  studentId: string | null;
  discipline: string | null;
  insertLabel: string;
  onInsert: (text: string) => void;
  onClose: () => void;
}

function DraftPanel({ id, kind, initialContext, groupId, studentId, discipline, insertLabel, onInsert, onClose }: DraftPanelProps) {
  const [context, setContext] = useState(initialContext);
  const [tone, setTone] = useState<DraftTone>('NEUTRAL');
  const [picked, setPicked] = useState(0);
  const draft = useDraftText();
  const trimmed = context.trim();
  const tooLong = trimmed.length > DRAFT_CONTEXT_MAX;
  const contextError = tooLong ? `Не більше ${DRAFT_CONTEXT_MAX} символів.` : (fieldError(draft.error, 'context') ?? null);

  const request = () => {
    if (!trimmed || tooLong) return;
    setPicked(0);
    draft.mutate({
      kind,
      tone,
      context: trimmed,
      groupId,
      studentId,
      discipline: discipline ? discipline.slice(0, DRAFT_DISCIPLINE_MAX) : null,
    });
  };

  const variants = draft.data ? variantsOf(draft.data) : [];
  const state = draft.isPending ? 'loading' : draft.isError ? 'error' : draft.data ? 'ready' : 'idle';
  const current = variants[Math.min(picked, variants.length - 1)] ?? '';

  return (
    <div id={id} role="group" aria-label={DRAFT_KIND_LABEL[kind]} className="flex min-w-0 flex-col gap-3">
      <Field label="Про що написати" hint={trimmed ? undefined : 'Факти своїми словами: що сталося і чого чекаєте.'} error={contextError}>
        <Textarea value={context} onChange={(event) => setContext(event.target.value)} rows={3} disabled={draft.isPending} />
      </Field>
      <Field label="Тон">
        <Select<DraftTone> value={tone} onValueChange={setTone} options={TONES.map((value) => ({ value, label: DRAFT_TONE_LABEL[value] }))} disabled={draft.isPending} />
      </Field>
      <AiSuggestionPanel
        purpose="TEXT_DRAFT"
        mode={draft.data?.source}
        title={DRAFT_KIND_LABEL[kind]}
        state={state}
        error={draft.error}
        onRequest={trimmed && !tooLong ? request : undefined}
        requestLabel="Написати чернетку"
        onAccept={current ? () => onInsert(current) : undefined}
        acceptLabel={insertLabel}
        onDismiss={onClose}
        dismissLabel="Закрити"
      >
        {variants.length > 1 ? (
          <SegmentedControl<string>
            size="sm"
            aria-label="Варіант чернетки"
            value={String(picked)}
            onValueChange={(value) => setPicked(Number(value))}
            options={variants.map((_, index) => ({ value: String(index), label: `Варіант ${index + 1}` }))}
            className="mb-3 max-w-full"
          />
        ) : null}
        <p data-draft-text="" className="whitespace-pre-wrap text-pretty">
          {current}
        </p>
      </AiSuggestionPanel>
    </div>
  );
}

/** Основна чернетка й до двох інших — без порожніх і повторів. */
function variantsOf(dto: DraftDto): string[] {
  const all = [dto.draft, ...dto.alternatives].map((text) => text.trim()).filter(Boolean);
  return [...new Set(all)].slice(0, 3);
}

function fieldError(error: unknown, field: string): string | undefined {
  if (typeof error !== 'object' || error === null || !('errors' in error)) return undefined;
  const errors = (error as { errors?: Array<{ field: string; message: string }> }).errors ?? [];
  return errors.find((e) => e.field === field)?.message;
}
