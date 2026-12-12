package ua.vtc.rozklad.core.journal.internal.export;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.ControlPeriodStatus;
import ua.vtc.rozklad.core.journal.DictionaryScope;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradeScaleSource;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.MarkAverageMode;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.LabelDto;
import ua.vtc.rozklad.core.journal.internal.DictionaryDtos.MarkDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.ControlPeriodRefDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.DerivedValueDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradeScaleDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookEntryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookStudentDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonSnapshotDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentNameDto;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * A synthetic gradebook read for the export tests: generated names only, never a real list. Three students (the
 * third expelled), pairs on 19.10 and 20.10, a hidden pair, an own column «КР1», a КП column with a computed, a
 * hand-set and a too-few value, a mark «н» (2 h), a mark «в» with no average, a label and a coloured column.
 */
final class ExportSamples {

    static final LocalDateTime GENERATED = LocalDateTime.of(2026, 11, 20, 10, 0);
    static final UUID GRADEBOOK = UUID.fromString("e0000000-0000-4000-8000-000000000001");
    static final UUID SEMESTER = UUID.fromString("e0000000-0000-4000-8000-000000000002");
    static final UUID S1 = UUID.fromString("e0000000-0000-4000-8000-0000000000a1");
    static final UUID S2 = UUID.fromString("e0000000-0000-4000-8000-0000000000a2");
    static final UUID S3 = UUID.fromString("e0000000-0000-4000-8000-0000000000a3");
    static final UUID PAIR1 = UUID.fromString("e0000000-0000-4000-8000-0000000000c1");
    static final UUID PAIR2 = UUID.fromString("e0000000-0000-4000-8000-0000000000c2");
    static final UUID HIDDEN = UUID.fromString("e0000000-0000-4000-8000-0000000000c3");
    static final UUID TEST = UUID.fromString("e0000000-0000-4000-8000-0000000000c4");
    static final UUID KP = UUID.fromString("e0000000-0000-4000-8000-0000000000c5");
    static final UUID ABSENT = UUID.fromString("e0000000-0000-4000-8000-0000000000d1");
    static final UUID GOOD = UUID.fromString("e0000000-0000-4000-8000-0000000000d2");
    static final UUID LABEL = UUID.fromString("e0000000-0000-4000-8000-0000000000e1");
    static final TeacherRef TEACHER = new TeacherRef(UUID.fromString("e0000000-0000-4000-8000-0000000000f1"),
            "Вигаданий О.П.", "Вигаданий Олег Петрович");

    private ExportSamples() {
    }

    static GradebookDto gradebook() {
        return gradebook("СТП", "Сучасні технології проєктування", GradeScale.TWELVE);
    }

