const squash = (value: string) => value.toLocaleLowerCase('uk').replace(/[\s.]+/g, '');

/**
 * Чи є в довіднику справжня повна назва. Імпорт розкладу знає лише скорочення, тож у багатьох дисциплін назва — те
 * саме скорочення («ІМД», «Е і ФБ» при «ЕіФБ»): тоді другого рядка й підказки немає, а не повтор того самого.
 */
export function hasFullName(discipline: { shortName: string; name: string }): boolean {
  return discipline.name.trim() !== '' && squash(discipline.name) !== squash(discipline.shortName);
}
