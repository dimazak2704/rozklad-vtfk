import { ArrowUp } from 'lucide-react';
import type { ConversionBand, LimitBase, LimitRounding, RatingConversion, RatingScheme } from '@/api/rating';
import { Checkbox, Field, IconButton, NumberInput, RadioGroup, Section, SegmentedControl, Select, Switch } from '@/components/ui';
import { countLabel } from '@/lib/labels';
import { div, formatDecimal, mul, parseDecimal } from './decimal';
import {
  ALL_FUNDINGS,
  BASE_LABEL,
  CREDIT_LABEL,
  FUNDING_LABEL,
  NOT_CERTIFIED_LABEL,
  ROUNDING_LABEL,
  TIE_BREAK_LABEL,
} from './labels';
import { places, reachableTotal } from './calculator';
import { fieldNumber, numberOrNaN, raiseTieBreak, tieBreakRows, toggleTieBreak, type SchemeErrors } from './scheme-draft';

/** The vision's college: 44 regional-order students give 17 places, 4 of them special. */
const EXAMPLE_STUDENTS = 44;
const PLACE_FORMS = ['місце', 'місця', 'місць'] as const;

export interface SchemeFormProps {
  draft: RatingScheme;
  onChange: (next: RatingScheme) => void;
  errors: SchemeErrors;
  conversion: RatingConversion;
  disabled?: boolean;
}

/**
 * The rating formula as a form, grouped the way the college explains it: points, what counts, who takes part, the
 * scholarship limits, equal scores. Every field shows its problem as the admin types (the server's sentence).
 */
