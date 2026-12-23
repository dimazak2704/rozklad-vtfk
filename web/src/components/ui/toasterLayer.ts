/**
 * Сповіщення стоять поза модальним вікном чи шторкою. Модальний шар Radix вимикає вказівник на всьому,
 * що поза ним, тож дотик до сповіщення над шторкою проходив крізь нього на кнопку під ним, а
 * «Скасувати» у сповіщенні не спрацьовувало. `Toaster` повертає собі вказівник, а `DialogContent` і
 * `DrawerContent` передають сюди `onInteractOutside`: дотик до сповіщення не вважається натиском повз
 * вікно і не закриває його.
 */
export function keepOpenForToasts(event: Event): void {
  if (event.target instanceof Element && event.target.closest('[data-sonner-toaster]')) event.preventDefault();
}
