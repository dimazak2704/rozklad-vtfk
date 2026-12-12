package ua.vtc.rozklad.core.curator.internal.access;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.contingent.StudentClaims;
import ua.vtc.rozklad.core.contingent.StudentClaims.IssuedClaim;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.internal.access.AccessRoster.Claim;
import ua.vtc.rozklad.core.curator.internal.access.AccessRoster.Group;
import ua.vtc.rozklad.core.curator.internal.access.AccessRoster.Row;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.AccessStage;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.ClaimState;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.CountsDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.GroupRefDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.StudentAccessDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.access.StudentAccessDtos.TelegramState;
import ua.vtc.rozklad.core.identity.AccountProvisioning;
import ua.vtc.rozklad.core.identity.AccountProvisioning.AccountState;
import ua.vtc.rozklad.core.shared.FeatureProperties;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.time.StandClock;

/**
 * The curator's access panel (C-08, lane 3-3b): who of the group's roster today is in the cabinet, who was invited,
 * who cannot sign in yet and who has the bot in a private chat; and claim codes the curator issues for own students
 * (S-02, DEC-21) through the contingent's {@link StudentClaims}.
 *
 * <p>Scope as in every curator view (DEC-05): the group's curator and the admin; a group or student outside it is a
 * plain 404. The panel reads two statements, asks auth once for the account states (503 {@code IDENTITY_UNAVAILABLE}
 * when it cannot) and notification once for the Telegram chats (when the bot is on; if notification fails, the panel
 * still answers with {@link TelegramState#UNAVAILABLE}). The remote calls run outside any transaction.
 */
@Service
public class StudentAccessService {

    private static final Logger log = LoggerFactory.getLogger(StudentAccessService.class);

    private final AccessRoster roster;
    private final AccountProvisioning accounts;
    private final TelegramBindings telegram;
    private final StudentClaims claims;
    private final FeatureProperties features;
    private final TransactionTemplate reads;
    /** The domain clock: whose roster is today. */
    private final Clock clock;
    /** Real time for the code's expiry: auth checks it against real time, not the stand time. */
    private final Clock realClock;

    StudentAccessService(AccessRoster roster, AccountProvisioning accounts, TelegramBindings telegram,
                         StudentClaims claims, FeatureProperties features, PlatformTransactionManager transactions,
                         Clock clock) {
        this.roster = roster;
        this.accounts = accounts;
        this.telegram = telegram;
        this.claims = claims;
        this.features = features;
        this.reads = new TransactionTemplate(transactions);
        this.reads.setReadOnly(true);
        this.clock = clock;
        this.realClock = StandClock.real(clock);
    }

