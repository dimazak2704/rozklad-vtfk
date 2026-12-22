/** Підгрупа групи: читання з адреси та вибір, запамʼятований у цьому браузері. */

/** Підгрупа, яку людина обрала для групи востаннє: `rozklad.subgroup.<id групи>`. */
export const SUBGROUP_STORAGE_PREFIX = 'rozklad.subgroup.';

/** Підгрупа 1..9 або null (уся група). */
export function parseSubgroup(raw: string | null | undefined): number | null {
  if (!raw || !/^[1-9]$/.test(raw)) return null;
  return Number(raw);
}

export function storedSubgroup(groupId: string | undefined): number | null {
  if (!groupId) return null;
  try {
    return parseSubgroup(window.localStorage.getItem(SUBGROUP_STORAGE_PREFIX + groupId));
  } catch {
    return null;
  }
}

export function storeSubgroup(groupId: string | undefined, subgroup: number | null) {
  if (!groupId) return;
  try {
    if (subgroup === null) window.localStorage.removeItem(SUBGROUP_STORAGE_PREFIX + groupId);
    else window.localStorage.setItem(SUBGROUP_STORAGE_PREFIX + groupId, String(subgroup));
  } catch {
    // без сховища вибір живе лише в адресі
  }
}
