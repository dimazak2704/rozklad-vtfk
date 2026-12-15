package ua.vtc.rozklad.scheduler;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ai.timefold.solver.core.api.score.stream.ConstraintMetaModel;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.scheduler.config.TokenRoles;
import ua.vtc.rozklad.scheduler.solver.score.TimetableConstraint;
import ua.vtc.rozklad.scheduler.support.SchedulerIntegrationTest;

/** Smoke test: the scheduler boots against real PostgreSQL and RabbitMQ with its security rules. */
@SchedulerIntegrationTest
class SchedulerApplicationIT {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private AmqpAdmin amqpAdmin;

    @Autowired
    private ConstraintMetaModel constraintMetaModel;

    @Test
    void healthIsUp() throws Exception {
        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void schedulerApiRequiresAdminToken() throws Exception {
        mockMvc.perform(get("/api/scheduler/status"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, startsWith("Bearer")))
                .andExpect(header().exists("X-Request-Id"))
                .andExpect(jsonPath("$.title").value("Потрібна автентифікація"));

        mockMvc.perform(get("/api/scheduler/status").with(jwt()
                        .jwt(token -> token.claim("roles", List.of("TEACHER")))
                        .authorities(TokenRoles::authorities)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.title").value("Доступ заборонено"));
    }

    /** Generation is planning work: a dispatcher reads the solver's state, but the actuator stays the admin's. */
    @Test
    void dispatcherReadsSchedulerButHasNoActuator() throws Exception {
        var dispatcher = jwt().jwt(token -> token.claim("roles", List.of("DISPATCHER")))
                .authorities(TokenRoles::authorities);
        var admin = jwt().jwt(token -> token.claim("roles", List.of("ADMIN")))
                .authorities(TokenRoles::authorities);
        mockMvc.perform(get("/api/scheduler/status").with(dispatcher))
                .andExpect(status().isOk());
        mockMvc.perform(get("/actuator/metrics").with(dispatcher))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.title").value("Доступ заборонено"));
        mockMvc.perform(get("/actuator/metrics").with(admin))
                .andExpect(status().isOk());
    }

    /** Framework errors carry a stable type; an unconvertible path parameter names itself. */
    @Test
    void frameworkErrorsHaveATypeAndFields() throws Exception {
        var admin = jwt().jwt(token -> token.claim("roles", List.of("ADMIN")))
                .authorities(TokenRoles::authorities);
        mockMvc.perform(get("/api/scheduler/no-such-thing").with(admin))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:not-found"));
        mockMvc.perform(post("/api/scheduler/status").with(admin))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:method-not-allowed"));
    }

    @Test
    void generationQueueAndDeadLetterQueueAreDeclared() {
        assertThat(amqpAdmin.getQueueInfo(RozkladEvents.Queues.SCHEDULER_GENERATION)).isNotNull();
        assertThat(amqpAdmin.getQueueInfo(RozkladEvents.Queues.deadLetterQueue(
                RozkladEvents.Queues.SCHEDULER_GENERATION))).isNotNull();
    }

    @Test
    void solverKnowsExactlyTheDocumentedConstraints() {
        assertThat(constraintMetaModel.getConstraints())
                .extracting(constraint -> TimetableConstraint.byId(constraint.getConstraintRef().id()))
                .containsExactlyInAnyOrder(TimetableConstraint.values());
    }
}