    /**
     * The roster of the group today with each student's access stage, in roster order.
     *
     * @throws NotFoundException a group the caller does not curate (an admin opens any), or an unknown id
     * @throws org.springframework.web.ErrorResponseException 503 when auth cannot tell the account states
     */
    public GroupAccessDto panel(UUID groupId, CurrentUser user) {
        LocalDate today = LocalDate.now(clock);
        Snapshot snapshot = Objects.requireNonNull(reads.execute(status -> {
            Group group = roster.group(groupId, user).orElseThrow(StudentAccessService::groupNotFound);
            return new Snapshot(group, roster.roster(group.id(), today));
        }));
        List<Row> rows = new ArrayList<>(snapshot.rows());
        rows.sort((a, b) -> StudentRef.ROSTER_ORDER.compare(a.student(), b.student()));

        List<UUID> linkedAccounts = rows.stream().map(Row::accountId).filter(Objects::nonNull).toList();
        Map<UUID, AccountState> states = linkedAccounts.isEmpty() ? Map.of() : accounts.states(linkedAccounts);

        TelegramState telegramState = TelegramState.OFF;
        Set<UUID> chats = Set.of();
        if (features.telegram() && !rows.isEmpty()) {
            try {
                chats = telegram.linkedStudents(snapshot.group().id(),
                        rows.stream().map(row -> row.student().id()).toList());
                telegramState = TelegramState.CHECKED;
            } catch (TelegramBindings.Unavailable e) {
                log.warn("Telegram chats of group {} not checked: {}", snapshot.group().id(), e.getMessage());
                telegramState = TelegramState.UNAVAILABLE;
            }
        } else if (features.telegram()) {
            telegramState = TelegramState.CHECKED;
        }

        Instant now = realClock.instant();
        Map<AccessStage, Integer> counts = new EnumMap<>(AccessStage.class);
        int withChat = 0;
        List<StudentAccessDto> students = new ArrayList<>(rows.size());
        for (Row row : rows) {
            AccountState account = row.accountId() == null ? AccountState.NONE
                    : states.getOrDefault(row.accountId(), AccountState.NONE);
            ClaimDto claim = claim(row.claim(), now);
            AccessStage stage = stage(account, claim);
            counts.merge(stage, 1, Integer::sum);
            Boolean chat = telegramState == TelegramState.CHECKED ? chats.contains(row.student().id()) : null;
            if (Boolean.TRUE.equals(chat)) {
                withChat++;
            }
            StudentRef ref = row.student();
            students.add(new StudentAccessDto(new StudentDto(ref.id(), ref.shortName(), ref.fullName()), stage,
                    account, row.hasEmail(), claim, chat));
        }
        CountsDto totals = new CountsDto(rows.size(), counts.getOrDefault(AccessStage.CONNECTED, 0),
                counts.getOrDefault(AccessStage.INVITED, 0), counts.getOrDefault(AccessStage.NO_ACCESS, 0),
                counts.getOrDefault(AccessStage.DISABLED, 0), withChat);
        return new GroupAccessDto(new GroupRefDto(snapshot.group().id(), snapshot.group().code()), today, totals,
                telegramState, students);
    }

    /**
     * A new claim code for a student of a group the caller curates today (an admin: of any group); the previous code
     * stops working. The code is in the answer only.
     *
     * @throws NotFoundException the student is in none of the caller's groups today, or unknown
     * @throws org.springframework.web.ErrorResponseException the refusals of {@link StudentClaims#issue} (409 already
     *         signed in, staff or disabled account; 503 auth unavailable)
     */
    public IssuedClaim issueClaim(UUID studentId, CurrentUser user) {
        LocalDate today = LocalDate.now(clock);
        Group group = reads.execute(status -> roster.studentGroup(studentId, today, user))
                .orElseThrow(StudentAccessService::studentNotFound);
        IssuedClaim issued = claims.issue(studentId, user.username());
        log.info("Claim code {} for student {} of group {} issued in the curator's panel by {}", issued.claimId(),
                studentId, group.id(), user.username());
        return issued;
    }

    /** Signed in wins; then switched off; then any way in (a granted account or an open code); else none. */
    static AccessStage stage(AccountState account, ClaimDto claim) {
        return switch (account) {
            case SIGNED_IN -> AccessStage.CONNECTED;
            case DISABLED -> AccessStage.DISABLED;
            case GRANTED -> AccessStage.INVITED;
            case NONE -> claim != null && claim.state() == ClaimState.OPEN ? AccessStage.INVITED : AccessStage.NO_ACCESS;
        };
    }

    static ClaimDto claim(Claim claim, Instant now) {
        if (claim == null) {
            return null;
        }
        ClaimState state = claim.revokedAt() != null ? ClaimState.REVOKED
                : now.isBefore(claim.expiresAt()) ? ClaimState.OPEN : ClaimState.EXPIRED;
        return new ClaimDto(state, claim.expiresAt(), claim.createdAt());
    }

    static NotFoundException groupNotFound() {
        return new NotFoundException("Групу не знайдено або ви не є її куратором.");
    }

    static NotFoundException studentNotFound() {
        return new NotFoundException("Студента не знайдено серед ваших груп.");
    }

    private record Snapshot(Group group, List<Row> rows) {
    }
}
