package ua.vtc.rozklad.notification.core;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.notification.config.ServiceUrlsProperties;
import ua.vtc.rozklad.notification.core.CoreDtos.BellSchedule;
import ua.vtc.rozklad.notification.core.CoreDtos.ChangeSummary;
import ua.vtc.rozklad.notification.core.CoreDtos.CurrentUser;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicGroup;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicMeta;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicTeacher;
import ua.vtc.rozklad.notification.core.CoreDtos.Schedule;
import ua.vtc.rozklad.notification.core.CoreDtos.SearchHit;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentBotSummary;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentDigest;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudents;

/** {@link CoreClient} over HTTP (CONTRACTS §1, §3, §4). */
@Component
public class RestCoreClient implements CoreClient {

    private static final String CORE = "core";

    /** Public API and token relay: without the service token (works even when the sign-in service auth is down). */
    private final RestClient publicClient;
    /** Internal API: client-credentials token of rozklad-notification. */
    private final RestClient serviceClient;

    public RestCoreClient(@Qualifier("coreRestClient") RestClient coreRestClient, RestClient.Builder builder,
                          ServiceUrlsProperties urls) {
        this.serviceClient = coreRestClient;
        this.publicClient = builder.clone().baseUrl(urls.coreUrl().toString()).build();
    }

    @Override
    public PublicMeta meta() {
        return UpstreamCalls.call(CORE, "meta", () -> publicClient.get().uri("/api/public/meta")
                .retrieve().body(PublicMeta.class));
    }

    @Override
    public List<PublicGroup> groups() {
        return UpstreamCalls.call(CORE, "groups", () -> publicClient.get().uri("/api/public/groups")
                .retrieve().body(new ParameterizedTypeReference<List<PublicGroup>>() {
                }));
    }

    @Override
    public List<PublicTeacher> teachers() {
        return UpstreamCalls.call(CORE, "teachers", () -> publicClient.get().uri("/api/public/teachers")
                .retrieve().body(new ParameterizedTypeReference<List<PublicTeacher>>() {
                }));
    }

    @Override
    public List<SearchHit> search(String query, int limit) {
        return UpstreamCalls.call(CORE, "search", () -> publicClient.get()
                .uri("/api/public/search?q={q}&limit={limit}", Map.of("q", query, "limit", limit))
                .retrieve().body(new ParameterizedTypeReference<List<SearchHit>>() {
                }));
    }

    @Override
    public BellSchedule bells(LocalDate date) {
        return UpstreamCalls.call(CORE, "bells", () -> publicClient.get()
                .uri("/api/public/bells?date={date}", date)
                .retrieve().body(BellSchedule.class));
    }

    @Override
    public Schedule schedule(OwnerType type, UUID ownerId, LocalDate from, LocalDate to) {
        return UpstreamCalls.call(CORE, "schedule", () -> publicClient.get()
                .uri("/api/public/schedule/{type}/{id}?from={from}&to={to}", type.path(), ownerId, from, to)
                .retrieve().body(Schedule.class));
    }

    @Override
    public Schedule archiveSchedule(OwnerType type, UUID ownerId, LocalDate from, LocalDate to) {
        return UpstreamCalls.call(CORE, "archive schedule", () -> serviceClient.get()
                .uri("/api/public/schedule/{type}/{id}?from={from}&to={to}", type.path(), ownerId, from, to)
                .retrieve().body(Schedule.class));
    }

    @Override
    public CurrentUser currentUser(String bearerToken) {
        return UpstreamCalls.call(CORE, "me", () -> publicClient.get().uri("/api/me")
                .headers(headers -> headers.setBearerAuth(bearerToken))
                .retrieve().body(CurrentUser.class));
    }

