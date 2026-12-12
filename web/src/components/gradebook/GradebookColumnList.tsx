import { PhoneGradebook, type PhoneGradebookProps } from './phone/PhoneGradebook';

export type GradebookColumnListProps = PhoneGradebookProps;

/**
 * Журнал на телефоні (< 768 px): один стовпець за раз або один студент, без горизонтальної прокрутки стиснутої
 * таблиці (DESIGN §11.7, §13). Реалізація — `phone/` (J-09, lane 2-2); ця назва лишається для сторінки журналу.
 * З `writer` оцінки ставляться з телефона; без нього — лише перегляд.
 */
export function GradebookColumnList(props: GradebookColumnListProps) {
  return <PhoneGradebook {...props} />;
}
