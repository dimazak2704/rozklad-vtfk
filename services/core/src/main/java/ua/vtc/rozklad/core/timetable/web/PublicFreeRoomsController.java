package ua.vtc.rozklad.core.timetable.web;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.settings.PublicHistory;
import ua.vtc.rozklad.core.timetable.internal.freerooms.FreeRoomQueryService;
import ua.vtc.rozklad.core.timetable.internal.freerooms.FreeRoomsDto;

/**
 * {@code GET /api/public/rooms/free?date=&pair=} (CONTRACTS §1): rooms free at a pair, no login. Room occupancy
 * is the room schedule with substitutions, so visitors get the same weeks as schedules ({@link PublicHistory}):
 * an older date is a 404 {@code history-not-public}; answers vary by {@code Authorization} like schedules.
 */
@RestController
@RequestMapping("/api/public")
class PublicFreeRoomsController {

    private static final CacheControl REVALIDATE = CacheControl.noCache().cachePublic();
    private static final CacheControl REVALIDATE_PRIVATE = CacheControl.noCache().cachePrivate();

    private final FreeRoomQueryService freeRooms;
    private final PublicHistory history;

    PublicFreeRoomsController(FreeRoomQueryService freeRooms, PublicHistory history) {
        this.freeRooms = freeRooms;
        this.history = history;
    }

    /** Without {@code date} — today; without {@code pair} — the current or next pair of today (else the first). */
    @GetMapping("/rooms/free")
    ResponseEntity<FreeRoomsDto> freeRooms(@RequestParam(required = false)
                                           @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
                                           @RequestParam(required = false) @Min(1) @Max(8) Integer pair) {
        if (date != null) {
            history.requireScheduleFrom(date);
        }
        return ResponseEntity.ok()
                .cacheControl(history.fullArchive() ? REVALIDATE_PRIVATE : REVALIDATE)
                .varyBy(HttpHeaders.AUTHORIZATION)
                .body(freeRooms.freeRooms(date, pair));
    }
}
