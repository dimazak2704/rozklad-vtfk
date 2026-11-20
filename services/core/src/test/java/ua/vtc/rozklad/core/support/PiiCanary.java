package ua.vtc.rozklad.core.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentMembershipRepository;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentRepository;

/**
 * Canary students for every AI lane (ROADMAP §5.7): invented people with single rare surnames and first names, a
 * record book and an e-mail. Seed them into the group whose data goes to AI, put {@link #text()} (or your own text
 * about them) into the input, capture every body that leaves core and call {@link #assertClean}: a stem of any
 * marker name part, a record book or an e-mail local part in a body fails the test with the marker that leaked.
 *
 * <pre>{@code
 * List<StudentRef> markers = PiiCanary.seed(students, memberships, groupId, semesterStart);
 * ... call the feature, capture outgoing bodies (a stub importer) ...
 * PiiCanary.assertClean(capturedBodies);
 * }</pre>
 * All names are invented for tests; none belongs to a real person.
 */
public final class PiiCanary {

    /** One canary: name parts, record book, e-mail. */
    public record Marker(String lastName, String firstName, String middleName, String recordBookNo, String email) {

        /** Lower-case pieces whose presence in a body means a leak (stems survive case endings). */
        List<String> needles() {
            List<String> needles = new ArrayList<>();
            for (String part : new String[] {lastName, firstName, middleName}) {
                if (part != null) {
                    needles.add(stem(part));
                }
            }
            needles.add(normalize(recordBookNo));
            needles.add(normalize(email.substring(0, email.indexOf('@'))));
            return needles;
        }
    }

    public static final List<Marker> MARKERS = List.of(
            new Marker("Квітобродець", "Северин", "Ярополкович", "ЗК-990001", "canary.one@demo.rozklad.local"),
            new Marker("Ясногорська", "Огнеслава", "Любомирівна", "ЗК-990002", "canary.two@demo.rozklad.local"),
            new Marker("Мідькало", "Ярема", "Тихонович", "ЗК-990003", "canary.three@demo.rozklad.local"),
            new Marker("Зорепадюк", "Улита", "Остапівна", "ЗК-990004", "canary.four@demo.rozklad.local"),
            new Marker("Буйвітер", "Олександр", "Северинович", "ЗК-990005", "canary.five@demo.rozklad.local"));

    private PiiCanary() {
    }

    /** Inserts every marker as a student of the group from {@code from}; returns them in {@link #MARKERS} order. */
    public static List<StudentRef> seed(StudentRepository students, StudentMembershipRepository memberships,
                                        UUID groupId, LocalDate from) {
        List<StudentRef> refs = new ArrayList<>();
        for (Marker marker : MARKERS) {
            Student student = new Student(marker.lastName(), marker.firstName(), marker.middleName());
            student.setRecordBookNo(marker.recordBookNo());
            student.setEmail(marker.email());
            students.saveAndFlush(student);
            memberships.saveAndFlush(new StudentMembership(student.getId(), groupId, from, MembershipReason.ENROLL,
                    null));
            refs.add(student.ref());
        }
        return refs;
    }

    /**
     * A teacher-style text about every marker: case endings, initials, a full name, a short form, apostrophes in
     * other words, a record book, an e-mail and a phone.
     */
    public static String text() {
        return """
                Квітобродцю Северину поставили 2 за КП, а Квітобродця не було на парі.
                Ясногорська О. Л. принесла довідку, у Ясногорської 12 год пропусків.
                Мідькало Ярема Тихонович просить перездачу; Мідькалові передайте завдання.
                Зорепадюк У. О. — староста, Улиті треба передзвонити на +380 67 000 11 22.
                Сашко Буйвітер (canary.five@demo.rozklad.local) здав залікову ЗК-990005.
                """;
    }

    /** Fails with the leaked marker piece when any body carries one. */
    public static void assertClean(Collection<String> bodies) {
        assertThat(bodies).as("no body was captured: the check would prove nothing").isNotEmpty();
        bodies.forEach(PiiCanary::assertClean);
    }

    public static void assertClean(String body) {
        String haystack = normalize(body);
        for (Marker marker : MARKERS) {
            for (String needle : marker.needles()) {
                assertThat(haystack).as("personal data of canary %s %s left core (piece «%s»)",
                        marker.lastName(), marker.firstName(), needle).doesNotContain(needle);
            }
        }
    }

    private static String stem(String part) {
        String normalized = normalize(part);
        return normalized.substring(0, Math.max(4, normalized.length() - 3));
    }

    private static String normalize(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFC).toLowerCase(Locale.forLanguageTag("uk"))
                .replace('’', '\'').replace('ʼ', '\'');
    }
}
