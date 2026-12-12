import { useEffect, useEffectEvent, useId, useState } from 'react';
import { ApiError, errorMessage } from '@/api/errors';
import { TOPIC_LIMITS, useImportTopics, type TopicImportMode, type TopicImportResultDto, type TopicPlanDto } from '@/api/topics';
import { Button, Dialog, DialogContent, Field, LoadingRegion, notify, RadioGroup, SkeletonText, Textarea } from '@/components/ui';
import { plural } from '@/lib/labels';
import { hoursLabel, TOPIC_KIND_LABEL } from './topic-model';
import type { WithReason } from './useReasonGate';

export type TopicImportSource = 'paste' | 'program';

export interface TopicImportDialogProps {
  source: TopicImportSource;
  plan: TopicPlanDto;
  withReason: WithReason;
  onClose: () => void;
}

const topicsLabel = (count: number) => `${count} ${plural(count, ['тему', 'теми', 'тем'])}`;

const PASTE_EXAMPLE = 'Розділ 1. Основи\nТема 1. Вступ до дисципліни — 2 год\nТема 2. Основні поняття — 4 год';

/**
 * Нові теми з тексту тематичного плану («Вставити з тематичного плану») або з програми дисципліни («Імпортувати з
 * програми»). Спершу сервер показує, що прочитав (dryRun нічого не змінює), і лише потім записує — тими самими
 * рядками й режимом. Режим: додати в кінець плану чи замінити план.
 */
