package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.bool;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.date;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.JournalLessonColumns;

/** {@link JournalLessonColumns} in one native statement (gradebooks LEFT JOIN their LESSON columns). */
@Service
@Transactional(readOnly = true)
class JournalLessonColumnsService implements JournalLessonColumns {

    private static final String LESSON_COLUMNS = """
            SELECT g.id AS gradebook_id, g.group_id AS group_id, g.discipline_id AS discipline_id,
                   c.id AS column_id, c.teacher_id AS teacher_id, c.slot_date AS day, c.slot_pair AS pair,
                   c.subgroup_number AS subgroup, c.state AS state, c.change_id IS NOT NULL AS from_change,
                   (SELECT count(*) FROM journal_entry e WHERE e.column_id = c.id) AS entries
            FROM gradebook g
                     LEFT JOIN journal_column c ON c.gradebook_id = g.id AND c.kind = 'LESSON'
            WHERE g.semester_id = :semesterId AND g.group_id IN (:groupIds)
            ORDER BY g.group_id, g.discipline_id, g.id, c.slot_date, c.slot_pair, c.subgroup_number, c.id
            """;

    private final EntityManager entityManager;

    JournalLessonColumnsService(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    @Override
    @SuppressWarnings("unchecked")
    public List<GradebookLessons> lessonColumns(UUID semesterId, Collection<UUID> groupIds) {
        Objects.requireNonNull(semesterId, "semesterId");
        Set<UUID> groups = groupIds.stream().filter(Objects::nonNull).collect(Collectors.toSet());
        if (groups.isEmpty()) {
            return List.of();
        }
        List<Tuple> rows = entityManager.createNativeQuery(LESSON_COLUMNS, Tuple.class)
                .setParameter("semesterId", semesterId)
                .setParameter("groupIds", groups)
                .getResultList();
        Map<UUID, Builder> books = new LinkedHashMap<>();
        for (Tuple row : rows) {
            UUID gradebookId = uuid(row.get("gradebook_id"));
            Builder book = books.computeIfAbsent(gradebookId, id -> new Builder(id, uuid(row.get("group_id")),
                    uuid(row.get("discipline_id"))));
            UUID columnId = uuid(row.get("column_id"));
            if (columnId != null) {
                book.columns.add(new LessonColumn(columnId, uuid(row.get("teacher_id")), date(row.get("day")),
                        (int) number(row.get("pair")), (int) number(row.get("subgroup")),
                        ColumnState.valueOf(text(row.get("state"))), bool(row.get("from_change")),
                        (int) number(row.get("entries"))));
            }
        }
        return books.values().stream().map(Builder::build).toList();
    }

    private static final class Builder {

        private final UUID gradebookId;
        private final UUID groupId;
        private final UUID disciplineId;
        private final List<LessonColumn> columns = new ArrayList<>();

        private Builder(UUID gradebookId, UUID groupId, UUID disciplineId) {
            this.gradebookId = gradebookId;
            this.groupId = groupId;
            this.disciplineId = disciplineId;
        }

        private GradebookLessons build() {
            return new GradebookLessons(gradebookId, groupId, disciplineId, columns);
        }
    }
}
