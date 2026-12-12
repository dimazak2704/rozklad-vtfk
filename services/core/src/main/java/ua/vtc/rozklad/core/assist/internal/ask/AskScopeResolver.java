package ua.vtc.rozklad.core.assist.internal.ask;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.VisibleGradebook;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Builds the caller's {@link AskScope} from the journal's own relations ({@code JournalQueries.gradebooksVisibleTo}):
 * a few statements for a teacher (teacher, gradebooks, the related groups' curators), none for an administrator.
 */
@Component
class AskScopeResolver {

    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final JournalQueries journal;

    AskScopeResolver(CalendarQueries calendar, CatalogQueries catalog, JournalQueries journal) {
        this.calendar = calendar;
        this.catalog = catalog;
        this.journal = journal;
    }

    /** The semester holding the date, otherwise the active one. */
    SemesterInfo semesterOn(LocalDate date) {
        return calendar.semesterOn(date).or(calendar::activeSemester).orElseThrow(AskProblems::noSemester);
    }

    AskScope resolve(CurrentUser user, SemesterInfo semester) {
        if (user.isAdmin()) {
            return AskScope.admin(semester);
        }
        Optional<TeacherInfo> teacher = user.id() == null ? Optional.empty() : catalog.teacherByAccount(user.id());
        if (teacher.isEmpty()) {
            // обліковий запис викладача без картки викладача нічого не читає
            return new AskScope(false, semester, Set.of(), Map.of(), Set.of());
        }
        Set<UUID> curated = new HashSet<>();
        Map<UUID, Set<UUID>> owned = new HashMap<>();
        Set<UUID> related = new HashSet<>();
        for (VisibleGradebook visible : journal.gradebooksVisibleTo(teacher.get().id(), semester.id())) {
            UUID groupId = visible.gradebook().groupId();
            related.add(groupId);
            switch (visible.role()) {
                case CURATOR -> curated.add(groupId);
                case OWNER -> owned.computeIfAbsent(groupId, g -> new HashSet<>())
                        .add(visible.gradebook().disciplineId());
                default -> {
                    // SUBSTITUTE бачить лише свої стовпці: зведень по групі не отримує
                }
            }
        }
        // роль журналу — «найсильніша» (власник чи заміна переважає куратора), а група може ще не мати журналів,
        // тож кураторство беремо з самої групи
        catalog.activeGroups().stream()
                .filter(group -> teacher.get().id().equals(group.curatorTeacherId()))
                .forEach(group -> {
                    curated.add(group.id());
                    related.add(group.id());
                });
        return new AskScope(false, semester, curated, owned, related);
    }
}
