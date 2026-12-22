package ua.vtc.rozklad.core.timetable.internal.schedule;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.contracts.RoomType;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.RoomRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.timetable.LessonOrigin;
import ua.vtc.rozklad.core.timetable.LessonStatus;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;

/**
 * The hot path of the public schedule: one indexed query returns every lesson of a group, teacher
 * or room in a date range together with its references and the change behind it. The {@code change}
 * table belongs to the substitution module; it is read with SQL because substitution depends on
 * timetable and a Java dependency back would be a module cycle. A second query runs only when a correction changed
 * a lesson again: it follows the changes back to the lesson of the timetable.
 */
@Repository
class ScheduleReadRepository {

    private static final String SELECT = """
            SELECT l.id, l.date, l.pair_number, l.subgroup_number, l.status, l.origin, l.online, l.updated_at,
                   l.change_id AS own_change_id,
                   g.id AS group_id, g.code AS group_code, g.course AS group_course,
                   d.id AS discipline_id, d.short_name AS discipline_short_name, d.name AS discipline_name,
                   d.color AS discipline_color,
                   t.id AS teacher_id, t.short_name AS teacher_short_name, t.display_name AS teacher_display_name,
                   r.id AS room_id, r.name AS room_name, r.type AS room_type,
                   c.id AS change_id, c.kind AS change_kind, c.reason_code AS change_reason_code,
                   c.reason_text AS change_reason_text, c.pair_from AS change_pair_from, c.pair_to AS change_pair_to,
                   od.id AS orig_discipline_id, od.short_name AS orig_discipline_short_name,
                   od.name AS orig_discipline_name, od.color AS orig_discipline_color,
                   ot.id AS orig_teacher_id, ot.short_name AS orig_teacher_short_name,
                   ot.display_name AS orig_teacher_display_name,
                   orm.id AS orig_room_id, orm.name AS orig_room_name, orm.type AS orig_room_type,
                   ol.pair_number AS orig_pair, sl.pair_number AS swap_pair, tl.parity AS template_parity,
                   l.status = 'SCHEDULED' AND ol.change_id IS NOT NULL AS corrected,
                   -- у розкладі викладача чи аудиторії видно пару лише однієї з підгруп
                   l.status = 'CANCELLED' AND l.subgroup_number = 0 AND
                       (SELECT count(DISTINCT back.subgroup_number) FROM lesson back
                        WHERE back.group_id = l.group_id AND back.date = l.date AND back.pair_number = l.pair_number
                          AND back.discipline_id = l.discipline_id AND back.subgroup_number IN (1, 2)
                          -- id зростають із часом: пари підгруп до обʼєднання сюди не належать
                          AND (back.status = 'SCHEDULED' OR back.id > l.id)) = 2 AS later_in_subgroups
            FROM lesson l
            JOIN student_group g ON g.id = l.group_id
            JOIN discipline d ON d.id = l.discipline_id
            LEFT JOIN teacher t ON t.id = l.teacher_id
            LEFT JOIN room r ON r.id = l.room_id
            LEFT JOIN template_lesson tl ON tl.id = l.template_lesson_id
            LEFT JOIN LATERAL (
                SELECT ch.id, ch.kind, ch.reason_code, ch.reason_text, ch.pair_from, ch.pair_to,
                       ch.original_lesson_id, ch.swap_lesson_id, ch.orig_discipline_id, ch.orig_teacher_id,
                       ch.orig_room_id
                FROM change ch
                WHERE ch.id = l.change_id
                   OR (l.status = 'CANCELLED' AND ch.status = 'APPLIED'
                       AND (ch.original_lesson_id = l.id OR ch.swap_lesson_id = l.id
                            OR ch.id IN (SELECT rl.change_id FROM change_replaced_lesson rl WHERE rl.lesson_id = l.id)))
                -- скасоване заняття показує зміну, що його скасувала (і для заняття, яке саме поставила зміна)
                ORDER BY (l.status = 'CANCELLED' AND ch.id IS DISTINCT FROM l.change_id) DESC, ch.updated_at DESC
                LIMIT 1
            ) c ON TRUE
            LEFT JOIN discipline od ON od.id = c.orig_discipline_id
            LEFT JOIN teacher ot ON ot.id = c.orig_teacher_id
            LEFT JOIN room orm ON orm.id = c.orig_room_id
            LEFT JOIN lesson ol ON ol.id = c.original_lesson_id
            LEFT JOIN lesson sl ON sl.id = c.swap_lesson_id
            """;