    @Override
    public ChangeSummary replyToChange(UUID changeId, UUID teacherId, ConfirmationDecision decision,
                                       String comment) {
        record ReplyRequest(UUID teacherId, ConfirmationDecision decision, String comment) {
        }
        return UpstreamCalls.call(CORE, "change reply", () -> serviceClient.post()
                .uri("/api/internal/changes/{id}/reply", changeId)
                .contentType(MediaType.APPLICATION_JSON)
                .body(new ReplyRequest(teacherId, decision, comment))
                .retrieve().body(ChangeSummary.class));
    }

    @Override
    public TeacherStatus teacherStatus(UUID teacherId) {
        record InternalTeacher(UUID id, boolean active) {
        }
        try {
            InternalTeacher teacher = UpstreamCalls.call(CORE, "teacher", () -> serviceClient.get()
                    .uri("/api/internal/teachers/{id}", teacherId)
                    .retrieve().body(InternalTeacher.class));
            return teacher != null && teacher.active() ? TeacherStatus.ACTIVE : TeacherStatus.INACTIVE;
        } catch (UpstreamRejectedException e) {
            if (e.status() == 404) {
                return TeacherStatus.GONE;
            }
            throw e;
        }
    }

    /** An unknown teacher or account is an empty list; a 404 means core has no such endpoint (an older core). */
    @Override
    public List<MailRecipient> mailRecipients(MailRecipientQuery query) {
        List<MailRecipient> recipients = UpstreamCalls.call(CORE, "mail recipients", () -> serviceClient.get()
                .uri(uri -> uri.path("/api/internal/mail-recipients").queryParam(query.parameter(), query.value())
                        .build())
                .retrieve().body(new ParameterizedTypeReference<List<MailRecipient>>() {
                }));
        return recipients == null ? List.of() : recipients;
    }

    @Override
    public Optional<LinkedStudent> studentByAccount(UUID accountId) {
        try {
            return Optional.ofNullable(UpstreamCalls.call(CORE, "student by account", () -> serviceClient.get()
                    .uri("/api/internal/notify/students/by-account/{accountId}", accountId)
                    .retrieve().body(LinkedStudent.class)));
        } catch (UpstreamRejectedException e) {
            if (e.status() == 404) {
                return Optional.empty();
            }
            throw e;
        }
    }

    @Override
    public Optional<StudentDigest> studentDigest(UUID studentId, Instant since) {
        return orEmptyOn404(() -> UpstreamCalls.call(CORE, "student digest", () -> serviceClient.get()
                .uri(uri -> uri.path("/api/internal/notify/students/{studentId}/digest")
                        .queryParam("since", since.toString()).build(studentId))
                .retrieve().body(StudentDigest.class)));
    }

    @Override
    public Optional<SubstitutionStudents> substitutionStudents(UUID changeId) {
        return orEmptyOn404(() -> UpstreamCalls.call(CORE, "substitution students", () -> serviceClient.get()
                .uri("/api/internal/notify/substitutions/{changeId}/students", changeId)
                .retrieve().body(SubstitutionStudents.class)));
    }

    @Override
    public Optional<StudentBotSummary> studentBotSummary(UUID studentId) {
        return orEmptyOn404(() -> UpstreamCalls.call(CORE, "student bot summary", () -> serviceClient.get()
                .uri("/api/internal/notify/students/{studentId}/bot-summary", studentId)
                .retrieve().body(StudentBotSummary.class)));
    }

    /** A 404 of an internal read means «no such student or change»; other refusals stay errors. */
    private static <T> Optional<T> orEmptyOn404(java.util.function.Supplier<T> call) {
        try {
            return Optional.ofNullable(call.get());
        } catch (UpstreamRejectedException e) {
            if (e.status() == 404) {
                return Optional.empty();
            }
            throw e;
        }
    }

    @Override
    public void reportAbsence(AbsenceReport report) {
        UpstreamCalls.run(CORE, "absence", () -> serviceClient.post()
                .uri("/api/internal/absences")
                .contentType(MediaType.APPLICATION_JSON)
                .body(report)
                .retrieve().toBodilessEntity());
    }
}