export function SchemeForm({ draft, onChange, errors, conversion, disabled = false }: SchemeFormProps) {
  const set = (patch: Partial<RatingScheme>) => onChange({ ...draft, ...patch });
  const setAdmission = (patch: Partial<RatingScheme['admission']>) => set({ admission: { ...draft.admission, ...patch } });
  const setLimits = (patch: Partial<RatingScheme['limits']>) => set({ limits: { ...draft.limits, ...patch } });

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <Section title="Бали" headingLevel={3}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Успішність, до" error={errors.academicMax} disabled={disabled}>
            <NumberInput value={fieldNumber(draft.academicMax)} onValueChange={(v) => set({ academicMax: numberOrNaN(v) })} precision={2} />
          </Field>
          <Field label="Додаткові, до" error={errors.extraCap} disabled={disabled}>
            <NumberInput value={fieldNumber(draft.extraCap)} onValueChange={(v) => set({ extraCap: numberOrNaN(v) })} precision={2} />
          </Field>
          <Field label="Рейтинговий бал, до" error={errors.totalCap} disabled={disabled}>
            <NumberInput value={fieldNumber(draft.totalCap)} onValueChange={(v) => set({ totalCap: numberOrNaN(v) })} precision={2} />
          </Field>
        </div>
        <ShareLine draft={draft} errors={errors} />
      </Section>

      <Section title="Як рахувати" headingLevel={3}>
        <div className="flex flex-col gap-5">
          <RadioGroup
            legend="Дисципліна з «на»"
            value={draft.notCertified}
            onValueChange={(notCertified) => set({ notCertified })}
            options={(['ZERO', 'EXCLUDE'] as const).map((value) => ({ value, label: NOT_CERTIFIED_LABEL[value] }))}
            disabled={disabled}
          />
          <RadioGroup
            legend="Заліки"
            value={draft.credit}
            onValueChange={(credit) => set({ credit })}
            options={(['EXCLUDE', 'AS_MAX'] as const).map((value) => ({ value, label: CREDIT_LABEL[value] }))}
            disabled={disabled}
          />
        </div>
      </Section>

      <Section title="Хто бере участь" headingLevel={3}>
        <fieldset className="flex flex-col gap-2" aria-describedby={errors['admission.fundings'] ? 'rating-fundings-error' : undefined}>
          <legend className="mb-1 text-caption font-[650] text-primary">Фінансування</legend>
          {ALL_FUNDINGS.map((funding) => (
            <Checkbox
              key={funding}
              label={FUNDING_LABEL[funding]}
              checked={draft.admission.fundings.includes(funding)}
              disabled={disabled}
              onCheckedChange={(checked) =>
                setAdmission({
                  fundings: checked === true ? [...draft.admission.fundings.filter((f) => f !== funding), funding] : draft.admission.fundings.filter((f) => f !== funding),
                })
              }
            />
          ))}
          {errors['admission.fundings'] ? (
            <p id="rating-fundings-error" className="text-caption text-danger">
              {errors['admission.fundings']}
            </p>
          ) : null}
        </fieldset>
        <ul className="mt-3 flex flex-col divide-y divide-[var(--border-color-separator)]">
          <li>
            <Switch
              className="py-3"
              labelPosition="start"
              label="Не допускати з «на»"
              checked={draft.admission.excludeNotCertified}
              disabled={disabled}
              onCheckedChange={(excludeNotCertified) => setAdmission({ excludeNotCertified })}
            />
          </li>
          <li>
            <Switch
              className="py-3"
              labelPosition="start"
              label="Не допускати з двійкою або «нз»"
              checked={draft.admission.excludeUnsatisfactory}
              disabled={disabled}
              onCheckedChange={(excludeUnsatisfactory) => setAdmission({ excludeUnsatisfactory })}
            />
          </li>
          <li>
            <Switch
              className="py-3"
              labelPosition="start"
              label="Не допускати, поки не всі оцінки виставлені"
              checked={draft.admission.excludeMissing}
              disabled={disabled}
              onCheckedChange={(excludeMissing) => setAdmission({ excludeMissing })}
            />
          </li>
        </ul>
      </Section>

      <Section title="Стипендія" headingLevel={3}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Стипендію отримують, %" error={errors['limits.scholarshipPercent']} disabled={disabled}>
            <NumberInput
              value={fieldNumber(draft.limits.scholarshipPercent)}
              onValueChange={(v) => setLimits({ scholarshipPercent: numberOrNaN(v) })}
              precision={2}
            />
          </Field>
          <Field label="За особливі успіхи, %" error={errors['limits.specialPercent']} disabled={disabled}>
            <NumberInput value={fieldNumber(draft.limits.specialPercent)} onValueChange={(v) => setLimits({ specialPercent: numberOrNaN(v) })} precision={2} />
          </Field>
          <Field label="Кількість місць округлюється" error={errors['limits.rounding']} disabled={disabled}>
            <Select<LimitRounding>
              value={draft.limits.rounding}
              onValueChange={(rounding) => setLimits({ rounding })}
              options={(['FLOOR', 'HALF_UP', 'CEIL'] as const).map((value) => ({ value, label: ROUNDING_LABEL[value] }))}
              disabled={disabled}
            />
          </Field>
          <BaseField value={draft.limits.base} onChange={(base) => setLimits({ base })} disabled={disabled} />
        </div>
        <Switch
          className="mt-3 py-3"
          labelPosition="start"
          label="Особливі успіхи входять у загальний ліміт"
          checked={draft.limits.specialInsideScholarship}
          disabled={disabled}
          onCheckedChange={(specialInsideScholarship) => setLimits({ specialInsideScholarship })}
        />
        <PlacesLine draft={draft} errors={errors} />
      </Section>

      <Section title="Рівні бали" headingLevel={3}>
        <TieBreakList draft={draft} onChange={(tieBreak) => set({ tieBreak })} disabled={disabled} error={errors.tieBreak} />
        <Field label="Знаків після коми у списках" error={errors.decimals} disabled={disabled} className="mt-5 max-w-56">
          <NumberInput value={fieldNumber(draft.decimals)} onValueChange={(v) => set({ decimals: numberOrNaN(v) })} min={0} max={4} />
        </Field>
      </Section>

      <ConversionTables conversion={conversion} />
    </div>
  );
}

function BaseField({ value, onChange, disabled }: { value: LimitBase; onChange: (value: LimitBase) => void; disabled: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-caption font-[650] text-primary">
        Місця рахуються
      </span>
      <SegmentedControl<LimitBase>
        aria-label="Місця рахуються"
        value={value}
        onValueChange={onChange}
        options={(['ELIGIBLE', 'ADMITTED'] as const).map((v) => ({ value: v, label: BASE_LABEL[v], disabled }))}
        stretch
      />
    </div>
  );
}

