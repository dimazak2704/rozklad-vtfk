package ua.vtc.rozklad.core.assist.internal.ask;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.calendar.SemesterInfo;

/**
 * What the caller may ask about in one semester (authorization before retrieval). An administrator reads every
 * group. A teacher reads the whole group they curate and, in other groups, only the disciplines whose gradebook they
 * own. A substitute's pairs give no aggregate access (the journal shows a substitute only their own columns), but
 * the group still widens the roster drafts are masked against.
 *
 * @param related every group the teacher has any relation with (owner, curator, substitute): masking only
 */
record AskScope(boolean admin, SemesterInfo semester, Set<UUID> curated, Map<UUID, Set<UUID>> owned,
                Set<UUID> related) {

    AskScope {
        Objects.requireNonNull(semester, "semester");
        curated = Set.copyOf(curated);
        Map<UUID, Set<UUID>> copy = new LinkedHashMap<>();
        owned.forEach((group, disciplines) -> copy.put(group, Set.copyOf(disciplines)));
        owned = Map.copyOf(copy);
        related = Set.copyOf(related);
    }

    static AskScope admin(SemesterInfo semester) {
        return new AskScope(true, semester, Set.of(), Map.of(), Set.of());
    }

    boolean readsGroup(UUID groupId) {
        return admin || curated.contains(groupId) || owned.containsKey(groupId);
    }

    /** Every discipline of the group is readable (admin, curator). */
    boolean readsWholeGroup(UUID groupId) {
        return admin || curated.contains(groupId);
    }

    boolean reads(UUID groupId, UUID disciplineId) {
        return readsWholeGroup(groupId) || owned.getOrDefault(groupId, Set.of()).contains(disciplineId);
    }

    /** The teacher's readable groups, curated first; empty for an administrator (who reads all). */
    Set<UUID> readableGroups() {
        Set<UUID> groups = new LinkedHashSet<>(curated);
        groups.addAll(owned.keySet());
        return groups;
    }

    /** Groups to mask a teacher's free text against: every related group. */
    Set<UUID> maskingGroups() {
        Set<UUID> groups = new LinkedHashSet<>(readableGroups());
        groups.addAll(related);
        return groups;
    }
}
