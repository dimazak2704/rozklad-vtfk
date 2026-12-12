package ua.vtc.rozklad.notification.binding.internal;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.web.FieldValidationException;

/**
 * Which students of a group have their own Telegram chat (diploma lane 3-3b, the curator's access panel C-08):
 * {@code GET /api/internal/bindings/students?groupId=&studentId=…}, SERVICE_CORE only ({@code SecurityConfig}); the
 * gateway never routes {@code /api/internal/**}.
 *
 * <p>Answers the {@code STUDENT} bindings whose group is {@code groupId} or whose student is one of the
 * {@code studentId} values (core passes the roster, so a student whose binding still names an earlier group is not
 * missed). Ids only, no chat ids and no Telegram names: the curator learns that a chat exists, nothing about it.
 * At most {@value #MAX_STUDENTS} student ids; more, or no {@code groupId}, is 400.
 */
@RestController
@RequestMapping("/api/internal/bindings")
@Tag(name = "Прив'язки Telegram (внутрішнє)")
public class StudentBindingsInternalController {

    /** Larger than any group; a longer list is a client error. */
    static final int MAX_STUDENTS = 200;

    private final EntityManager entityManager;

    public StudentBindingsInternalController(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    @GetMapping("/students")
    @Operation(summary = "Студенти групи з особистим чатом Telegram (лише SERVICE_CORE)")
    @Transactional(readOnly = true)
    public ResponseEntity<StudentBindingsDto> students(@RequestParam UUID groupId,
                                                       @RequestParam(name = "studentId", required = false)
                                                       Set<UUID> studentIds) {
        Set<UUID> roster = studentIds == null ? Set.of() : studentIds;
        if (roster.size() > MAX_STUDENTS) {
            throw new FieldValidationException("studentId", "Не більше " + MAX_STUDENTS + " студентів за запит.");
        }
        List<ChatBinding> found = roster.isEmpty()
                ? entityManager.createQuery("""
                                select b from ChatBinding b where b.type = :type and b.groupId = :groupId""",
                        ChatBinding.class)
                .setParameter("type", BindingType.STUDENT)
                .setParameter("groupId", groupId)
                .getResultList()
                : entityManager.createQuery("""
                                select b from ChatBinding b
                                where b.type = :type and (b.groupId = :groupId or b.studentId in :students)""",
                        ChatBinding.class)
                .setParameter("type", BindingType.STUDENT)
                .setParameter("groupId", groupId)
                .setParameter("students", roster)
                .getResultList();
        // один чат на студента (ChatBindings це гарантує); про всяк випадок лишаємо найновіший
        Map<UUID, StudentBindingDto> byStudent = new LinkedHashMap<>();
        found.stream()
                .sorted(Comparator.comparing(ChatBinding::getCreatedAt).reversed())
                .forEach(binding -> byStudent.putIfAbsent(binding.getStudentId(), new StudentBindingDto(
                        binding.getStudentId(), binding.getAccountId(), binding.getCreatedAt())));
        List<StudentBindingDto> students = byStudent.values().stream()
                .sorted(Comparator.comparing(StudentBindingDto::studentId))
                .toList();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new StudentBindingsDto(groupId, students));
    }

    /** The answer: the students with a bound private chat, by id. */
    public record StudentBindingsDto(UUID groupId, List<StudentBindingDto> students) {
    }

    /**
     * One student's chat.
     *
     * @param accountId the sign-in account that linked it
     * @param linkedAt  when the chat was bound
     */
    public record StudentBindingDto(UUID studentId, UUID accountId, Instant linkedAt) {
    }
}
