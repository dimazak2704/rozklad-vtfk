import { SegmentedControl, Select } from '@/components/ui';
import type { ControlPeriodSpan } from './control-period';

/** Значення «увесь семестр» у фільтрі (у адресі — без `?range=`). */
export const WHOLE_SEMESTER = 'all';

/** До скількох періодів фільтр — перемикач; більше — список, щоб не розпирати панель на телефоні. */
const SEGMENTED_MAX = 3;

export interface ControlPeriodRangeProps {
  spans: readonly ControlPeriodSpan[];
  /** id вибраного періоду; null — увесь семестр. */
  value: string | null;
  onChange: (id: string | null) => void;
}

/**
 * Фільтр сітки за контрольним періодом (ROADMAP 1-1b): «Семестр / КП1 / КП2». Обраний період лишає в сітці
 * стовпці свого проміжку й сам стовпець КП; інші КП і пари поза періодом ховаються.
 */
export function ControlPeriodRange({ spans, value, onChange }: ControlPeriodRangeProps) {
  if (spans.length === 0) return null;
  const options = [{ value: WHOLE_SEMESTER, label: 'Семестр' }, ...spans.map((span) => ({ value: span.id, label: span.label }))];
  const select = (next: string) => onChange(next === WHOLE_SEMESTER ? null : next);
  if (spans.length <= SEGMENTED_MAX) {
    return <SegmentedControl aria-label="Період журналу" size="sm" value={value ?? WHOLE_SEMESTER} onValueChange={select} options={options} />;
  }
  return <Select aria-label="Період журналу" size="sm" value={value ?? WHOLE_SEMESTER} onValueChange={select} options={options} className="w-32" />;
}
