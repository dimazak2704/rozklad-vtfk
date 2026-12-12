/**
 * Скільки місць для розділів кабінету є в шапці поруч з «Розклад коледжу», пошуком, дзвіночком, аватаром і (на
 * стенді) годинником: від 1024 px — пʼять, від 1280 px (рядок шапки там уже найширший, 76 rem) — шість. Коли
 * розділів більше, останнє місце займає меню «⋯»: у рядку лишаються основні розділи (`nav.tab: 'primary'`) і
 * відкритий зараз, вільні місця добирають наступні за порядком, решта — у меню, як «Ще» в нижній панелі телефона.
 */
export const HEADER_SLOTS = { lg: 5, xl: 6 } as const;

/** Розділи в рядку й у меню «⋯» для заданої кількості місць (меню займає одне з них). */
export function splitHeaderNav<T extends { id: string; nav: { tab?: string } }>(nav: readonly T[], activeId: string | null | undefined, slots: number) {
  if (nav.length <= slots) return { inline: [...nav], overflow: [] as T[] };
  const pinned = (route: T) => route.nav.tab === 'primary' || route.id === activeId;
  let free = slots - 1 - nav.filter(pinned).length;
  const inline = nav.filter((route) => {
    if (pinned(route)) return true;
    if (free <= 0) return false;
    free -= 1;
    return true;
  });
  return { inline, overflow: nav.filter((route) => !inline.includes(route)) };
}
