package ua.vtc.rozklad.core.contingent.internal;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.identity.ProfileContribution;
import ua.vtc.rozklad.core.identity.UserProfileContributor;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.security.Roles;

/**
 * {@code extensions.student} of {@code GET /api/me} for a caller with the role STUDENT whose account is linked to a
 * student (ROADMAP §5.2): the student id, the group they study in today and today's subgroups. One statement; staff,
 * services and unlinked student accounts get no key and cost no query.
 */
@Component
@Order(10)
class StudentProfileContributor implements UserProfileContributor {

    static final String KEY = "student";

    private final StudentRepository students;
    private final Clock clock;

    StudentProfileContributor(StudentRepository students, Clock clock) {
        this.students = students;
        this.clock = clock;
    }

    @Override
    @Transactional(readOnly = true)
    public ProfileContribution contribute(CurrentUser user) {
        if (!user.hasRole(Roles.STUDENT) || user.id() == null) {
            return ProfileContribution.absent(KEY);
        }
        List<Object[]> rows = students.findProfileRowsByAccountId(user.id(), LocalDate.now(clock));
        return rows.isEmpty() ? ProfileContribution.absent(KEY) : new ProfileContribution(KEY, profile(rows));
    }

    /** Rows of {@link StudentRepository#findProfileRowsByAccountId}: one per subgroup assignment, or one without. */
    static StudentProfile profile(List<Object[]> rows) {
        Object[] first = rows.getFirst();
        List<StudentSubgroup> subgroups = new ArrayList<>();
        for (Object[] row : rows) {
            if (row[4] != null) {
                subgroups.add(new StudentSubgroup((UUID) row[3], ((Number) row[4]).intValue()));
            }
        }
        // типова підгрупа (без дисципліни) першою, далі за дисципліною: порядок не залежить від плану запиту
        subgroups.sort(Comparator.comparing(StudentSubgroup::disciplineId,
                Comparator.nullsFirst(Comparator.naturalOrder())));
        return new StudentProfile((UUID) first[0], (UUID) first[1], (String) first[2], List.copyOf(subgroups));
    }

    /**
     * {@code extensions.student}.
     *
     * @param groupId   the group the student studies in today; {@code null} (with {@code groupCode}) on academic
     *                  leave, after expulsion or before enrolment
     * @param subgroups today's subgroup assignments in the current semester: {@code disciplineId} {@code null} is the
     *                  default for every split discipline, a discipline's own assignment wins over it
     */
    public record StudentProfile(UUID id, UUID groupId, String groupCode, List<StudentSubgroup> subgroups) {
    }

    public record StudentSubgroup(UUID disciplineId, int number) {
    }
}