    private static final String ORDER = " ORDER BY l.date, l.pair_number, g.code, l.subgroup_number, l.id";

    private static final String IN_RANGE = " = :ownerId AND l.date BETWEEN :from AND :to" + ORDER;
    private static final String OF_GROUP = SELECT + " WHERE l.group_id" + IN_RANGE;
    private static final String OF_TEACHER = SELECT + " WHERE l.teacher_id" + IN_RANGE;
    private static final String OF_ROOM = SELECT + " WHERE l.room_id" + IN_RANGE;

    /**
     * The lesson each chain of changes began with: from a lesson to the one its change replaced, and so on. A lesson of
     * the timetable changed once is not a chain, but an additional pair or a block is known only as what the order
     * made of it. {@code decision_id} is the last change on the way that was about more than the room.
     */
    private static final String STARTS = """
            WITH RECURSIVE earlier AS (
                SELECT l.id AS lesson_id, c.original_lesson_id AS earlier_id, 1 AS step,
                       CASE WHEN c.kind <> 'ROOM_CHANGE' THEN c.id END AS decision_id,
                       c.kind = 'MERGE_SUBGROUPS' AS merged
                FROM lesson l
                JOIN change c ON c.id = l.change_id AND c.original_lesson_id <> l.id
                WHERE l.id IN (:ids)
                UNION ALL
                SELECT e.lesson_id, c.original_lesson_id, e.step + 1,
                       COALESCE(e.decision_id, CASE WHEN c.kind <> 'ROOM_CHANGE' THEN c.id END),
                       e.merged OR c.kind = 'MERGE_SUBGROUPS'
                FROM earlier e
                JOIN lesson l ON l.id = e.earlier_id
                JOIN change c ON c.id = l.change_id AND c.original_lesson_id <> l.id
            )
            SELECT DISTINCT ON (e.lesson_id) e.lesson_id, e.merged, s.origin, s.subgroup_number,
                   d.id AS discipline_id, d.short_name AS discipline_short_name, d.name AS discipline_name,
                   d.color AS discipline_color,
                   t.id AS teacher_id, t.short_name AS teacher_short_name, t.display_name AS teacher_display_name,
                   r.id AS room_id, r.name AS room_name, r.type AS room_type,
                   dc.id AS decision_id, dc.kind AS decision_kind, dc.reason_code AS decision_reason_code,
                   dc.reason_text AS decision_reason_text, dc.pair_from AS decision_pair_from,
                   dc.pair_to AS decision_pair_to,
                   -- підзапит, не JOIN: перестановка рідкісна, а JOIN щоразу читає всі заняття
                   (SELECT sl.pair_number FROM lesson sl WHERE sl.id = dc.swap_lesson_id) AS decision_swap_pair
            FROM earlier e
            JOIN lesson s ON s.id = e.earlier_id
            JOIN discipline d ON d.id = s.discipline_id
            LEFT JOIN teacher t ON t.id = s.teacher_id
            LEFT JOIN room r ON r.id = s.room_id
            LEFT JOIN change dc ON dc.id = e.decision_id
            WHERE e.step > 1 OR s.origin IN ('ADDITIONAL', 'BLOCK')
            ORDER BY e.lesson_id, e.step DESC
            """;

    private final JdbcClient jdbc;

    ScheduleReadRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Lessons (scheduled and cancelled) of the owner on {@code [from, to]}. */
    public List<LessonRow> forOwner(ScheduleOwnerType type, UUID ownerId, LocalDate from, LocalDate to) {
        String query = switch (type) {
            case GROUP -> OF_GROUP;
            case TEACHER -> OF_TEACHER;
            case ROOM -> OF_ROOM;
        };
        return read(jdbc
                .sql(query)
                .param("ownerId", ownerId)
                .param("from", from)
                .param("to", to));
    }

