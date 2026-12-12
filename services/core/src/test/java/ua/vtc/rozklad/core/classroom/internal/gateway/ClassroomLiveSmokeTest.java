package ua.vtc.rozklad.core.classroom.internal.gateway;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.classroom.ClassroomLink.Course;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGateway.Actor;
import ua.vtc.rozklad.core.shared.http.ExternalRestClients;

/**
 * The only test that talks to the real Google: off unless {@code -Dclassroom.live=true}, never in CI. Read-only: it
 * mints a delegated token for {@code CLASSROOM_SMOKE_TEACHER} with the key in {@code CLASSROOM_SA_KEY_FILE} and lists
 * that teacher's courses, so nothing is created in the college's Classroom. Prints counts only.
 * <pre>
 * CLASSROOM_SA_KEY_FILE=/path/key.json CLASSROOM_SMOKE_TEACHER=teacher@college.example \
 *   mvn -pl services/core test -Dtest=ClassroomLiveSmokeTest -Dclassroom.live=true
 * </pre>
 */
@EnabledIfSystemProperty(named = "classroom.live", matches = "true")
class ClassroomLiveSmokeTest {

    @Test
    void theDomainProviderListsTheTeachersCourses() throws Exception {
        String keyFile = System.getenv("CLASSROOM_SA_KEY_FILE");
        String teacher = System.getenv("CLASSROOM_SMOKE_TEACHER");
        assumeTrue(keyFile != null && !keyFile.isBlank() && teacher != null && !teacher.isBlank(),
                "CLASSROOM_SA_KEY_FILE and CLASSROOM_SMOKE_TEACHER are required");
        JsonMapper json = JsonMapper.builder().build();
        ServiceAccountKey key = ServiceAccountKey.parse(Files.readAllBytes(Path.of(keyFile)), json);
        ExternalRestClients clients = new ExternalRestClients();
        URI tokenUrl = URI.create("https://oauth2.googleapis.com/token");
        ServiceAccountTokens tokens = new ServiceAccountTokens(clients.forExternal(tokenUrl, Duration.ofSeconds(15)),
                tokenUrl.toString(), () -> key, json, Clock.systemUTC());
        GoogleClassroomRest rest = new GoogleClassroomRest(clients.forExternal(
                URI.create("https://classroom.googleapis.com"), Duration.ofSeconds(15)), json);
        DomainClassroomGateway gateway = new DomainClassroomGateway(rest, tokens, email -> true, null);

        List<Course> courses = gateway.teacherCourses(new Actor(UUID.randomUUID(), teacher));

        assertThat(courses).allSatisfy(course -> assertThat(course.id()).isNotBlank());
        System.out.println("Classroom live smoke: " + courses.size() + " course(s) listed");
    }
}
