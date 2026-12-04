package ua.vtc.rozklad.core.timetable.internal.generation;

import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.events.GenerationWeights;

/**
 * A request to generate a timetable (CONTRACTS.md §2). Empty {@code groupIds} and {@code courses}
 * mean every active group; when both are given their union is generated.
 *
 * @param baseVersionId    version whose lessons stay for groups outside the scope (default: the published one)
 * @param timeLimitSeconds the old fixed limit; {@code null} = auto mode (the scheduler stops when the timetable stops
 *                         getting better)
 * @param weights          soft constraint weights, {@code null} = defaults
 * @param fromScratch      the scope is built from the load alone: no base version, no warm start, no base pins; groups
 *                         outside the scope still stay as in the published version. Requires {@code baseVersionId == null}
 */
public record GenerationRequestCommand(UUID semesterId, List<UUID> groupIds, List<Integer> courses,
                                       UUID baseVersionId, Integer timeLimitSeconds, GenerationWeights weights,
                                       boolean fromScratch) {

    public GenerationRequestCommand {
        Objects.requireNonNull(semesterId, "semesterId");
        groupIds = groupIds == null ? List.of() : List.copyOf(groupIds);
        courses = courses == null ? List.of() : List.copyOf(courses);
    }

    /** A request with a base version (given or the published one). */
    public GenerationRequestCommand(UUID semesterId, List<UUID> groupIds, List<Integer> courses,
                                    UUID baseVersionId, Integer timeLimitSeconds, GenerationWeights weights) {
        this(semesterId, groupIds, courses, baseVersionId, timeLimitSeconds, weights, false);
    }
}
