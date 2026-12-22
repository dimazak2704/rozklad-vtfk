import { useEffect, useEffectEvent, useState } from 'react';
import { useLocation } from 'react-router';

/** Пауза в наборі, після якої пошук записуємо в адресу (і сітка фільтрується). */
const WRITE_DELAY_MS = 200;

/**
 * Запис історії, на якому роутер стоїть уже зараз: сторінка перемальовується пізніше, на слабкому компʼютері —
 * помітно пізніше. Перший запис документа ключа не має, як і `useLocation().key`; null — роутер у памʼяті (тести).
 */
function entryKey(): string | null {
  const entry = window.history.state as { key?: string } | null;
  return entry && (entry.key ?? 'default');
}

/** Сторінка показує саме той запис історії, на якому стоїть роутер: нових переходів у дорозі немає. */
function isSettled(key: string): boolean {
  const entry = entryKey();
  return entry === null || entry === key;
}

/**
 * Текст поля пошуку, який живе в адресі. Літери лишаються в полі одразу, а адреса (`query`) наздоганяє: значення просто
 * з адреси відставало б від набору й губило літери. Будь-який інший перехід — «Показати всіх», «Назад», інше подання,
 * посилання — ставить у поле пошук нової адреси; лишається тільки набране вже після того, як цей перехід почався.
 */
export function useSearchText(query: string, write: (query: string) => void) {
  const { key } = useLocation();
  const [field, setField] = useState<{ text: string; typedAt: string | null }>({ text: query, typedAt: null });
  const [shownKey, setShownKey] = useState(key);
  if (key !== shownKey && isSettled(key)) {
    setShownKey(key);
    if (field.typedAt !== key) setField({ text: query, typedAt: null });
  }

  const { text } = field;
  const flush = () => {
    // роутер уже пішов далі: запис зі старої сторінки скасував би той перехід. Після нього ефект спрацює знову
    if (text !== query && isSettled(key)) write(text);
  };
  const flushLate = useEffectEvent(flush);
  useEffect(() => {
    if (text === query) return;
    const timer = setTimeout(() => flushLate(), WRITE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, query, key]);

  return {
    text,
    type: (next: string) => setField({ text: next, typedAt: entryKey() }),
    /** Дописати в адресу без паузи: поле лишають, щоб натиснути щось інше. */
    flush,
  };
}
