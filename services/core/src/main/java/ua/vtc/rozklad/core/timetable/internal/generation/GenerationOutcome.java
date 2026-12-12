package ua.vtc.rozklad.core.timetable.internal.generation;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import ua.vtc.rozklad.contracts.events.ProblemSnapshot;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.timetable.internal.diff.SlotMatching;

/**
 * What a solved generation changed against its base version (genfix M2/B8), stored in
 * {@code generation_job.outcome}; the UI shows «Переставлено {moved} з {total} пар» (+ «, ще {roomChanged} — в
 * іншій аудиторії», «{roomAssigned} отримали аудиторію») and why the draft holds more lessons than {@code total}.
 *
 * @param moved        base lessons whose weekday, pair or week has no counterpart in the draft (unplaced ones too)
 * @param roomChanged  units kept in their base slot whose base lesson had a room and that got another one
 * @param total        units that had a base lesson ({@code PlanUnit.initial})
 * @param perGroup     the same per group of the scope, ordered by course and code
 * @param roomAssigned (additive) units kept in their base slot whose base lesson had no room and that got one;
 *                     {@code null} for jobs stored before it
 * @param added        (additive) placed free units without a base lesson: the load has them, the base did not
 *                     (a base lesson of another teacher, subgroup or week the load does not match is dropped);
 *                     {@code null} for jobs stored before it
 * @param kept         (additive) lessons kept at their base slot without the solver moving them: pinned by the
 *                     dispatcher, stream lessons and lessons outside the scope; {@code null} for jobs stored before it
 */
