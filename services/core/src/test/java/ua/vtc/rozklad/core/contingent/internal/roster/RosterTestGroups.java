package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.GroupInfo;

/** The active groups of the roster unit tests: 4КІ1 and 4КІ2. */
final class RosterTestGroups {

    static final UUID KI41 = UUID.fromString("00000000-0000-0000-0000-000000004101");
    static final UUID KI42 = UUID.fromString("00000000-0000-0000-0000-000000004102");

    private RosterTestGroups() {
    }

    static GroupCodes codes() {
        return new GroupCodes(List.of(group(KI41, "4КІ1"), group(KI42, "4КІ2")));
    }

    static GroupInfo group(UUID id, String code) {
        return new GroupInfo(id, code, 4, null, 1, null, 1, null, null, true, List.of(1, 2));
    }
}
