import { useCallback, useRef, useState, type Ref } from 'react';

/** Що сталося з чернеткою під час збереження форми: її не було, додано або вона з помилкою (показано біля поля). */
export type DraftResult = 'none' | 'saved' | 'invalid';

export interface AddDraftHandle {
  /** Зберігає введене, але не додане; з помилкою ставить фокус у поле. */
  commit: () => Promise<DraftResult>;
}

export interface AddDraftProps {
  ref?: Ref<AddDraftHandle>;
  /** Чи є введене, але не додане: форма питає про нього перед закриттям. */
  onDraftChange?: (hasDraft: boolean) => void;
}

/** `ref` для тексту помилки: на телефоні фокус ставить поле впритул до підвалу, і текст під ним лишався б за краєм. */
export function revealError(node: HTMLElement | null) {
  node?.scrollIntoView({ block: 'nearest' });
}

/**
 * Поле «додати» поруч із формою (псевдонім, підгрупа) зберігається окремо від неї. Введене в ньому без «Додати» не
 * губиться: «Зберегти» спершу додає його, а закриття питає, як про будь-яку незбережену зміну.
 */
export function useAddDraft() {
  const ref = useRef<AddDraftHandle>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const commit = useCallback((): Promise<DraftResult> => ref.current?.commit() ?? Promise.resolve('none'), []);
  return { hasDraft, commit, editorProps: { ref, onDraftChange: setHasDraft } };
}
