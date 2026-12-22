import { useEffect, useState } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';

/**
 * Помилка всієї форми від сервера («Аудиторія «301» уже існує»). Стосується того, що надіслали, тож зникає, щойно
 * людина змінила значення: інакше старе «уже існує» стояло б над новим, правильним.
 */
export function useFormError<T extends FieldValues>(form: Pick<UseFormReturn<T>, 'subscribe'>) {
  const [formError, setFormError] = useState<string | null>(null);
  const { subscribe } = form;
  useEffect(() => subscribe({ formState: { values: true }, callback: () => setFormError(null) }), [subscribe]);
  return [formError, setFormError] as const;
}
