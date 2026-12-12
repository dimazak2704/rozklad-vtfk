package ua.vtc.rozklad.core.curator.internal.access;

import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;

/**
 * {@link TelegramBindings} through notification's {@code GET /api/internal/bindings/students?groupId&studentId=…}
 * (SERVICE_CORE; contract fixture {@code testdata/contracts/internal/student-bindings.json}).
 */
@Component
class NotificationTelegramBindings implements TelegramBindings {

    static final String PATH = "/api/internal/bindings/students";

    private final ServiceRestClients clients;
    private final RestClient fixed;

    @Autowired
    NotificationTelegramBindings(ServiceRestClients clients) {
        this.clients = clients;
        this.fixed = null;
    }

    /** For tests: a client of its own. */
    NotificationTelegramBindings(RestClient notification) {
        this.clients = null;
        this.fixed = notification;
    }

    @Override
    public Set<UUID> linkedStudents(UUID groupId, Collection<UUID> students) {
        RestClient notification = fixed != null ? fixed : clients.notification();
        try {
            StudentBindings body = notification.get()
                    .uri(uri -> uri.path(PATH).queryParam("groupId", groupId)
                            .queryParam("studentId", students.toArray()).build())
                    .retrieve()
                    .body(StudentBindings.class);
            if (body == null || body.students() == null) {
                throw new Unavailable("notification answered the student bindings without a body", null);
            }
            Set<UUID> linked = new HashSet<>();
            for (StudentBinding binding : body.students()) {
                if (binding != null && binding.studentId() != null) {
                    linked.add(binding.studentId());
                }
            }
            return linked;
        } catch (RestClientException | OAuth2AuthorizationException e) {
            throw new Unavailable("notification student bindings: " + e.getClass().getSimpleName(), e);
        }
    }

    record StudentBindings(UUID groupId, List<StudentBinding> students) {
    }

    record StudentBinding(UUID studentId, UUID accountId, Instant linkedAt) {
    }
}
