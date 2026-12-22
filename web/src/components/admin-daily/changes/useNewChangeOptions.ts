import { useMemo } from 'react';
import { useCatalogOptions } from '@/api/catalog';
import type { LoadItem } from '@/api/load';
import type { IsoDate, PublicGroupDto, PublicTeacherDto, TeacherAvailabilityDto, Uuid } from '@/api/types';
import { availabilityLabel } from '../model';
import { useTeacherLabel } from '../useTeacherLabel';
import { useRoomOptions } from './useRoomOptions';

interface OptionsInput {
  open: boolean;
  groupId: Uuid | null;
  groups: readonly PublicGroupDto[] | undefined;
  teachers: readonly PublicTeacherDto[] | undefined;
  load: readonly LoadItem[] | undefined;
  availability: readonly TeacherAvailabilityDto[] | undefined;
  /** Де й коли потрібна аудиторія: день, пари зміни, аудиторія самої пари й пари, з якою її обʼєднують. */
  roomAt: { date: IsoDate | null; pairs: readonly number[]; ownRoomId: Uuid | null; heldRoomId: Uuid | null };
  /** Повертаємо скасовану пару: з якою дисципліною і чия вона за розкладом. */
  returning?: { disciplineId: Uuid | null; ownTeacherId: Uuid | null };
}

/**
 * Хто поверне пару: спершу той, чия вона за розкладом, далі ті, хто веде цю дисципліну, і решта викладачів групи.
 * Усередині — порядок сервера (вільні першими).
 */
function returnRank(item: TeacherAvailabilityDto, disciplineId: Uuid | null, ownTeacherId: Uuid | null): number {
  if (item.teacher.id === ownTeacherId) return 0;
  if (item.relation === 'SAME_DISCIPLINE' || item.groupDisciplines?.some((d) => d.id === disciplineId)) return 1;
  return item.relation === 'GROUP' ? 2 : 3;
}

/** Списки вибору форми «Нова зміна»: групи, дисципліни (спершу дисципліни групи), викладачі й аудиторії. */
export function useNewChangeOptions({ open, groupId, groups, teachers, load, availability, roomAt, returning }: OptionsInput) {
  const name = useTeacherLabel();
  const disciplines = useCatalogOptions('disciplines', {}, { enabled: open });
  const room = useRoomOptions({ enabled: open, ...roomAt });

  const group = useMemo(
    () =>
      (groups ?? []).map((g) => ({
        value: g.id,
        label: g.code,
        keywords: [g.department ?? ''],
      })),
    [groups],
  );
  const discipline = useMemo(() => {
    // спершу дисципліни групи з навантаження — їх і відпрацьовують
    const ofGroup = new Set((load ?? []).filter((item) => item.group.id === groupId).map((item) => item.discipline.id));
    return (disciplines.items ?? [])
      .map((d) => ({
        value: d.id,
        label: d.shortName,
        description: d.name !== d.shortName ? d.name : undefined,
        keywords: [d.name],
      }))
      .sort((a, b) => Number(ofGroup.has(b.value)) - Number(ofGroup.has(a.value)));
  }, [disciplines.items, load, groupId]);
  const teacher = useMemo(
    () =>
      (teachers ?? []).map((t) => ({
        value: t.id,
        label: name(t),
        keywords: [t.shortName, t.displayName],
        description: t.cycleCommission ?? undefined,
      })),
    [teachers, name],
  );
  const isReturn = returning !== undefined;
  const returnDiscipline = returning?.disciplineId ?? null;
  const ownTeacherId = returning?.ownTeacherId ?? null;
  const freeTeacher = useMemo(() => {
    const rank = (item: TeacherAvailabilityDto) => returnRank(item, returnDiscipline, ownTeacherId);
    return (isReturn ? [...(availability ?? [])].sort((a, b) => rank(a) - rank(b)) : (availability ?? [])).map((item) => ({
      value: item.teacher.id,
      label: name(item.teacher),
      keywords: [item.teacher.shortName],
      description: isReturn && item.teacher.id === ownTeacherId ? `Веде за розкладом. ${availabilityLabel(item)}` : availabilityLabel(item),
      disabled: item.status !== 'FREE',
    }));
  }, [availability, name, isReturn, returnDiscipline, ownTeacherId]);
  return { group, discipline, teacher, freeTeacher, room: room.options, disciplinesLoading: disciplines.isPending, roomsLoading: room.loading };
}
