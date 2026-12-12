package ua.vtc.rozklad.core.contingent.internal.account;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.AccountAction;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountStatesDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.GroupAccountsDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountRowDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.StudentAccountStateDto;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountStore.DisabledBy;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountStore.StudentRow;
import ua.vtc.rozklad.core.identity.AccountProvisioning;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountRequest;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.identity.AccountProvisioning.ExistingAccount;
import ua.vtc.rozklad.core.identity.AccountProvisioning.Provisioned;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.Roles;

/**
 * Student accounts (S-01, lane 1-3a): grants a whole group or one student a Google sign-in account by the contingent
 * e-mail, switches one off, and reports the account state of a roster.
 *
 * <p>Rules: an e-mail of a staff account is never given to a student (DEC-15, 409 {@code ACCOUNT_IS_STAFF}); an
 * existing student account with the e-mail is linked instead of creating a second one; the new account's id is derived
 * from the student id ({@link #accountIdOf}), so a rerun, a retry after a timeout or two admins at once still make one
 * account. {@code auth} is asked before any row is locked; the links are then written in one short transaction that
 * locks the students in id order and links only a student who still has no account.
 */
@Service
public class StudentAccountService {

    static final String ACCOUNT_IS_STAFF = "ACCOUNT_IS_STAFF";
    static final String ACCOUNT_LINKED_ELSEWHERE = "ACCOUNT_LINKED_ELSEWHERE";
    static final String EMAIL_IN_USE = "EMAIL_IN_USE";
    static final String ACCOUNT_REFUSED = "ACCOUNT_REFUSED";
    static final String STUDENT_EMAIL_REQUIRED = "STUDENT_EMAIL_REQUIRED";
    static final String STUDENT_NOT_STUDYING = "STUDENT_NOT_STUDYING";
    private static final Logger log = LoggerFactory.getLogger(StudentAccountService.class);

    private final StudentAccountStore store;
    private final AccountProvisioning provisioning;
    private final TransactionTemplate writes;
    private final TransactionTemplate reads;
    private final Clock clock;

    public StudentAccountService(StudentAccountStore store, AccountProvisioning provisioning,
                                 PlatformTransactionManager transactions, Clock clock) {
        this.store = store;
        this.provisioning = provisioning;
        this.writes = new TransactionTemplate(transactions);
        this.reads = new TransactionTemplate(transactions);
        this.reads.setReadOnly(true);
        this.clock = clock;
    }

    /** The id of the account core creates for the student: stable, so creating it again is a no-op in {@code auth}. */
    static UUID accountIdOf(UUID studentId) {
        return UUID.nameUUIDFromBytes(("rozklad:student-account:" + studentId).getBytes(StandardCharsets.UTF_8));
    }

    /**
     * The account state of every student of the group's roster today: one statement for the roster and one call to
     * {@code auth} for the linked accounts.
     *
     * @throws NotFoundException no such group
     */
    public GroupAccountStatesDto groupStates(UUID groupId) {
        LocalDate today = LocalDate.now(clock);
        Roster roster = roster(groupId, today);
        Map<UUID, AccountState> states = states(roster.rows());
        return new GroupAccountStatesDto(groupId, roster.code(), roster.rows().stream()
                .map(row -> new StudentAccountStateDto(row.ref().id(), row.accountId(), stateOf(row, states)))
                .toList());
    }

    /**
     * «Надати доступ групі»: plans (dry run) or performs the grant for the group's roster today. A dry run reads three
     * statements at most and changes nothing; a real run adds the row lock and one batched link (plus one statement per
     * re-enabled account). Each student gets their own outcome, so one conflict with {@code auth} never stops the
     * others.
     *
     * @throws NotFoundException      no such group
     * @throws ErrorResponseException 503 when {@code auth} cannot be asked; 409 {@code ACCOUNT_LINKED_ELSEWHERE} when a
     *                                parallel link took one of the accounts (nothing of this run is linked then)
     */
    public GroupAccountsDto grantGroup(UUID groupId, boolean dryRun, String actor) {
        LocalDate today = LocalDate.now(clock);
        Roster roster = roster(groupId, today);
        Map<UUID, Planned> plan = plan(roster.rows());
        if (!dryRun) {
            perform(roster.rows(), plan);
            log.info("Student accounts of group {} granted by {}: {}", groupId, actor, counts(plan.values()));
        }
        Map<UUID, AccountState> states = dryRun ? null : states(linkedAfter(roster.rows(), plan));
        List<StudentAccountRowDto> rows = new ArrayList<>(roster.rows().size());
        for (StudentRow row : roster.rows()) {
            Planned planned = plan.get(row.ref().id());
            UUID accountId = dryRun ? row.accountId() : planned.linkedAccount(row);
            // Map.of() не приймає null-ключ: стан питаємо лише для прив'язаного облікового запису
            AccountState state = accountId == null ? AccountState.NONE
                    : dryRun ? planned.stateBefore() : states.getOrDefault(accountId, AccountState.NONE);
            rows.add(new StudentAccountRowDto(row.ref().id(), row.ref().lastName(), row.ref().firstName(),
                    row.ref().middleName(), row.email(), accountId, state, planned.action(), planned.problem()));
        }
        return new GroupAccountsDto(groupId, roster.code(), dryRun, counts(plan.values()), rows);
    }