    public List<LessonRow> byIds(Collection<UUID> lessonIds) {
        if (lessonIds.isEmpty()) {
            return List.of();
        }
        return read(jdbc.sql(SELECT + " WHERE l.id IN (:ids)" + ORDER).param("ids", List.copyOf(lessonIds)));
    }

    private List<LessonRow> read(JdbcClient.StatementSpec query) {
        List<UUID> corrected = new ArrayList<>();
        List<LessonRow> rows = query.query((rs, rowNum) -> {
            LessonRow row = map(rs);
            if (rs.getBoolean("corrected")) {
                corrected.add(row.id());
            }
            return row;
        }).list();
        if (corrected.isEmpty()) {
            return rows;
        }
        Map<UUID, LessonRow.Start> starts = new HashMap<>();
        jdbc.sql(STARTS).param("ids", corrected).query(rs -> {
            starts.put(rs.getObject("lesson_id", UUID.class),
                    new LessonRow.Start(LessonOrigin.valueOf(rs.getString("origin")), rs.getInt("subgroup_number"),
                            discipline(rs, "discipline_"), teacher(rs, "teacher_"), room(rs, "room_"), decision(rs),
                            rs.getBoolean("merged")));
        });
        return rows.stream().map(row -> row.withStart(starts.get(row.id()))).toList();
    }

    private static LessonRow.Change decision(ResultSet rs) throws SQLException {
        UUID id = rs.getObject("decision_id", UUID.class);
        return id == null ? null : new LessonRow.Change(id, rs.getString("decision_kind"),
                rs.getString("decision_reason_code"), rs.getString("decision_reason_text"),
                rs.getInt("decision_pair_from"), rs.getInt("decision_pair_to"), null, null, null, null,
                (Integer) rs.getObject("decision_swap_pair"));
    }

    private static LessonRow map(ResultSet rs) throws SQLException {
        UUID changeId = rs.getObject("change_id", UUID.class);
        LessonRow.Change change = changeId == null ? null : new LessonRow.Change(changeId,
                rs.getString("change_kind"), rs.getString("change_reason_code"), rs.getString("change_reason_text"),
                rs.getInt("change_pair_from"), rs.getInt("change_pair_to"),
                discipline(rs, "orig_discipline_"), teacher(rs, "orig_teacher_"), room(rs, "orig_room_"),
                (Integer) rs.getObject("orig_pair"), (Integer) rs.getObject("swap_pair"));
        return new LessonRow(
                rs.getObject("id", UUID.class),
                rs.getObject("date", LocalDate.class),
                rs.getInt("pair_number"),
                rs.getInt("subgroup_number"),
                LessonStatus.valueOf(rs.getString("status")),
                LessonOrigin.valueOf(rs.getString("origin")),
                rs.getBoolean("online"),
                rs.getObject("updated_at", OffsetDateTime.class).toInstant(),
                new GroupRef(rs.getObject("group_id", UUID.class), rs.getString("group_code"),
                        rs.getInt("group_course")),
                discipline(rs, "discipline_"),
                teacher(rs, "teacher_"),
                room(rs, "room_"),
                change,
                rs.getObject("own_change_id", UUID.class),
                parity(rs.getString("template_parity")),
                rs.getBoolean("later_in_subgroups"),
                null);
    }

    private static Parity parity(String value) {
        return value == null ? null : Parity.valueOf(value);
    }

    private static DisciplineRef discipline(ResultSet rs, String prefix) throws SQLException {
        UUID id = rs.getObject(prefix + "id", UUID.class);
        return id == null ? null : new DisciplineRef(id, rs.getString(prefix + "short_name"),
                rs.getString(prefix + "name"), rs.getString(prefix + "color"));
    }

    private static TeacherRef teacher(ResultSet rs, String prefix) throws SQLException {
        UUID id = rs.getObject(prefix + "id", UUID.class);
        return id == null ? null : new TeacherRef(id, rs.getString(prefix + "short_name"),
                rs.getString(prefix + "display_name"));
    }

    private static RoomRef room(ResultSet rs, String prefix) throws SQLException {
        UUID id = rs.getObject(prefix + "id", UUID.class);
        return id == null ? null : new RoomRef(id, rs.getString(prefix + "name"),
                RoomType.valueOf(rs.getString(prefix + "type")));
    }
}
