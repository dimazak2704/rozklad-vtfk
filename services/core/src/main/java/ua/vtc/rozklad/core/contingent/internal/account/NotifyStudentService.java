package ua.vtc.rozklad.core.contingent.internal.account;

import java.time.Clock;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.NotifyStudentDto;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * The student behind a sign-in account for notification (Telegram binding and the re-check before every send, lane
 * 1-4a): one statement, no call to {@code auth}. Carries only what the bot needs: the first name for the greeting and
 * today's group.
 */
@Service
public class NotifyStudentService {

    private final StudentAccountStore store;
    private final Clock clock;

    public NotifyStudentService(StudentAccountStore store, Clock clock) {
        this.store = store;
        this.clock = clock;
    }

    /** @throws NotFoundException no student is linked to the account */
    @Transactional(readOnly = true)
    public NotifyStudentDto byAccount(UUID accountId) {
        return store.linkedStudent(accountId, LocalDate.now(clock))
                .map(student -> new NotifyStudentDto(student.studentId(), accountId, student.firstName(),
                        student.groupId(), student.groupCode(), student.groupId() != null,
                        student.disabledBy() == null))
                .orElseThrow(() -> new NotFoundException("Студента з цим обліковим записом не знайдено"));
    }
}
