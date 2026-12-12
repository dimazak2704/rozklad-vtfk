import { Camera, FileText, Paperclip, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CLAIM_LIMITS, EVIDENCE_TYPES, useMyExtraTypes, useSubmitClaim, type ExtraTypeDto } from '@/api/rating';
import type { IsoDate, Uuid } from '@/api/types';
import { Button, Dialog, DialogContent, ErrorState, Field, Input, LoadingRegion, notify, RadioGroup, Skeleton, Textarea } from '@/components/ui';
import { todayInKyiv } from '@/lib/date';
import { claimErrors, evidenceProblem, formatBytes, isImage, withPoints, type ClaimField } from './forecast-model';

interface ClaimWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Step = 'type' | 'details' | 'evidence';
const STEPS: readonly Step[] = ['type', 'details', 'evidence'];
const STEP_TITLE: Record<Step, string> = {
  type: 'За що бали?',
  details: 'Що саме і коли',
  evidence: 'Доказ',
};
const FIELD_STEP: Record<ClaimField, Step> = { typeId: 'type', title: 'details', achievedOn: 'details', evidence: 'evidence' };

interface Draft {
  typeId: Uuid | null;
  title: string;
  achievedOn: IsoDate;
  evidence: File | null;
}

const emptyDraft = (): Draft => ({ typeId: null, title: '', achievedOn: todayInKyiv(), evidence: null });

/**
 * «Подати заявку на бали» in three short steps: the achievement from the college list, what and when, then the
 * evidence — a photo straight from the camera on a phone, or a file. Bottom sheet below 768 px. The server checks
 * everything again; its answer lands on the step it is about.
 */
export function ClaimWizard({ open, onOpenChange }: ClaimWizardProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <WizardBody onDone={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function WizardBody({ onDone }: { onDone: () => void }) {
  const types = useMyExtraTypes();
  const submit = useSubmitClaim();
  const [step, setStep] = useState<Step>('type');
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [errors, setErrors] = useState<Partial<Record<ClaimField, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const type = types.data?.types.find((t) => t.id === draft.typeId) ?? null;
  const index = STEPS.indexOf(step);
  const today = todayInKyiv();

  const patch = (next: Partial<Draft>, field?: ClaimField) => {
    setDraft((current) => ({ ...current, ...next }));
    if (field) setErrors((current) => ({ ...current, [field]: undefined }));
    setFormError(null);
  };

  /** Client checks of one step; `true` when it may go on. */
  const check = (which: Step): boolean => {
    const found: Partial<Record<ClaimField, string>> = {};
    if (which === 'type' && !draft.typeId) found.typeId = 'Оберіть, за що просите бали.';
    if (which === 'details') {
      const title = draft.title.trim();
      if (!title) found.title = 'Опишіть досягнення одним реченням.';
      else if (title.length > CLAIM_LIMITS.title) found.title = `Не більше ${CLAIM_LIMITS.title} символів.`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.achievedOn)) found.achievedOn = 'Вкажіть дату.';
      else if (draft.achievedOn > today) found.achievedOn = 'Дата не може бути в майбутньому.';
    }
    if (which === 'evidence') {
      if (type?.evidenceRequired && !draft.evidence) found.evidence = 'Для цього досягнення потрібне фото або PDF.';
      else if (draft.evidence) {
        const problem = evidenceProblem(draft.evidence);
        if (problem) found.evidence = problem;
      }
    }
    setErrors((current) => ({ ...current, ...found }));
    return Object.keys(found).length === 0;
  };

  const next = () => {
    if (!check(step)) return;
    if (step !== 'evidence') {
      setStep(STEPS[index + 1]!);
      return;
    }
    submit.mutate(
      { typeId: draft.typeId!, title: draft.title, achievedOn: draft.achievedOn, evidence: draft.evidence },
      {
        onSuccess: () => {
          notify.success('Заявку надіслано куратору');
          onDone();
        },
        onError: (error) => {
          const spread = claimErrors(error);
          setErrors(spread.fields);
          setFormError(spread.form);
          const first = (Object.keys(spread.fields) as ClaimField[])[0];
          if (first) setStep(FIELD_STEP[first]);
        },
      },
    );
  };

  const primary = step === 'evidence' ? 'Надіслати заявку' : 'Далі';
  return (
    <DialogContent
      title={STEP_TITLE[step]}
      description={`Крок ${index + 1} з ${STEPS.length}`}
      size="md"
      footer={
        <>
          {index > 0 ? (
            <Button variant="secondary" onClick={() => setStep(STEPS[index - 1]!)} disabled={submit.isPending}>
              Назад
            </Button>
          ) : null}
          <Button variant="primary" onClick={next} loading={submit.isPending} disabled={types.isPending || types.isError}>
            {primary}
          </Button>
        </>
      }
    >
      {types.isPending ? (
        <LoadingRegion label="Завантажуємо перелік досягнень…" className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </LoadingRegion>
      ) : types.isError ? (
        <ErrorState error={types.error} title="Перелік досягнень не завантажено" onRetry={() => void types.refetch()} retrying={types.isFetching} size="sm" />
      ) : types.data.types.length === 0 ? (
        <p className="text-body text-secondary">Коледж ще не склав перелік досягнень, за які дають бали. Зверніться до куратора.</p>
      ) : (
        <div className="flex flex-col gap-4">
          {step === 'type' ? <TypeStep types={types.data.types} value={draft.typeId} error={errors.typeId} onChange={(typeId) => patch({ typeId }, 'typeId')} /> : null}
          {step === 'details' ? (
            <>
              <Field label="Що саме" error={errors.title} required>
                <Textarea
                  value={draft.title}
                  maxLength={CLAIM_LIMITS.title}
                  rows={2}
                  placeholder="Обласна олімпіада з програмування, ІІ місце"
                  onChange={(event) => patch({ title: event.target.value }, 'title')}
                />
              </Field>
              <Field label="Коли" error={errors.achievedOn} required>
                <Input type="date" value={draft.achievedOn} max={today} onChange={(event) => patch({ achievedOn: event.target.value }, 'achievedOn')} />
              </Field>
            </>
          ) : null}
          {step === 'evidence' ? (
            <EvidenceStep
              file={draft.evidence}
              required={type?.evidenceRequired ?? true}
              error={errors.evidence}
              onChange={(evidence) => {
                patch({ evidence }, 'evidence');
                if (evidence) {
                  const problem = evidenceProblem(evidence);
                  if (problem) setErrors((current) => ({ ...current, evidence: problem }));
                }
              }}
            />
          ) : null}
          {formError ? (
            <p role="alert" className="text-ui text-danger">
              {formError}
            </p>
          ) : null}
        </div>
      )}
    </DialogContent>
  );
}