    /**
     * Grants one student an account: links or creates it, or switches a disabled one on again (also one an admin
     * disabled). The student must study now or be enrolled for later.
     *
     * @throws NotFoundException      no such student
     * @throws BusinessRuleException  422 {@code STUDENT_EMAIL_REQUIRED} or {@code STUDENT_NOT_STUDYING}
     * @throws ErrorResponseException 409 {@code ACCOUNT_IS_STAFF}, {@code EMAIL_IN_USE},
     *                                {@code ACCOUNT_LINKED_ELSEWHERE} or {@code ACCOUNT_REFUSED}; 503 without
     *                                {@code auth}
     */
    public StudentAccountDto grant(UUID studentId, String actor) {
        LocalDate today = LocalDate.now(clock);
        StudentRow row = student(studentId, today);
        if (!row.studying() && !row.upcoming()) {
            throw new BusinessRuleException(STUDENT_NOT_STUDYING,
                    "Студент зараз не навчається: доступ можна надати лише тому, хто навчається або зарахований.");
        }
        Planned planned = plan(List.of(row)).get(studentId);
        switch (planned.action()) {
            case KEEP_DISABLED -> planned = planned.with(AccountAction.ENABLE);
            case NO_EMAIL -> throw new BusinessRuleException(STUDENT_EMAIL_REQUIRED,
                    "Вкажіть e-mail студента: вхід можливий лише через Google з цією адресою.");
            case STAFF_EMAIL -> throw conflict(ACCOUNT_IS_STAFF,
                    "Цей e-mail належить працівникові коледжу: студентові такий обліковий запис надати не можна.");
            case EMAIL_IN_USE -> throw conflict(EMAIL_IN_USE,
                    "Цей e-mail уже використовує інший обліковий запис. Перевірте адресу студента.");
            default -> {
                // CREATE, LINK, ENABLE, KEEP виконуються нижче
            }
        }
        Map<UUID, Planned> plan = new HashMap<>(Map.of(studentId, planned));
        perform(List.of(row), plan);
        Planned done = plan.get(studentId);
        if (done.action() == AccountAction.FAILED) {
            if (Provisioned.ROLE_MISMATCH.equals(done.problem()) || "email-taken".equals(done.problem())) {
                throw conflict(EMAIL_IN_USE,
                        "Цей e-mail уже використовує інший обліковий запис. Перевірте адресу студента.");
            }
            throw conflict(ACCOUNT_REFUSED, "Сервіс входу не створив обліковий запис (" + done.problem() + ").");
        }
        log.info("Student account of {} granted by {}: {}", studentId, actor, done.action());
        return current(studentId, today, done.action());
    }

    /**
     * Switches the student's account off and ends its sessions; the link stays, so a later grant switches the same
     * account on again. The lifecycle job never switches it on by itself. Idempotent; a student without an account
     * gets {@code NONE} back.
     *
     * @throws NotFoundException      no such student
     * @throws ErrorResponseException 503 without {@code auth}
     */
    public StudentAccountDto revoke(UUID studentId, String actor) {
        LocalDate today = LocalDate.now(clock);
        StudentRow row = student(studentId, today);
        if (row.accountId() == null) {
            return new StudentAccountDto(studentId, null, AccountState.NONE, AccountAction.KEEP, row.version());
        }
        // спершу вимикаємо в auth: якщо він недоступний, позначка не з'явиться і стан лишиться правдивим
        provisioning.disable(row.accountId());
        writes.executeWithoutResult(status ->
                store.markDisabled(studentId, row.accountId(), DisabledBy.ADMIN, clock.instant(), false));
        log.info("Student account of {} disabled by {}", studentId, actor);
        return current(studentId, today, AccountAction.DISABLE);
    }

