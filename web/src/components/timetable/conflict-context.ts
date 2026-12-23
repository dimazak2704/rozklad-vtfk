import { createContext } from 'react';
import type { TimetableConflict } from '@/api/timetable';
import type { ConflictSummary } from './model/conflicts';

/** Share one description between the conflict list, hovered cell and selected lesson. */
export const ConflictSummaries = createContext<ReadonlyMap<TimetableConflict, ConflictSummary>>(new Map());
