package ua.vtc.rozklad.core.timetable.internal.freerooms;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.PairTime;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.timetable.internal.freerooms.FreeRoomReadRepository.FreeRoomRow;
import ua.vtc.rozklad.core.timetable.internal.freerooms.FreeRoomsDto.FreeRoomDto;
import ua.vtc.rozklad.core.timetable.internal.freerooms.FreeRoomsDto.PairSlotDto;

/**
 * «Вільні аудиторії»: rooms free at one pair of one date, by building and name. Without a date it is today
 * (Kyiv clock, stand time included); without a pair it is the pair going on now or the next one by the bells of
 * today, and the first pair otherwise (another date, the day is over, no bells). Statements: the bell slots of the
 * date and the study day from the calendar, then one query for the rooms.
 */
@Service
@Transactional(readOnly = true)
public class FreeRoomQueryService {

    private final FreeRoomReadRepository reads;
    private final CalendarQueries calendar;
    private final Clock clock;

    FreeRoomQueryService(FreeRoomReadRepository reads, CalendarQueries calendar, Clock clock) {
        this.reads = reads;
        this.calendar = calendar;
        this.clock = clock;
    }

    public FreeRoomsDto freeRooms(LocalDate requestedDate, Integer requestedPair) {
        ZonedDateTime now = now();
        LocalDate date = requestedDate != null ? requestedDate : now.toLocalDate();
        List<PairTime> slots = calendar.bellSlots(date).stream()
                .sorted(Comparator.comparing(PairTime::startsAt))
                .toList();
        int pair = requestedPair != null ? requestedPair
                : defaultPair(slots, date.equals(now.toLocalDate()) ? now.toLocalTime() : null);
        Optional<PairTime> time = slots.stream().filter(slot -> slot.pair() == pair).findFirst();
        boolean studyDay = calendar.isStudyDay(date);
        List<FreeRoomDto> rooms = reads.freeRooms(date, pair).stream()
                .sorted(Comparator.comparing(FreeRoomRow::building, UkrainianOrder.NATURAL)
                        .thenComparing(FreeRoomRow::name, UkrainianOrder.NATURAL))
                .map(row -> new FreeRoomDto(row.id(), row.name(), row.type(), row.capacity(), row.building(),
                        row.maxParallel(), row.maxParallel() - row.occupied()))
                .toList();
        return new FreeRoomsDto(date, pair,
                time.map(PairTime::startsAt).orElse(null),
                time.map(PairTime::endsAt).orElse(null),
                studyDay,
                slots.stream().map(slot -> new PairSlotDto(slot.pair(), slot.startsAt(), slot.endsAt())).toList(),
                rooms);
    }

    /**
     * The pair that has not ended yet at {@code time} (the current one, or the next during a break); the first pair
     * when {@code time} is {@code null} (another date) or the day is over; pair 1 without bells.
     */
    static int defaultPair(List<PairTime> slots, LocalTime time) {
        if (slots.isEmpty()) {
            return 1;
        }
        if (time != null) {
            Optional<PairTime> open = slots.stream().filter(slot -> slot.endsAt().isAfter(time)).findFirst();
            if (open.isPresent()) {
                return open.get().pair();
            }
        }
        return slots.getFirst().pair();
    }

    private ZonedDateTime now() {
        return clock.instant().atZone(TimeConfig.KYIV);
    }
}
