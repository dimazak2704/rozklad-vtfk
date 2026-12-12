package ua.vtc.rozklad.core.journal.internal.notify;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Wire shapes of {@code GET /api/internal/notify/journal/pending} (fixture
 * {@code testdata/contracts/notify/journal-pending.json}). Additive only: notification ignores unknown fields.
 */
public final class PendingDtos {

    private PendingDtos() {
    }

    /** Pairs that ended in {@code [since, asOf]} and hold no cell yet, by date, pair, teacher and group. */
    public record PendingPairsDto(Instant since, Instant asOf, List<PendingPairDto> pairs) {

        public PendingPairsDto {
            pairs = List.copyOf(pairs);
        }
    }

    /**
     * One column of a pair; a stream or subgroups taught together are several columns of one (teacher, date, pair).
     * {@code subgroupNumber} 0 = the whole group; {@code fromChange}: the pair came from a substitution.
     */
    public record PendingPairDto(UUID columnId, UUID gradebookId, LocalDate date, int pair, Instant startsAt,
                                 Instant endsAt, int subgroupNumber, boolean fromChange, GroupDto group,
                                 DisciplineDto discipline, TeacherDto teacher) {
    }

    public record GroupDto(UUID id, String code) {
    }

    public record DisciplineDto(UUID id, String shortName, String name) {
    }

    /** The teacher of the pair and the account reminders are addressed to. */
    public record TeacherDto(UUID id, UUID accountId) {
    }
}
