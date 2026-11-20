package ua.vtc.rozklad.core.contingent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.shared.security.TokenRoles;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * {@link CurrentStudent} against PostgreSQL: the student behind a STUDENT token, and the 401 / 403
 * {@code ACCOUNT_NOT_LINKED_TO_STUDENT} cases; {@link ContingentQueries#studentByAccount}.
 */
@CoreIntegrationTest
class CurrentStudentIT {

    private static final UUID ACCOUNT = UUID.fromString("b0000000-0000-4000-8000-000000000002");

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private CurrentStudent currentStudent;

    @Autowired
    private ContingentQueries contingent;

    private StudentAccountFixture data;

    @BeforeEach
    void setUp() throws Exception {
        data = StudentAccountFixture.create(ApiTestSupport.mockMvc(context), jdbc, clock);
        data.linkAccount(jdbc, ACCOUNT);
    }

    @AfterEach
    void cleanUp() {
        SecurityContextHolder.clearContext();
        StudentAccountFixture.cleanUp(jdbc, clock);
    }

    @Test
    void aStudentTokenResolvesTheLinkedStudent() {
        signIn(ACCOUNT, "STUDENT");

        assertThat(currentStudent.current()).hasValueSatisfying(student -> {
            assertThat(student.id()).isEqualTo(data.student);
            assertThat(student.shortName()).isEqualTo("Зразкова Н.");
        });
        assertThat(currentStudent.requireStudentId()).isEqualTo(data.student);
        assertThat(contingent.studentByAccount(ACCOUNT)).map(StudentRef::id).contains(data.student);
        assertThat(contingent.studentByAccount(UUID.randomUUID())).isEmpty();
    }

    @Test
    void anUnlinkedStudentAccountIs403WithAStableCode() {
        signIn(UUID.randomUUID(), "STUDENT");

        assertThat(currentStudent.current()).isEmpty();
        assertNotLinked();
    }

    @Test
    void staffIsNeverAStudentEvenWithALinkedId() {
        // посилання на працівника заборонене (DEC-15); навіть якщо воно є в базі, роль вирішує
        signIn(ACCOUNT, "TEACHER");

        assertThat(currentStudent.current()).isEmpty();
        assertNotLinked();
    }

    @Test
    void withoutACallerTheStudentIsUnknownAnd401() {
        assertThat(currentStudent.current()).isEmpty();
        assertThatThrownBy(currentStudent::requireStudentId)
                .isInstanceOf(AuthenticationCredentialsNotFoundException.class);
    }

    private void assertNotLinked() {
        assertThatThrownBy(currentStudent::requireStudentId)
                .isInstanceOfSatisfying(ErrorResponseException.class, problem -> {
                    assertThat(problem.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(problem.getBody().getProperties())
                            .containsEntry("code", CurrentStudent.NOT_LINKED);
                    assertThat(problem.getBody().getDetail()).contains("не прив'язано до студента");
                });
    }

    private static void signIn(UUID accountId, String role) {
        Jwt jwt = Jwt.withTokenValue("test").header("alg", "none").subject(accountId.toString())
                .claim("preferred_username", "student-test").claim("roles", List.of(role))
                .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(60)).build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(jwt, TokenRoles.authorities(jwt)));
    }
}
