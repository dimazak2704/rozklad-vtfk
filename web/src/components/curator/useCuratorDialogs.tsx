import { useState, type ReactNode } from 'react';
import type { CuratorExcuseDto, CuratorStudent } from '@/api/curator';
import type { IsoDate, SemesterRef, Uuid } from '@/api/types';
import { ExcuseDialog } from './ExcuseDialog';
import { StudentAbsencesSheet } from './StudentAbsencesSheet';

interface ExcuseState {
  /** Новий ключ на кожне відкриття: форма стартує з чистих значень. */
  key: number;
  excuse: CuratorExcuseDto | null;
  studentId: Uuid | null;
  date: IsoDate | null;
}

export interface CuratorDialogs {
  openStudent: (student: CuratorStudent) => void;
  addExcuse: (student?: CuratorStudent | null, date?: IsoDate | null) => void;
  editExcuse: (excuse: CuratorExcuseDto) => void;
  /** Шторка студента й вікно довідки: покласти один раз на сторінку. */
  dialogs: ReactNode;
}

/**
 * Спільна механіка сторінок куратора: шторка з пропусками студента і вікно довідки. Довідку зі шторки відкриваємо
 * поверх закритої шторки (два модальні вікна одне на одному на телефоні — зайве), а після збереження шторка
 * повертається з уже оновленими годинами.
 */
export function useCuratorDialogs(groupId: Uuid | undefined, semester: SemesterRef | undefined, students: readonly CuratorStudent[]): CuratorDialogs {
  const [student, setStudent] = useState<CuratorStudent | null>(null);
  const [returnTo, setReturnTo] = useState<CuratorStudent | null>(null);
  const [excuse, setExcuse] = useState<ExcuseState | null>(null);
  const [counter, setCounter] = useState(0);

  const openExcuse = (next: Omit<ExcuseState, 'key'>) => {
    setCounter((n) => n + 1);
    setExcuse({ ...next, key: counter + 1 });
  };

  const dialogs =
    groupId && semester ? (
      <>
        <StudentAbsencesSheet
          groupId={groupId}
          semesterId={semester.id}
          student={student}
          onClose={() => setStudent(null)}
          onAddExcuse={(who, date) => {
            setReturnTo(who);
            setStudent(null);
            openExcuse({ excuse: null, studentId: who.id, date });
          }}
        />
        {excuse ? (
          <ExcuseDialog
            key={excuse.key}
            groupId={groupId}
            semester={semester}
            students={students}
            excuse={excuse.excuse}
            studentId={excuse.studentId}
            date={excuse.date}
            open
            onOpenChange={(open) => {
              if (open) return;
              setExcuse(null);
              if (returnTo) setStudent(returnTo);
              setReturnTo(null);
            }}
          />
        ) : null}
      </>
    ) : null;

  return {
    openStudent: setStudent,
    addExcuse: (who = null, date = null) => {
      setReturnTo(null);
      openExcuse({ excuse: null, studentId: who?.id ?? null, date });
    },
    editExcuse: (item) => {
      setReturnTo(null);
      openExcuse({ excuse: item, studentId: item.student.id, date: null });
    },
    dialogs,
  };
}
