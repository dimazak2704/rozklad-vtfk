/**
 * Параметри звіту: поле на кожен параметр з каталогу (`ReportParamDto`). На широкому екрані форма стоїть у
 * рядку звіту (`ParamsForm`), на телефоні — у шторці знизу з кнопкою «Сформувати» над безпечною зоною
 * (`ParamsSheet`). Списки вибору (групи, викладачі, семестри) дає сторінка: у кожної родини звітів вони свої.
 */
import type { FormEvent, ReactNode } from 'react';
import type { ReportCatalogEntryDto, ReportParamDto, ReportParamType, ReportParamValues } from '@/api/reports';
import { Button, Combobox, Drawer, DrawerContent, Field, Input, type ComboboxOption } from '@/components/ui';

export interface ParamPicker {
  options: readonly ComboboxOption[];
  loading?: boolean;
}

/** Варіанти для параметрів-посилань (GROUP, TEACHER, STUDENT, SEMESTER). */
export type ParamPickers = Partial<Record<ReportParamType, ParamPicker>>;

const PLACEHOLDER: Partial<Record<ReportParamType, string>> = {
  GROUP: 'Оберіть групу',
  TEACHER: 'Оберіть викладача',
  STUDENT: 'Оберіть студента',
  SEMESTER: 'Оберіть семестр',
};

const SEARCH_PLACEHOLDER: Partial<Record<ReportParamType, string>> = {
  GROUP: 'Код: 4КІ1 або 4ki1',
  TEACHER: 'Прізвище',
  STUDENT: 'Прізвище',
};

/** Що станеться з порожнім необовʼязковим полем — кажемо лише там, де це не очевидно. */
const EMPTY_HINT: Partial<Record<ReportParamType, string>> = {
  DATE: 'Порожнє поле — станом на сьогодні.',
  MONTH: 'Порожнє поле — поточний місяць.',
};

interface ParamFieldProps {
  param: ReportParamDto;
  value: string;
  error?: string;
  picker?: ParamPicker;
  idPrefix: string;
  onChange: (value: string) => void;
}

function ParamField({ param, value, error, picker, idPrefix, onChange }: ParamFieldProps) {
  const id = `${idPrefix}-${param.name}`;
  const hint = param.required ? undefined : EMPTY_HINT[param.type];
  let control: ReactNode;
  switch (param.type) {
    case 'DATE':
    case 'MONTH':
      control = <Input id={id} type={param.type === 'DATE' ? 'date' : 'month'} value={value} onChange={(event) => onChange(event.target.value)} />;
      break;
    case 'TEXT':
      control = <Input id={id} value={value} maxLength={200} onChange={(event) => onChange(event.target.value)} />;
      break;
    case 'GROUP':
    case 'TEACHER':
    case 'STUDENT':
    case 'SEMESTER':
      control = (
        <Combobox
          id={id}
          value={value || null}
          onValueChange={(next) => onChange(next ?? '')}
          options={picker?.options ?? []}
          loading={picker?.loading}
          placeholder={PLACEHOLDER[param.type]}
          searchPlaceholder={SEARCH_PLACEHOLDER[param.type]}
          emptyText="Нічого не знайдено"
          clearable={!param.required}
        />
      );
  }
  return (
    <Field id={id} label={param.label} required={param.required} hint={hint} error={error}>
      {control}
    </Field>
  );
}

export interface ParamsFormProps {
  entry: Pick<ReportCatalogEntryDto, 'params'>;
  values: ReportParamValues;
  onChange: (values: ReportParamValues) => void;
  errors?: Record<string, string>;
  pickers?: ParamPickers;
  /** Унікальний префікс id полів (форма в рядку й у шторці можуть бути на сторінці одночасно). */
  idPrefix: string;
}

/** Лише поля, без кнопок: їх ставить той, хто вбудовує форму. */
export function ParamsForm({ entry, values, onChange, errors = {}, pickers = {}, idPrefix }: ParamsFormProps) {
  if (entry.params.length === 0) {
    return <p className="text-ui text-secondary">Цей документ не має параметрів.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      {entry.params.map((param) => (
        <ParamField
          key={param.name}
          param={param}
          idPrefix={idPrefix}
          value={values[param.name] ?? ''}
          error={errors[param.name]}
          picker={pickers[param.type]}
          onChange={(value) => onChange({ ...values, [param.name]: value })}
        />
      ))}
    </div>
  );
}

export interface ParamsPanelProps extends ParamsFormProps {
  onSubmit: () => void;
  submitting?: boolean;
  submitLabel?: string;
  /**
   * Вага «Сформувати» в рядку: основна, доки документа немає чи він застарів; коли поруч уже є «Завантажити»,
   * основною стає вона, а «Сформувати» — другорядна. У шторці телефона кнопка завжди основна: вона там одна.
   */
  submitVariant?: 'primary' | 'secondary';
}

/** Форма в рядку звіту (планшет і десктоп): поля й одна кнопка «Сформувати» під ними. */
export function ParamsPanel({ onSubmit, submitting = false, submitLabel = 'Сформувати', submitVariant = 'primary', ...form }: ParamsPanelProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <ParamsForm {...form} />
      <div>
        <Button type="submit" variant={submitVariant} loading={submitting} loadingLabel="Формуємо документ">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export interface ParamsSheetProps extends ParamsPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
}

/** Шторка параметрів на телефоні: заголовок — назва звіту, кнопка «Сформувати» внизу. */
export function ParamsSheet({
  open,
  onOpenChange,
  title,
  onSubmit,
  submitting = false,
  submitLabel = 'Сформувати',
  submitVariant: _inlineOnly,
  ...form
}: ParamsSheetProps) {
  const formId = `${form.idPrefix}-form`;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        title={title}
        footer={
          <Button type="submit" variant="primary" form={formId} loading={submitting} loadingLabel="Формуємо документ" className="w-full">
            {submitLabel}
          </Button>
        }
      >
        <form id={formId} noValidate onSubmit={submit}>
          <ParamsForm {...form} />
        </form>
      </DrawerContent>
    </Drawer>
  );
}