export function TopicImportDialog({ source, plan, withReason, onClose }: TopicImportDialogProps) {
  const formId = useId();
  const importTopics = useImportTopics(plan.gradebookId);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<TopicImportMode>(source === 'paste' && plan.items.length > 0 ? 'APPEND' : 'REPLACE');
  const [preview, setPreview] = useState<TopicImportResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);

  const body = () => (source === 'paste' ? { version: plan.version, text, mode } : { version: plan.version, mode });

  const run = (dryRun: boolean, reason: string | null) => {
    setError(null);
    setTextError(null);
    const variables =
      source === 'paste'
        ? ({ source, dryRun, body: { ...(body() as { version: number; text: string; mode: TopicImportMode }), reason } } as const)
        : ({ source, dryRun, body: { ...body(), reason } } as const);
    importTopics.mutate(variables, {
      onSuccess: (result) => {
        if (dryRun) {
          setPreview(result);
          return;
        }
        notify.success(
          result.mode === 'REPLACE' ? `План замінено: ${topicsLabel(result.rows.length)}` : `Додано ${topicsLabel(result.rows.length)} в кінець плану`,
        );
        onClose();
      },
      onError: (failure) => {
        if (failure instanceof ApiError && failure.isConflict) {
          setError('План тем щойно змінив хтось інший. Закрийте вікно — сторінка покаже свіжий план — і спробуйте ще раз.');
          return;
        }
        const field = failure instanceof ApiError ? failure.errors.find((e) => e.field === 'text') : undefined;
        if (field) setTextError(field.message);
        else setError(errorMessage(failure));
      },
    });
  };

  // програма: що скопіюється, показуємо одразу (тексту вводити не треба); режим змінює, скільки тем стане в плані
  const startProgramPreview = useEffectEvent(() => withReason((reason) => run(true, reason)));
  useEffect(() => {
    if (source === 'program') startProgramPreview();
  }, [source, mode]);

  const changeMode = (next: TopicImportMode) => {
    setMode(next);
    // попередній перегляд залежить від режиму (скільки тем стане в плані) — перечитати
    if (preview) setPreview(null);
  };

  const step: 'input' | 'preview' = source === 'program' || preview ? 'preview' : 'input';
  const count = preview?.rows.length ?? 0;
  const title = source === 'paste' ? 'Вставити з тематичного плану' : 'Імпортувати з програми';

  const footer =
    step === 'input' ? (
      <>
        <Button variant="secondary" onClick={onClose}>
          Скасувати
        </Button>
        <Button type="submit" form={formId} variant="primary" loading={importTopics.isPending} disabled={text.trim() === ''}>
          Переглянути
        </Button>
      </>
    ) : (
      <>
        <Button variant="secondary" onClick={source === 'paste' ? () => setPreview(null) : onClose}>
          {source === 'paste' ? 'Змінити текст' : 'Скасувати'}
        </Button>
        <Button variant="primary" loading={importTopics.isPending && preview !== null} disabled={count === 0 || !preview} onClick={() => withReason((reason) => run(false, reason))}>
          {mode === 'REPLACE' ? `Замінити план: ${topicsLabel(count)}` : `Додати ${topicsLabel(count)}`}
        </Button>
      </>
    );

  return (
    <Dialog open onOpenChange={(open) => (open || importTopics.isPending ? undefined : onClose())}>
      <DialogContent size="md" title={title} footer={footer}>
        <div className="flex flex-col gap-4">
          {plan.items.length > 0 ? (
            <RadioGroup<TopicImportMode>
              legend="Куди поставити теми"
              orientation="horizontal"
              value={mode}
              onValueChange={changeMode}
              options={[
                { value: 'APPEND', label: 'Додати в кінець плану' },
                { value: 'REPLACE', label: `Замінити план (${topicsLabel(plan.items.length)})` },
              ]}
            />
          ) : null}

          {step === 'input' ? (
            <form
              id={formId}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (text.trim()) withReason((reason) => run(true, reason));
              }}
            >
              <Field label="Текст із темами" hint="Рядки таблиці з Word чи Excel або «Тема — 4 год» з нового рядка." error={textError}>
                <Textarea
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={8}
                  maxLength={TOPIC_LIMITS.pasteMax}
                  placeholder={PASTE_EXAMPLE}
                  autoFocus
                  className="font-sans"
                />
              </Field>
            </form>
          ) : !preview ? (
            error ? null : (
              <LoadingRegion label="Читаємо теми…">
                <SkeletonText lines={5} />
              </LoadingRegion>
            )
          ) : (
            <ImportPreview result={preview} />
          )}

          {error ? (
            <p role="alert" className="text-ui text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Що прочитали: теми з розділами, вид і години; вгадані години й зауваги — словом, біля рядка. */
function ImportPreview({ result }: { result: TopicImportResultDto }) {
  if (result.rows.length === 0) {
    return <p className="text-ui text-secondary">У тексті не знайшли жодної теми. Перевірте, що кожна тема — з нового рядка.</p>;
  }
  const notes = new Map<number, string[]>();
  for (const warning of result.warnings) if (warning.line > 0) notes.set(warning.line, [...(notes.get(warning.line) ?? []), warning.message]);
  const general = result.warnings.filter((w) => w.line <= 0 || !result.rows.some((r) => r.line === w.line));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ui text-primary">
        Знайшли <span className="font-[650]">{topicsLabel(result.rows.length)}</span>
        {result.warnings.length > 0 ? `, ${result.warnings.length} ${plural(result.warnings.length, ['зауваження', 'зауваження', 'зауважень'])}` : ''}.
      </p>
      <ol aria-label="Теми, які додадуться" className="flex max-h-[45dvh] flex-col divide-y divide-separator overflow-y-auto rounded-popover border border-default">
        {result.rows.map((row, index) => {
          const sectionStarts = row.section && row.section !== result.rows[index - 1]?.section;
          return (
            <li key={`${row.line}-${index}`} className="flex flex-col gap-0.5 px-3 py-2">
              {sectionStarts ? <span className="text-caption font-[650] text-secondary">{row.section}</span> : null}
              <span className="flex items-baseline gap-2">
                <span className="figures w-6 shrink-0 text-end text-caption text-muted">{index + 1}</span>
                <span className="min-w-0 flex-1 text-ui text-primary [overflow-wrap:anywhere]">{row.title}</span>
              </span>
              <span className="ps-8 text-caption text-secondary">
                {TOPIC_KIND_LABEL[row.kind]} · {hoursLabel(row.hours)}
                {row.hoursGuessed && !notes.has(row.line) ? <span className="text-change"> · годин не вказано</span> : null}
              </span>
              {(notes.get(row.line) ?? []).map((note) => (
                <span key={note} className="ps-8 text-caption text-change">
                  {note}
                </span>
              ))}
            </li>
          );
        })}
      </ol>
      {general.length > 0 ? (
        <ul className="flex flex-col gap-1 text-caption text-change">
          {general.map((warning) => (
            <li key={`${warning.line}-${warning.message}`}>
              {warning.line > 0 ? `Рядок ${warning.line}: ` : ''}
              {warning.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
