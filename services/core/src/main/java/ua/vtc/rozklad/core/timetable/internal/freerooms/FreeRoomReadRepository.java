package ua.vtc.rozklad.core.timetable.internal.freerooms;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import ua.vtc.rozklad.contracts.RoomType;

/**
 * One query for the free rooms of a slot: every active room with the number of groups that occupy it at
 * {@code (date, pair)}, kept while that number is below {@code max_parallel}. Dated lessons are the truth: a
 * SCHEDULED lesson occupies its room, a cancelled one (a published change cancelled or moved it) and an online
 * one do not, and the lessons of one stream occupy the room once (as {@code RoomOccupancyRule}). The rooms and
 * buildings of the catalog are read with SQL, as the public schedule reads them.
 */
@Repository
class FreeRoomReadRepository {

    private static final String FREE_ROOMS = """
            SELECT r.id, r.name, r.type, r.capacity, r.max_parallel, b.name AS building,
                   COUNT(DISTINCT COALESCE(l.stream_id, l.id)) AS occupied
            FROM room r
            LEFT JOIN building b ON b.id = r.building_id
            LEFT JOIN lesson l ON l.room_id = r.id AND l.date = :date AND l.pair_number = :pair
                                  AND l.status = 'SCHEDULED' AND NOT l.online
            WHERE r.active
            GROUP BY r.id, r.name, r.type, r.capacity, r.max_parallel, b.name
            HAVING COUNT(DISTINCT COALESCE(l.stream_id, l.id)) < r.max_parallel
            """;

    private final JdbcClient jdbc;

    FreeRoomReadRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    List<FreeRoomRow> freeRooms(LocalDate date, int pair) {
        return jdbc.sql(FREE_ROOMS)
                .param("date", date)
                .param("pair", pair)
                .query((rs, rowNum) -> new FreeRoomRow(
                        rs.getObject("id", UUID.class),
                        rs.getString("name"),
                        RoomType.valueOf(rs.getString("type")),
                        (Integer) rs.getObject("capacity"),
                        rs.getString("building"),
                        rs.getInt("max_parallel"),
                        rs.getInt("occupied")))
                .list();
    }

    record FreeRoomRow(UUID id, String name, RoomType type, Integer capacity, String building, int maxParallel,
                       int occupied) {
    }
}
