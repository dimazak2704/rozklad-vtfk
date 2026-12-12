package ua.vtc.rozklad.core.cabinet.internal.notify;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DigestEntry;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DigestGradebook;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DisciplineDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.GroupDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.MarkDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.StudentDigestDto;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.StudentGradebook;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;

/**
 * The student's digest: cells written after {@code since}, built only from {@link StudentJournalQueries}, so every
 * visibility rule of the student's own view holds (hidden columns, private comments and labels never appear, other
 * students' cells never leave the journal). Statements: the student (1), the active semester and its gradebooks (1 + ≤ 4,
 * skipped when the caller names the gradebooks), each gradebook's entries (≤ 4 each) and the names (≤ 2).
 */
@Service
@Transactional(readOnly = true)
public class StudentDigestService {

    /** The oldest {@code since} a caller may ask for: the digest queue never waits longer (DEC-20). */
    public static final int MAX_DAYS_BACK = 35;

    private final StudentDirectory students;
    private final StudentJournalQueries journal;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final Clock clock;

    StudentDigestService(StudentDirectory students, StudentJournalQueries journal, CalendarQueries calendar,
                         CatalogQueries catalog, Clock clock) {
        this.students = students;
        this.journal = journal;
        this.calendar = calendar;
        this.catalog = catalog;
        this.clock = clock;
    }

    /**
     * @param gradebookIds the gradebooks to look at (from {@code JournalEntriesChanged}); empty = every gradebook of
     *                     the student's active semester
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown student
     */
    public StudentDigestDto digest(UUID studentId, Instant since, Collection<UUID> gradebookIds) {
        StudentDirectory.Known student = students.find(studentId).orElseThrow(CabinetProblems::studentNotFound);
        List<StudentGradebookEntries> books = new ArrayList<>();
        for (UUID gradebookId : gradebookIds(studentId, gradebookIds)) {
            journal.studentEntries(studentId, gradebookId).ifPresent(books::add);
        }
        List<Fresh> fresh = new ArrayList<>();
        for (StudentGradebookEntries book : books) {
            List<DigestEntry> entries = entries(book, since);
            if (!entries.isEmpty()) {
                fresh.add(new Fresh(book.gradebook(), entries));
            }
        }
        Map<UUID, GroupRef> groups = fresh.isEmpty() ? Map.of()
                : catalog.groupRefs(fresh.stream().map(f -> f.gradebook().groupId()).collect(Collectors.toSet()));
        Map<UUID, DisciplineRef> disciplines = fresh.isEmpty() ? Map.of()
                : catalog.disciplineRefs(fresh.stream().map(f -> f.gradebook().disciplineId())
                .collect(Collectors.toSet()));
        List<DigestGradebook> result = new ArrayList<>();
        int count = 0;
        for (Fresh item : fresh) {
            GradebookRef ref = item.gradebook();
            GroupRef group = groups.get(ref.groupId());
            DisciplineRef discipline = disciplines.get(ref.disciplineId());
            result.add(new DigestGradebook(ref.id(), ref.semesterId(),
                    new GroupDto(ref.groupId(), group == null ? null : group.code()),
                    discipline == null ? new DisciplineDto(ref.disciplineId(), null, null)
                            : new DisciplineDto(discipline.id(), discipline.shortName(), discipline.name()),
                    ref.gradeScale(), item.entries()));
            count += item.entries().size();
        }
        result.sort(Comparator.comparing((DigestGradebook book) -> book.discipline().name() == null ? ""
                        : book.discipline().name(), UkrainianOrder.NATURAL)
                .thenComparing(book -> book.group().code() == null ? "" : book.group().code())
                .thenComparing(DigestGradebook::gradebookId));
        return new StudentDigestDto(studentId, student.accountId(), since, clock.instant(), count, result);
    }

    private Collection<UUID> gradebookIds(UUID studentId, Collection<UUID> requested) {
        if (!requested.isEmpty()) {
            return new HashSet<>(requested);
        }
        Optional<SemesterInfo> semester = calendar.activeSemester()
                .or(() -> calendar.semesterOn(LocalDate.now(clock)));
        if (semester.isEmpty()) {
            return Set.of();
        }
        return journal.studentGradebooks(studentId, semester.get().id()).stream()
                .map(StudentGradebook::gradebook).map(GradebookRef::id).toList();
    }

    /** The cells written after {@code since}, in grid order (columns are in grid order already). */
    static List<DigestEntry> entries(StudentGradebookEntries book, Instant since) {
        Map<UUID, StudentGradebookEntries.Cell> cells = new HashMap<>();
        for (StudentGradebookEntries.Cell cell : book.cells()) {
            if (cell.updatedAt() != null && cell.updatedAt().isAfter(since)) {
                cells.put(cell.columnId(), cell);
            }
        }
        if (cells.isEmpty()) {
            return List.of();
        }
        Map<UUID, StudentGradebookEntries.Mark> marks = book.marks().stream()
                .collect(Collectors.toMap(StudentGradebookEntries.Mark::id, mark -> mark, (a, b) -> a));
        Map<UUID, StudentGradebookEntries.Label> labels = book.labels().stream()
                .collect(Collectors.toMap(StudentGradebookEntries.Label::id, label -> label, (a, b) -> a));
        List<DigestEntry> entries = new ArrayList<>();
        for (StudentGradebookEntries.Column column : book.columns()) {
            StudentGradebookEntries.Cell cell = cells.get(column.id());
            if (cell == null) {
                continue;
            }
            StudentGradebookEntries.Mark mark = cell.markId() == null ? null : marks.get(cell.markId());
            StudentGradebookEntries.Label label = cell.labelId() == null ? null : labels.get(cell.labelId());
            entries.add(new DigestEntry(column.id(), column.kind(), column.date(), column.pair(),
                    column.lessonKind(), column.title(), cell.grade(),
                    mark == null ? null : new MarkDto(mark.code(), mark.meaning(), mark.absence(), mark.excused()),
                    cell.comment(), label == null ? null : label.name(), cell.updatedAt()));
        }
        return entries;
    }

    private record Fresh(GradebookRef gradebook, List<DigestEntry> entries) {
    }
}