    private Roster roster(UUID groupId, LocalDate today) {
        return reads.execute(status -> {
            String code = store.groupCode(groupId).orElseThrow(() -> NotFoundException.of("Групу", groupId));
            return new Roster(code, store.rosterOn(groupId, today));
        });
    }

    private StudentRow student(UUID studentId, LocalDate today) {
        return reads.execute(status -> store.student(studentId, today))
                .orElseThrow(() -> NotFoundException.of("Студента", studentId));
    }

    private StudentAccountDto current(UUID studentId, LocalDate today, AccountAction action) {
        StudentRow row = student(studentId, today);
        AccountState state = row.accountId() == null ? AccountState.NONE
                : provisioning.states(List.of(row.accountId())).getOrDefault(row.accountId(), AccountState.NONE);
        return new StudentAccountDto(studentId, row.accountId(), state, action, row.version());
    }

    /** One call to {@code auth} for the linked accounts, one for the e-mails of the unlinked, one statement. */
    private Map<UUID, Planned> plan(List<StudentRow> rows) {
        Map<UUID, AccountState> states = states(rows);
        List<String> emails = rows.stream().filter(row -> row.accountId() == null && hasEmail(row))
                .map(row -> key(row.email())).toList();
        Map<String, ExistingAccount> existing = emails.isEmpty() ? Map.of() : provisioning.findByEmails(emails);
        List<UUID> adoptable = existing.values().stream()
                .filter(account -> !account.isStaff() && account.hasRole(Roles.STUDENT))
                .map(ExistingAccount::id).toList();
        Map<UUID, UUID> linkedTo = adoptable.isEmpty() ? Map.of()
                : reads.execute(status -> store.studentsLinkedTo(adoptable));
        Map<UUID, Planned> plan = new LinkedHashMap<>();
        for (StudentRow row : rows) {
            plan.put(row.ref().id(), decide(row, states, existing, linkedTo));
        }
        return plan;
    }

    static Planned decide(StudentRow row, Map<UUID, AccountState> states, Map<String, ExistingAccount> existing,
                          Map<UUID, UUID> linkedTo) {
        if (row.accountId() != null) {
            AccountState state = states.getOrDefault(row.accountId(), AccountState.NONE);
            return switch (state) {
                // auth втратив обліковий запис: створюємо знову з тим самим id, щоб зв'язок лишився
                case NONE -> hasEmail(row) ? new Planned(AccountAction.CREATE, state, row.accountId(), null)
                        : new Planned(AccountAction.NO_EMAIL, state, null, null);
                case DISABLED -> new Planned(row.disabledBy() == DisabledBy.LIFECYCLE ? AccountAction.ENABLE
                        : AccountAction.KEEP_DISABLED, state, row.accountId(), null);
                case GRANTED, SIGNED_IN -> new Planned(AccountAction.KEEP, state, row.accountId(), null);
            };
        }
        if (!hasEmail(row)) {
            return new Planned(AccountAction.NO_EMAIL, AccountState.NONE, null, null);
        }
        ExistingAccount account = existing.get(key(row.email()));
        if (account == null) {
            return new Planned(AccountAction.CREATE, AccountState.NONE, accountIdOf(row.ref().id()), null);
        }
        if (account.isStaff()) {
            return new Planned(AccountAction.STAFF_EMAIL, AccountState.NONE, null, null);
        }
        UUID owner = linkedTo.get(account.id());
        if (!account.hasRole(Roles.STUDENT) || owner != null && !owner.equals(row.ref().id())) {
            return new Planned(AccountAction.EMAIL_IN_USE, AccountState.NONE, null, null);
        }
        return new Planned(AccountAction.LINK, AccountState.NONE, account.id(), null);
    }

    /** Calls {@code auth} for the creates and the re-enables, then links in one transaction; updates the plan. */
    private void perform(List<StudentRow> rows, Map<UUID, Planned> plan) {
        Map<UUID, StudentRow> byId = new HashMap<>();
        rows.forEach(row -> byId.put(row.ref().id(), row));
        List<AccountRequest> creates = new ArrayList<>();
        List<UUID> createdFor = new ArrayList<>();
        plan.forEach((studentId, planned) -> {
            if (planned.action() == AccountAction.CREATE) {
                StudentRow row = byId.get(studentId);
                creates.add(new AccountRequest(planned.account(), key(row.email()), row.ref().fullName(),
                        Roles.STUDENT));
                createdFor.add(studentId);
            }
        });
        if (!creates.isEmpty()) {
            List<Provisioned> results = provisioning.ensureAccounts(creates);
            for (int i = 0; i < results.size(); i++) {
                Provisioned result = results.get(i);
                if (!result.succeeded()) {
                    UUID studentId = createdFor.get(i);
                    plan.put(studentId, new Planned(AccountAction.FAILED, AccountState.NONE, null, result.refusal()));
                }
            }
        }
        plan.forEach((studentId, planned) -> {
            if (planned.action() == AccountAction.ENABLE) {
                provisioning.enable(planned.account());
            }
        });
        writes.executeWithoutResult(status -> link(plan));
    }

