/** Параметр адреси зі сторінкою списку (з нуля, як у таблицях довідників). */
export const IMPORT_PAGE_PARAM = 'page';

/** Сторінка списку з адреси: `?page=1` — друга; сміття й відʼємні — перша. */
export function importListPage(params: URLSearchParams): number {
  const raw = Number(params.get(IMPORT_PAGE_PARAM) ?? 0);
  return Number.isInteger(raw) && raw > 0 ? raw : 0;
}
