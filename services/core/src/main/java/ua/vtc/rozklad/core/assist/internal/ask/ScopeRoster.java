package ua.vtc.rozklad.core.assist.internal.ask;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.assist.RosterEntry;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;

/**
 * The students of some groups over a date range, for masking a question locally (the rules path must find
 * {@code [S1]} without the LLM) and for resolving a pseudonym to a student and their group. One
 * {@code ContingentQueries.members} statement per group.
 */
record ScopeRoster(List<RosterEntry> entries, Map<UUID, UUID> groupOf) {

    ScopeRoster {
        entries = List.copyOf(entries);
        groupOf = Map.copyOf(groupOf);
    }

    static ScopeRoster load(ContingentQueries contingent, Collection<UUID> groupIds, LocalDate from, LocalDate to) {
        Map<UUID, RosterEntry> students = new LinkedHashMap<>();
        Map<UUID, UUID> groups = new LinkedHashMap<>();
        for (UUID groupId : groupIds) {
            for (GroupMember member : contingent.members(groupId, from, to)) {
                students.putIfAbsent(member.student().id(), RosterEntry.of(member.student()));
                groups.putIfAbsent(member.student().id(), groupId);
            }
        }
        return new ScopeRoster(new ArrayList<>(students.values()), groups);
    }
}
