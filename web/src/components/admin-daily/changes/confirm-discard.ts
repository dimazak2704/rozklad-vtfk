import { confirm } from '@/stores/confirm';

/** Питання перед закриттям форми, у якій щось введено: Esc, хрестик і тап поза вікном не гублять цього мовчки. */
export function confirmDiscard(formTitle: string): Promise<boolean> {
  return confirm({
    title: 'Закрити без збереження?',
    description: `Введене у формі «${formTitle}» буде втрачено.`,
    confirmLabel: 'Закрити',
    cancelLabel: 'Повернутися до форми',
    tone: 'danger',
  });
}