    private void link(Map<UUID, Planned> plan) {
        List<UUID> touched = plan.entrySet().stream().filter(entry -> entry.getValue().changesRow())
                .map(Map.Entry::getKey).toList();
        if (touched.isEmpty()) {
            return;
        }
        Map<UUID, Optional<UUID>> current = store.lockAccounts(touched);
        Map<UUID, UUID> links = new LinkedHashMap<>();
        for (UUID studentId : touched) {
            Planned planned = plan.get(studentId);
            Optional<UUID> linked = current.getOrDefault(studentId, Optional.empty());
            if (planned.action() == AccountAction.ENABLE) {
                store.clearDisabled(studentId, planned.account(), null);
            } else if (linked.isEmpty()) {
                links.put(studentId, planned.account());
            } else if (!linked.get().equals(planned.account())) {
                // інший адміністратор щойно прив'язав інший обліковий запис: залишаємо його
                plan.put(studentId, new Planned(AccountAction.KEEP, planned.stateBefore(), linked.get(), null));
                log.warn("Student {} got account {} meanwhile; account {} stays unlinked", studentId,
                        linked.get(), planned.account());
            }
        }
        if (links.isEmpty()) {
            return;
        }
        try {
            // рядки вже заблоковані, тож пакетне оновлення зачепить саме тих, у кого немає облікового запису
            store.link(links, clock.instant());
        } catch (DataIntegrityViolationException raced) {
            throw conflict(ACCOUNT_LINKED_ELSEWHERE,
                    "Обліковий запис щойно прив'язали до іншого студента. Повторіть дію.");
        }
    }

    private Map<UUID, AccountState> states(Collection<StudentRow> rows) {
        List<UUID> linked = rows.stream().map(StudentRow::accountId).filter(id -> id != null).toList();
        return linked.isEmpty() ? Map.of() : provisioning.states(linked);
    }

    private static List<StudentRow> linkedAfter(List<StudentRow> rows, Map<UUID, Planned> plan) {
        return rows.stream().map(row -> {
            UUID accountId = plan.get(row.ref().id()).linkedAccount(row);
            return new StudentRow(row.ref(), row.email(), accountId, row.disabledBy(), row.version(), row.studying(),
                    row.upcoming());
        }).toList();
    }

    private static AccountState stateOf(StudentRow row, Map<UUID, AccountState> states) {
        return row.accountId() == null ? AccountState.NONE : states.getOrDefault(row.accountId(), AccountState.NONE);
    }

    private static Map<AccountAction, Integer> counts(Collection<Planned> planned) {
        Map<AccountAction, Integer> counts = new EnumMap<>(AccountAction.class);
        for (AccountAction action : AccountAction.values()) {
            counts.put(action, 0);
        }
        planned.forEach(p -> counts.merge(p.action(), 1, Integer::sum));
        return counts;
    }

    private static boolean hasEmail(StudentRow row) {
        return row.email() != null && !row.email().isBlank();
    }

    private static String key(String email) {
        return email.strip().toLowerCase(Locale.ROOT);
    }

    static ErrorResponseException conflict(String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        body.setType(URI.create("urn:rozklad:problem:conflict"));
        body.setTitle("Конфлікт");
        body.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    private record Roster(String code, List<StudentRow> rows) {
    }

    /**
     * The action for one student.
     *
     * @param account the account to create, link or enable ({@code null} when none)
     */
    record Planned(AccountAction action, AccountState stateBefore, UUID account, String problem) {

        Planned with(AccountAction other) {
            return new Planned(other, stateBefore, account, problem);
        }

        /** The action writes the student's row: links an account or lifts the disabled marker. */
        boolean changesRow() {
            return action == AccountAction.CREATE || action == AccountAction.LINK || action == AccountAction.ENABLE;
        }

        /** The account linked to the student after this action ({@code account} is only set for a linked one). */
        UUID linkedAccount(StudentRow row) {
            return account != null ? account : row.accountId();
        }
    }
}