/** «Успішність — 90 % найвищого бала» under the points, or nothing while the points have a problem. */
function ShareLine({ draft, errors }: { draft: RatingScheme; errors: SchemeErrors }) {
  if (errors.academicMax || errors.extraCap || errors.totalCap) return null;
  const academic = parseDecimal(draft.academicMax);
  const reachable = reachableTotal(academic, parseDecimal(draft.extraCap), parseDecimal(draft.totalCap));
  const share = formatDecimal(div(mul(academic, parseDecimal(100)), reachable), 1);
  return (
    <p className="mt-3 text-caption text-secondary text-pretty" aria-live="polite">
      Найвищий бал — {formatDecimal(reachable)}, з них успішність дає {share}% (потрібно щонайменше 90%).
    </p>
  );
}

/** The limits on the vision's example: «На 44 бюджетників — 17 місць, з них 4 за особливі успіхи.» */
function PlacesLine({ draft, errors }: { draft: RatingScheme; errors: SchemeErrors }) {
  if (errors['limits.scholarshipPercent'] || errors['limits.specialPercent'] || errors['limits.rounding']) return null;
  const { scholarshipPercent, specialPercent, rounding, specialInsideScholarship } = draft.limits;
  const scholarship = places(EXAMPLE_STUDENTS, scholarshipPercent, rounding);
  const special = places(EXAMPLE_STUDENTS, specialPercent, rounding);
  const sentence = specialInsideScholarship
    ? `Наприклад, на ${EXAMPLE_STUDENTS} студентів — ${countLabel(scholarship, PLACE_FORMS)} зі стипендією, з них ${Math.min(special, scholarship)} за особливі успіхи.`
    : `Наприклад, на ${EXAMPLE_STUDENTS} студентів — ${countLabel(scholarship, PLACE_FORMS)} зі стипендією і ще ${special} за особливі успіхи.`;
  return (
    <p className="mt-1 text-caption text-secondary text-pretty" aria-live="polite">
      {sentence}
    </p>
  );
}

function TieBreakList({
  draft,
  onChange,
  disabled,
  error,
}: {
  draft: RatingScheme;
  onChange: (next: RatingScheme['tieBreak']) => void;
  disabled: boolean;
  error: string | undefined;
}) {
  const rows = tieBreakRows(draft.tieBreak);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-caption text-secondary text-pretty">Коли рейтингові бали рівні, вище стоїть той, у кого:</p>
      <ol className="flex flex-col">
        {rows.map(({ rule, active }, index) => (
          <li key={rule} className="flex min-h-11 items-center gap-2">
            <Checkbox
              className="flex-1"
              label={TIE_BREAK_LABEL[rule]}
              checked={active}
              disabled={disabled}
              onCheckedChange={(checked) => onChange(toggleTieBreak(draft.tieBreak, rule, checked === true))}
            />
            {active && index > 0 ? (
              <IconButton
                label="Перевіряти раніше"
                icon={<ArrowUp aria-hidden="true" className="size-4" />}
                disabled={disabled}
                onClick={() => onChange(raiseTieBreak(draft.tieBreak, rule))}
              />
            ) : null}
          </li>
        ))}
      </ol>
      {error ? <p className="text-caption text-danger">{error}</p> : null}
    </div>
  );
}

function BandsTable({ caption, bands, scaleWord }: { caption: string; bands: readonly ConversionBand[]; scaleWord: string }) {
  return (
    <table className="w-full max-w-xs text-ui">
      <caption className="mb-1 text-start text-caption font-[650] text-primary">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{scaleWord}</th>
          <th scope="col">5-бальна</th>
        </tr>
      </thead>
      <tbody>
        {bands.map((band) => (
          <tr key={band.from} className="border-b border-separator last:border-b-0">
            <td className="py-1.5 figures text-secondary">
              {band.from}–{band.to}
            </td>
            <td className="py-1.5 text-end figures text-primary">{band.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The journal's conversion table, read only: it is a journal setting the formula applies first. */
function ConversionTables({ conversion }: { conversion: RatingConversion }) {
  return (
    <details className="group rounded-control border border-separator px-4 py-3">
      <summary className="cursor-pointer text-ui font-[650] text-primary marker:text-secondary">Як 12- і 100-бальні оцінки стають 5-бальними</summary>
      <div className="mt-3 flex flex-col gap-4">
        <div className="grid gap-6 sm:grid-cols-2">
          <BandsTable caption="12-бальна шкала" bands={conversion.twelve} scaleWord="12-бальна" />
          <BandsTable caption="100-бальна шкала" bands={conversion.hundred} scaleWord="100-бальна" />
        </div>
        <p className="text-caption text-secondary">Таблицю змінюють у налаштуваннях журналу.</p>
      </div>
    </details>
  );
}