function TypeStep({ types, value, error, onChange }: { types: ExtraTypeDto[]; value: Uuid | null; error?: string; onChange: (id: Uuid) => void }) {
  const errorId = useId();
  return (
    <div className="flex flex-col gap-1" aria-describedby={error ? errorId : undefined}>
      <RadioGroup
        aria-label="Досягнення"
        value={value}
        onValueChange={onChange}
        options={types.map((type) => ({
          value: type.id,
          label: (
            <>
              {type.name} <span className="font-[650] whitespace-nowrap">+{withPoints(type.points)}</span>
            </>
          ),
          description: [type.description, type.evidenceRequired ? 'потрібне фото або PDF' : null].filter(Boolean).join(' · ') || undefined,
        }))}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function EvidenceStep({ file, required, error, onChange }: { file: File | null; required: boolean; error?: string; onChange: (file: File | null) => void }) {
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const errorId = useId();
  // адреса blob: для мініатюри вибраного фото; звільняється, коли файл змінився або крок закрито
  const preview = useMemo(() => (file && isImage(file.type) ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview]);

  const take = (input: HTMLInputElement | null) => {
    const picked = input?.files?.[0] ?? null;
    if (input) input.value = '';
    if (picked) onChange(picked);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-secondary text-pretty">
        {required ? 'Сфотографуйте диплом, грамоту чи сертифікат або додайте PDF до 5 МБ.' : 'Доказ не обовʼязковий, але з ним куратор погодить швидше.'}
      </p>
      {/* приховані поля: камера на телефоні (capture) і звичайний вибір файлу */}
      <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => take(e.currentTarget)} />
      <input
        ref={picker}
        type="file"
        accept={EVIDENCE_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="evidence-file"
        onChange={(e) => take(e.currentTarget)}
      />
      {file ? (
        <div className="flex items-center gap-3 rounded-popover border border-default p-2">
          {preview ? (
            <img src={preview} alt="Вибране фото" className="size-16 shrink-0 rounded-cell object-cover" />
          ) : (
            <span className="flex size-16 shrink-0 items-center justify-center rounded-cell bg-sunken">
              <FileText aria-hidden="true" className="size-5 text-secondary" />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-ui text-primary">{file.name || 'Фото'}</span>
            <span className="figures text-caption text-secondary">{formatBytes(file.size)}</span>
          </span>
          <Button variant="quiet" size="sm" iconStart={<X aria-hidden="true" className="size-4" />} onClick={() => onChange(null)} aria-label="Прибрати файл">
            Прибрати
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row" aria-describedby={error ? errorId : undefined}>
          <Button variant="secondary" className="sm:hidden" iconStart={<Camera aria-hidden="true" className="size-4" />} onClick={() => camera.current?.click()}>
            Сфотографувати
          </Button>
          <Button variant="secondary" iconStart={<Paperclip aria-hidden="true" className="size-4" />} onClick={() => picker.current?.click()}>
            Вибрати файл
          </Button>
        </div>
      )}
      {error ? (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
