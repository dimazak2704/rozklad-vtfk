import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { isIsoDate } from '@/lib/date';

/** Умови пошуку архіву, як їх набрано: межі дат можуть бути ще недописані. */
export interface ArchiveSearch {
  q: string;
  from: string;
  to: string;
  /** Сторінка з нуля. */
  page: number;
}

/** Затримка запису в адресу: поле не чекає на перехід роутера, а кожна літера не стає окремим переходом. */
const URL_DELAY_MS = 250;

const dateOf = (value: string | null) => (isIsoDate(value) ? value : '');

function readSearch(params: URLSearchParams): ArchiveSearch {
  const page = Number(params.get('page') ?? 0);
  return { q: params.get('q') ?? '', from: dateOf(params.get('from')), to: dateOf(params.get('to')), page: Number.isInteger(page) && page > 0 ? page : 0 };
}

/** Записує умови в параметри адреси: лише справжні дати, порожнього не лишає. */
export function applyArchiveSearch(params: URLSearchParams, { q, from, to, page }: ArchiveSearch): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [name, value] of Object.entries({ q, from: dateOf(from), to: dateOf(to), page: page > 0 ? String(page) : '' })) {
    if (value) next.set(name, value);
    else next.delete(name);
  }
  return next;
}

const keyOf = (search: ArchiveSearch) => applyArchiveSearch(new URLSearchParams(), search).toString();

/**
 * Пошук архіву в адресі (`?q=&from=&to=&page=`): переживає перезавантаження й повернення з документа. Історію не
 * засмічуємо — заміна запису. Поля живуть у стані сторінки; адресу змінили ззовні (посилання, «Назад») — переймають її.
 */
export function useArchiveSearch() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(() => readSearch(params));
  const address = keyOf(readSearch(params));
  const [seen, setSeen] = useState(address);
  const [written, setWritten] = useState<string | null>(null);
  if (address !== seen) {
    setSeen(address);
    setWritten(null);
    // власний запис поля не чіпає: за цей час могли дописати ще літеру
    if (address !== written) setSearch(readSearch(params));
  }

  const wanted = keyOf(search);
  /** Уже дописано, а сторінка ще не перемалювалась: другий клік подвійного натискання бачить стару адресу. */
  const flushed = useRef<string | null>(null);
  useEffect(() => {
    flushed.current = null;
    if (wanted === address) return;
    const timer = setTimeout(() => {
      setWritten(wanted);
      setParams((prev) => applyArchiveSearch(prev, search), { replace: true });
    }, URL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wanted, address, search, setParams]);

  return {
    search,
    /** Будь-яка зміна, крім сторінки, повертає на першу сторінку. */
    change: (patch: Partial<ArchiveSearch>) => setSearch((prev) => ({ ...prev, page: 0, ...patch })),
    /** Дописує в адресу те, що ще чекає: документ відкривають раніше, ніж минула затримка, а «Назад» має повернути пошук. */
    flush: () => {
      // вдруге не пишемо: заміна запису стерла б уже відкритий документ, і людина знову опинилася б в архіві
      if (wanted === address || flushed.current === wanted) return;
      flushed.current = wanted;
      setWritten(wanted);
      setParams((prev) => applyArchiveSearch(prev, search), { replace: true });
    },
  };
}
