/**
 * Константи допомоги ШІ без залежностей (без API-клієнта): їх імпортують і `api/assist.ts`, і мок-API.
 */

/** Цілі допомоги ШІ (core `AssistPurpose`, importer `AiPurpose` assist-цілі) у порядку core. */
export const ASSIST_PURPOSES = [
  'STUDENT_LIST_LAYOUT',
  'PROGRAM_TOPICS',
  'SHEETS_COLUMN_ALIGN',
  'REPORT_INTENT',
  'NL_QUERY',
  'GROUP_SUMMARY',
  'TEXT_DRAFT',
  'PED_COUNCIL_NARRATIVE',
] as const;

export type AssistPurpose = (typeof ASSIST_PURPOSES)[number];

/** 409 конкурентної зміни перемикачів (core `AdminAssistPurposeController`). */
export const ASSIST_PURPOSES_CHANGED = 'ASSIST_PURPOSES_CHANGED';