    static GradebookDto gradebook(String shortName, String name, GradeScale scale) {
        LocalDate first = LocalDate.of(2026, 10, 19);
        LocalDate second = LocalDate.of(2026, 10, 20);
        List<GradebookColumnDto> columns = List.of(
                lesson(PAIR1, first, 1, 0, ColumnState.ACTIVE, "blue", "Модуль 1"),
                lesson(PAIR2, second, 3, 1, ColumnState.ACTIVE, null, null),
                lesson(HIDDEN, second, 4, 0, ColumnState.HIDDEN, null, null),
                new GradebookColumnDto(TEST, ColumnKind.CONTROL, ColumnState.ACTIVE, 0, second, null, null, null,
                        "Контрольна робота 1", "КР1", 5, null, null, null, true, true, null, 1, 0, null, null),
                new GradebookColumnDto(KP, ColumnKind.CONTROL_PERIOD, ColumnState.ACTIVE, 0, second, null, null,
                        null, "КП1", null, 6, null, null, null, false, false, "READ_ONLY_ROLE", 0, 0, null, null));
        List<GradebookEntryDto> entries = new ArrayList<>();
        entries.add(entry(PAIR1, S1, 10, null, "Добре відповідав", null));
        entries.add(entry(PAIR1, S2, null, ABSENT, null, null));
        entries.add(entry(PAIR2, S1, 7, GOOD, null, LABEL));
        entries.add(entry(PAIR2, S2, null, ABSENT, null, null));
        entries.add(entry(HIDDEN, S1, 1, null, null, null));
        entries.add(entry(TEST, S1, 12, null, null, null));
        entries.add(entry(TEST, S3, 4, null, null, null));
        List<MarkDto> marks = List.of(
                new MarkDto(ABSENT, DictionaryScope.COLLEGE, "н", "відсутність", true, 2, false,
                        MarkAverageMode.IGNORE, null, "danger", true, true, 1, 0, false),
                new MarkDto(GOOD, DictionaryScope.COLLEGE, "в", "відмінна робота", false, null, false,
                        MarkAverageMode.IGNORE, null, null, false, true, 2, 0, false));
        List<LabelDto> labels = List.of(new LabelDto(LABEL, DictionaryScope.TEACHER, LabelTarget.CELL, "Перездача",
                "оцінку перескладено", "change", false, true, 1, 0, false));
        List<DerivedValueDto> derived = List.of(
                new DerivedValueDto(KP, S1, new BigDecimal("9.7"), ControlPeriodStatus.COMPUTED, false, null),
                new DerivedValueDto(KP, S2, null, ControlPeriodStatus.TOO_FEW_GRADES, false, null),
                new DerivedValueDto(KP, S3, new BigDecimal("6"), ControlPeriodStatus.OVERRIDDEN, true,
                        "Довідка про хворобу"));
        List<ControlPeriodRefDto> periods = List.of(new ControlPeriodRefDto(KP, 1, "КП1", "Перший контрольний період",
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31), false, "kp1"));
        GradebookSummaryDto summary = new GradebookSummaryDto(GRADEBOOK, SEMESTER,
                new GroupRef(UUID.fromString("e0000000-0000-4000-8000-000000000003"), "4КІ1", 4),
                new DisciplineRef(UUID.randomUUID(), shortName, name, null), List.of(TEACHER), GradebookRole.OWNER,
                true, List.of(1, 2), 3, columns.size(), 0, null, 7, scale);
        return new GradebookDto(summary, List.of(student(S1, 1, "Тестенко", "Олег", StudentStatus.STUDYING),
                student(S2, 2, "Прикладна", "Марія", StudentStatus.STUDYING),
                student(S3, 3, "Зразковий", "Ігор", StudentStatus.EXPELLED)),
                columns, entries, List.of(new LessonLogDto(PAIR1, "Вступ до UML", null, 0, Instant.EPOCH, "Вигаданий О.П.")),
                marks, labels, List.of(), false, 7, 2,
                new GradeScaleDto(scale, scale.min(), scale.max(), GradeScaleSource.GRADEBOOK, true, false, 0),
                List.of(), derived, periods, "all");
    }

    static GradebookColumnDto lesson(UUID id, LocalDate date, int pair, int subgroup, ColumnState state,
                                     String colour, String meaning) {
        return new GradebookColumnDto(id, ColumnKind.LESSON, state, subgroup, date, pair, LocalTime.of(8, 30),
                LocalTime.of(9, 50), null, null, pair,
                new LessonSnapshotDto(null, LessonOrigin.TEMPLATE, LessonKind.LECTURE, TEACHER, false, null, null),
                null, null, true, true, null, 1, 0, colour, meaning);
    }

    static GradebookEntryDto entry(UUID column, UUID student, Integer grade, UUID mark, String comment, UUID label) {
        return new GradebookEntryDto(UUID.randomUUID(), column, student, grade, mark, comment, label, null, 0,
                Instant.EPOCH, "Вигаданий О.П.", false);
    }

    static GradebookStudentDto student(UUID id, int position, String last, String first, StudentStatus status) {
        return new GradebookStudentDto(new StudentNameDto(id, last, first, null, last + " " + first,
                last + " " + first.charAt(0) + "."), position, LocalDate.of(2026, 9, 1), null, List.of(), status,
                List.of());
    }

    static GradebookSheet sheet() {
        return GradebookSheet.of(gradebook(), "I семестр 2026/2027", GENERATED);
    }
}
