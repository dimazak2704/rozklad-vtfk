import type { ComponentProps } from 'react';
import { OfflineState as SharedOfflineState } from '@/components/ui';

const NOT_LOADED_DATE =
  'Дані на цю дату ще не завантажені, а без інтернету їх не отримати. Підключіться до мережі — сторінка оновиться сама.';

/** Той самий стан на сторінках одного дня: даних на обрану дату ще немає, а дані іншої дати не показуємо. */
export function OfflineState({ description = NOT_LOADED_DATE, ...props }: ComponentProps<typeof SharedOfflineState>) {
  return <SharedOfflineState description={description} {...props} />;
}