public record GenerationOutcome(int moved, int roomChanged, int total, List<GroupOutcome> perGroup,
                                Integer roomAssigned, Integer added, Integer kept) {

    public GenerationOutcome {
        perGroup = perGroup == null ? List.of() : List.copyOf(perGroup);
    }

    /** The shape of jobs stored before {@code roomAssigned}, {@code added} and {@code kept}. */
    public GenerationOutcome(int moved, int roomChanged, int total, List<GroupOutcome> perGroup) {
        this(moved, roomChanged, total, perGroup, null, null, null);
    }

    public record GroupOutcome(GroupRef group, int moved, int total) {
    }

    /**
     * Lessons are compared as the version diff compares them ({@link SlotMatching}): units of one group, subgroup,
     * discipline and teacher are interchangeable, so a base place is paired with a draft place of the same slot
     * first and the rest by the smallest total distance, not each unit with its own start (the solver may swap two
     * identical units, which moves no lesson).
     *
     * @param roomOf the room a placed unit gets
     * @param groups group references by id (a group missing there is left out of {@code perGroup})
     */
    static GenerationOutcome of(GeneratedLessonsBuilder.Result result,
                                Function<GeneratedLessonsBuilder.Placement, UUID> roomOf, Map<UUID, GroupRef> groups) {
        int moved = 0;
        int roomChanged = 0;
        int roomAssigned = 0;
        int added = 0;
        int kept = 0;
        int total = 0;
        Map<UUID, int[]> byGroup = new LinkedHashMap<>();
        Map<Identity, List<PlanUnit>> before = new LinkedHashMap<>();
        Map<Identity, List<GeneratedLessonsBuilder.Placement>> after = new LinkedHashMap<>();
        for (GeneratedLessonsBuilder.Placement placement : result.placements()) {
            if (placement.unit().pinned() != null) {
                kept++;
                continue;
            }
            after.computeIfAbsent(Identity.of(placement.unit()), id -> new ArrayList<>()).add(placement);
            if (placement.unit().initial() != null) {
                before.computeIfAbsent(Identity.of(placement.unit()), id -> new ArrayList<>()).add(placement.unit());
            }
        }
        for (PlanUnit unit : result.unplaced()) {
            if (unit.initial() != null) {
                before.computeIfAbsent(Identity.of(unit), id -> new ArrayList<>()).add(unit);
            }
        }
        for (Map.Entry<Identity, List<PlanUnit>> entry : before.entrySet()) {
            List<PlanUnit> starts = entry.getValue().stream().sorted(INITIAL_ORDER).toList();
            List<GeneratedLessonsBuilder.Placement> places = after.getOrDefault(entry.getKey(), List.of()).stream()
                    .sorted(PLACEMENT_ORDER).toList();
            Function<GeneratedLessonsBuilder.Placement, SlotMatching.Slot> placeSlot = placement ->
                    new SlotMatching.Slot(placement.weekday(), placement.pair(), placement.parity(),
                            roomOf.apply(placement));
            List<SlotMatching.Match<PlanUnit, GeneratedLessonsBuilder.Placement>> matches =
                    SlotMatching.match(starts, GenerationOutcome::initialSlot, places, placeSlot);
            int[] counts = byGroup.computeIfAbsent(entry.getKey().groupId(), id -> new int[2]);
            total += starts.size();
            counts[1] += starts.size();
            int movedHere = starts.size() - matches.size();
            for (SlotMatching.Match<PlanUnit, GeneratedLessonsBuilder.Placement> match : matches) {
                ProblemSnapshot.PinnedSlot initial = match.from().initial();
                GeneratedLessonsBuilder.Placement placement = match.to();
                boolean sameSlot = initial.weekday() == placement.weekday() && initial.pair() == placement.pair()
                        && initial.parity() == placement.parity();
                UUID room = roomOf.apply(placement);
                if (!sameSlot) {
                    movedHere++;
                } else if (initial.roomId() != null && !Objects.equals(initial.roomId(), room)) {
                    roomChanged++;
                } else if (initial.roomId() == null && room != null) {
                    roomAssigned++;
                }
            }
            moved += movedHere;
            counts[0] += movedHere;
            added += places.size() - matches.size();
            after.remove(entry.getKey());
        }
        added += after.values().stream().mapToInt(List::size).sum();
        List<GroupOutcome> perGroup = new ArrayList<>();
        byGroup.forEach((groupId, counts) -> {
            GroupRef group = groups.get(groupId);
            if (group != null) {
                perGroup.add(new GroupOutcome(group, counts[0], counts[1]));
            }
        });
        perGroup.sort(Comparator.comparingInt((GroupOutcome row) -> row.group().course())
                .thenComparing(row -> row.group().code()));
        return new GenerationOutcome(moved, roomChanged, total, perGroup, roomAssigned, added, kept);
    }

    private static final Comparator<PlanUnit> INITIAL_ORDER = Comparator
            .comparingInt((PlanUnit unit) -> unit.initial().weekday())
            .thenComparingInt(unit -> unit.initial().pair())
            .thenComparing(unit -> unit.initial().parity())
            .thenComparing(PlanUnit::unitId);

    private static final Comparator<GeneratedLessonsBuilder.Placement> PLACEMENT_ORDER = Comparator
            .comparingInt(GeneratedLessonsBuilder.Placement::weekday)
            .thenComparingInt(GeneratedLessonsBuilder.Placement::pair)
            .thenComparing(GeneratedLessonsBuilder.Placement::parity)
            .thenComparing(placement -> placement.unit().unitId());

    private static SlotMatching.Slot initialSlot(PlanUnit unit) {
        ProblemSnapshot.PinnedSlot initial = unit.initial();
        return new SlotMatching.Slot(initial.weekday(), initial.pair(), initial.parity(), initial.roomId());
    }

    /** Units a lesson cannot tell apart: the same group, subgroup, discipline and teacher (as in the diff). */
    private record Identity(UUID groupId, int subgroup, UUID disciplineId, UUID teacherId) {

        static Identity of(PlanUnit unit) {
            return new Identity(unit.groupId(), unit.subgroup(), unit.disciplineId(), unit.teacherId());
        }
    }
}
