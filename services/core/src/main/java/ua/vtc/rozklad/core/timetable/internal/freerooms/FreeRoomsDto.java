package ua.vtc.rozklad.core.timetable.internal.freerooms;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.RoomType;

/**
 * {@code GET /api/public/rooms/free} (CONTRACTS §1): rooms free at one pair of one date. {@code date} and
 * {@code pair} are the resolved values (defaults: today and the current or next pair); {@code startsAt} and
 * {@code endsAt} are the pair's bell times ({@code null} without a bell profile or on a weekend); {@code pairs}
 * are all pairs of the date by the bells, for a picker. {@code studyDay = false} (weekend, holiday, outside every
 * semester) means no lessons, so every active room is listed.
 */
public record FreeRoomsDto(
        LocalDate date,
        int pair,
        LocalTime startsAt,
        LocalTime endsAt,
        boolean studyDay,
        List<PairSlotDto> pairs,
        List<FreeRoomDto> rooms) {

    public record PairSlotDto(int pair, LocalTime startsAt, LocalTime endsAt) {
    }

    /**
     * A free room: {@code building} is the building's name or {@code null}; {@code freePlaces} is how many more
     * groups it takes at that pair ({@code maxParallel} minus the groups there, at least 1; a usual room has 1).
     */
    public record FreeRoomDto(UUID id, String name, RoomType type, Integer capacity, String building,
                              int maxParallel, int freePlaces) {
    }
}
