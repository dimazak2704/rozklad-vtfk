package ua.vtc.rozklad.notification.email;

import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.config.StandClock;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.email.EmailMessage.Recipient;
import ua.vtc.rozklad.notification.email.EmailRetryPolicy.Decision;
import ua.vtc.rozklad.notification.email.MailModels.MailModel;
import ua.vtc.rozklad.notification.email.MailModels.OrderMail;
import ua.vtc.rozklad.notification.email.MailModels.SubstitutionMail;

/**
 * Step one of the worker: turns due intents into letters. It asks core who the people are, keeps those
 * with a verified address who did not switch the kind off, renders one letter per person and stores it. core
 * unreachable ⇒ the intent is retried with backoff; Telegram is not affected.
 *
 * <p>Letters about one change to one person settle: a new letter replaces the earlier ones still waiting
 * (status SUPERSEDED), a change while the first letter still waits, or after it could not be delivered, gives one
 * letter of the first kind with the final details, and a cancellation is sent only to a person who knows of the
 * change: a letter reached him, or he had answered it in the cabinet or Telegram before his letter left — a notice
 * cancelled within the settle delay sends nothing. What reached him counts only since the last cancellation he
 * got: a change that went to another teacher and came back starts afresh. The person's settings are checked
 * against the kind the letter is finally written as (a change folded into a waiting notice is a notice). What
 * changed is told against what he last read, not against the letters that never left: nothing when it reads the same.
 *
 * <p>A teacher's letters about one order settle too: a correction replaces the letters that have not left yet. If
 * none about the order was sent, he gets an ordinary letter with his rows as they stand now; otherwise a corrected
 * one with everything that changed since the last letter he got, or nothing when the corrections cancelled out.
 *
 * <p>While an earlier letter about the same is being sent by another worker the intent waits: only its outcome tells
 * what the person knows.
 */
@Component
public class EmailExpander {

    private static final Logger log = LoggerFactory.getLogger(EmailExpander.class);
    private static final Set<EmailKind> CHANGE_KINDS = EnumSet.of(EmailKind.SUBSTITUTION_NOTICE,
            EmailKind.SUBSTITUTION_REQUEST, EmailKind.SUBSTITUTION_CHANGED, EmailKind.SUBSTITUTION_CANCELLED,
            EmailKind.SUBSTITUTION_REMINDER);
    /** The letters that tell a teacher of a change for the first time. */
    static final Set<EmailKind> FIRST_KINDS = EnumSet.of(EmailKind.SUBSTITUTION_NOTICE,
            EmailKind.SUBSTITUTION_REQUEST);
    private static final Set<EmailKind> ORDER_KINDS = EnumSet.of(EmailKind.ORDER_TEACHER);
    /** How soon to look again at a letter that is being sent right now. */
    private static final Duration SENDING_WAIT = Duration.ofSeconds(10);
    private static final String OPTED_OUT = "вимкнув такі листи";
    private static final String NOT_TOLD = "попередній лист про цю заміну не надходив";
    private static final String SAME_AS_READ = "для викладача нічого не змінилося";

    private final EmailNoticeRepository notices;
    private final EmailMessageRepository messages;
    private final EmailRecipients recipients;
    private final EmailPreferences preferences;
    private final MailTexts texts;
    private final MailTemplates templates;
    private final SubstitutionComparison comparison;
    private final EmailRetryPolicy retryPolicy;
    private final MailChannelProperties properties;
    private final EmailKinds kinds;
    private final TransactionTemplate transactions;
    private final JsonMapper json;
    private final Clock clock;
    /** The stand's time on a development stand: answer deadlines are told by it, the queue runs on the real one. */
    private final Clock domainClock;
    private final MeterRegistry meters;

    public EmailExpander(EmailNoticeRepository notices, EmailMessageRepository messages, EmailRecipients recipients,
                         EmailPreferences preferences, MailTexts texts, MailTemplates templates,
                         SubstitutionComparison comparison, EmailRetryPolicy retryPolicy,
                         MailChannelProperties properties, EmailKinds kinds, TransactionTemplate transactions, JsonMapper json,
                         Clock clock, MeterRegistry meters) {
        this.notices = notices;
        this.messages = messages;
        this.recipients = recipients;
        this.preferences = preferences;
        this.texts = texts;
        this.templates = templates;
        this.comparison = comparison;
        this.retryPolicy = retryPolicy;
        this.properties = properties;
        this.kinds = kinds;
        this.transactions = transactions;
        this.json = json;
        this.clock = StandClock.real(clock);
        this.domainClock = clock;
        this.meters = meters;
    }

    /** Claims due intents (lease) and expands them one by one. @return number of claimed intents */
    public int expandDue() {
        Instant now = clock.instant();
        List<EmailNotice> batch = Objects.requireNonNullElse(transactions.execute(tx -> {
            List<EmailNotice> due = notices.lockDue(now, properties.batchSize());
            due.forEach(notice -> notice.lease(now.plus(properties.lease()), now));
            return due;
        }), List.of());
        for (EmailNotice notice : batch) {
            expand(notice);
        }
        return batch.size();
    }

    /** Resolves the people outside any transaction (an HTTP call to core), then records the letters. */
    void expand(EmailNotice notice) {
        MailModel model;
        try {
            model = json.readValue(notice.getModel(), notice.getKind().model());
        } catch (JacksonException e) {
            log.error("E-mail intent {} ({}) has an unreadable model: {}", notice.getId(), notice.getKind(),
                    e.getOriginalMessage());
            finish(notice.getId(), n -> n.markFailed("Дані листа не вдалося прочитати.", clock.instant()));
            count("failed");
            return;
        }
        List<MailRecipient> people;
        try {
            people = recipients.of(notice);
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            Decision decision = retryPolicy.onRecipientsUnavailable(notice.getCreatedAt(), notice.getAttempts() + 1,
                    clock.instant());
            String error = "Не вдалося дізнатися адресатів у core: " + e.getMessage();
            log.warn("E-mail intent {} ({}): recipients unavailable: {}", notice.getId(), notice.getKind(),
                    e.getMessage());
            switch (decision) {
                case Decision.Retry retry -> finish(notice.getId(), n -> n.markRetry(error, retry.at(), clock.instant()));
                case Decision.Fail ignored -> finish(notice.getId(), n -> n.markFailed(error, clock.instant()));
            }
            count("recipients_unavailable");
            return;
        }
        Selection selection = select(notice, people);
        try {
            transactions.executeWithoutResult(tx -> record(notice.getId(), model, selection));
        } catch (RuntimeException e) {
            if (e instanceof DataAccessException || e instanceof TransactionException) {
                throw e;
            }
            // шаблон чи текст листа: повтор не допоможе
            log.error("E-mail intent {} ({}) could not be rendered", notice.getId(), notice.getKind(), e);
            finish(notice.getId(), n -> n.markFailed("Лист не вдалося сформувати: " + e.getMessage(),
                    clock.instant()));
            count("failed");
        }
    }

    /**
     * Who gets a letter; the others are counted and logged by account id (never by address). The settings of a
     * letter that settles are checked later, against the kind it is written as.
     */
    private Selection select(EmailNotice notice, List<MailRecipient> people) {
        EmailKind kind = notice.getKind();
        List<Recipient> targets = new ArrayList<>();
        List<String> skipped = new ArrayList<>();
        if (people.isEmpty()) {
            skipped.add(notice.getTarget() == EmailNoticeTarget.TEACHER
                    ? "викладач не має облікового запису" : "немає адресатів");
            log.info("E-mail {} ({}): nobody to write to ({})", notice.getId(), kind, notice.getTarget());
            count("no_address");
            return new Selection(targets, skipped, Map.of());
        }
        Map<UUID, EmailPreference> settings = preferences.of(people.stream().map(MailRecipient::accountId).toList());
        for (MailRecipient person : people) {
            MailAddresses.Verification address = MailAddresses.verify(person.email(), person.googleLinked(),
                    properties.trustedDomains());
            String reason = null;
            String outcome = null;
            if (!settles(notice) && !settings.get(person.accountId()).allows(kind, kinds)) {
                reason = OPTED_OUT;
                outcome = "opted_out";
            } else if (address.status() == MailAddresses.Status.MISSING) {
                reason = "немає e-mail";
                outcome = "no_address";
            } else if (!address.verified()) {
                reason = "адресу не підтверджено";
                outcome = "unverified";
            }
            if (reason != null) {
                log.info("E-mail {} ({}) skipped for account {}: {}", notice.getId(), kind, person.accountId(),
                        outcome);
                skipped.add(person.accountId() + ": " + reason);
                count(outcome);
                continue;
            }
            targets.add(new Recipient(person.accountId(), person.displayName(), address.address()));
        }
        return new Selection(targets, skipped, settings);
    }

    private static boolean settles(EmailNotice notice) {
        return notice.getKind().followsChange() && notice.getCorrelationId() != null;
    }

    private void record(UUID noticeId, MailModel model, Selection selection) {
        Instant now = clock.instant();
        EmailNotice notice = notices.findById(noticeId)
                .orElseThrow(() -> new IllegalStateException("E-mail intent disappeared: " + noticeId));
        Map<UUID, List<EmailMessage>> earlier = new HashMap<>();
        for (Recipient target : selection.targets()) {
            List<EmailMessage> letters = earlierLetters(notice, target);
            if (letters.stream().anyMatch(message -> message.getStatus().isPending() && message.isLeased(now))) {
                notice.defer(now.plus(SENDING_WAIT), now);
                return;
            }
            earlier.put(target.accountId(), letters);
        }
        int written = 0;
        List<String> notes = new ArrayList<>(selection.skipped());
        for (Recipient target : selection.targets()) {
            if (messages.existsByDedupKey(noticeId + ":" + target.accountId())) {
                continue;
            }
            Optional<EmailKind> kind;
            String notNeeded = NOT_TOLD;
            MailModel content = model;
            if (settles(notice)) {
                Settled settled = settle(notice, model, earlier.get(target.accountId()));
                kind = settled.kind();
                content = settled.content();
                notNeeded = settled.notNeeded();
                if (kind.isPresent() && !selection.settings().get(target.accountId()).allows(kind.get(), kinds)) {
                    // switched off: the letters still waiting stay as they are, as if this one never came
                    log.info("E-mail {} ({} as {}) skipped for account {}: opted_out", noticeId, notice.getKind(),
                            kind.get(), target.accountId());
                    notes.add(target.accountId() + ": " + OPTED_OUT);
                    count("opted_out");
                    continue;
                }
                supersede(settled.waiting(), now);
            } else if (model instanceof OrderMail order && order.whole() != null) {
                List<EmailMessage> letters = earlier.get(target.accountId());
                Optional<OrderMail> settled = settleOrder(order, letters);
                supersede(waiting(letters), now);
                if (settled.isEmpty()) {
                    notes.add(target.accountId() + ": у розпорядженні для викладача нічого не змінилося");
                    count("not_needed");
                    continue;
                }
                kind = Optional.of(notice.getKind());
                content = settled.get();
            } else {
                kind = Optional.of(notice.getKind());
            }
            if (kind.isEmpty()) {
                notes.add(target.accountId() + ": " + notNeeded);
                count("not_needed");
                continue;
            }
            Duration delay = kind.get().followsChange() ? properties.settleDelay() : Duration.ZERO;
            MailTemplates.Rendered letter = templates.render(texts.compose(kind.get(), content,
                    domainClock.instant().plus(delay)));
            messages.save(new EmailMessage(notice, kind.get(), target, letter, now.plus(delay), now));
            written++;
        }
        notice.markExpanded(notes.isEmpty() ? null : String.join("; ", notes), now);
        if (written > 0) {
            log.debug("E-mail intent {} ({}): {} letter(s) queued", noticeId, notice.getKind(), written);
        }
    }

    /** Letters of the same change or order to the same person, whatever became of them (locked, oldest first). */
    private List<EmailMessage> earlierLetters(EmailNotice notice, Recipient target) {
        Set<EmailKind> same = settles(notice) ? CHANGE_KINDS : ORDER_KINDS;
        return notice.getCorrelationId() == null || !same.contains(notice.getKind()) ? List.of()
                : messages.lockEarlier(notice.getCorrelationId(), target.accountId(), same,
                        EnumSet.allOf(EmailMessageStatus.class));
    }

    private static List<EmailMessage> waiting(List<EmailMessage> earlier) {
        return earlier.stream().filter(message -> message.getStatus().isPending()).toList();
    }

    private void supersede(List<EmailMessage> waiting, Instant now) {
        waiting.forEach(message -> {
            message.markSuperseded(now);
            count("superseded");
        });
    }

    /**
     * What the earlier letters of the change make of the new one: its kind (empty = nothing to send), its content and
     * the letters still waiting, which it replaces. The person knows of the change when a letter reached him, when he had
     * answered it, or when a «changed» letter waits or failed: that kind is written only to a person who knows.
     */
    private Settled settle(EmailNotice notice, MailModel model, List<EmailMessage> earlier) {
        List<EmailMessage> waiting = waiting(earlier);
        // лише те, що дійшло після останнього скасування: заміна пішла до іншого й повернулась — рахунок наново
        int lastCancellation = -1;
        for (int i = 0; i < earlier.size(); i++) {
            if (earlier.get(i).getKind() == EmailKind.SUBSTITUTION_CANCELLED
                    && earlier.get(i).getStatus() == EmailMessageStatus.SENT) {
                lastCancellation = i;
            }
        }
        List<EmailMessage> round = earlier.subList(lastCancellation + 1, earlier.size());
        boolean knows = model instanceof SubstitutionMail mail && mail.knownToTeacher()
                || round.stream().anyMatch(message -> message.getStatus() == EmailMessageStatus.SENT
                        || message.getKind() == EmailKind.SUBSTITUTION_CHANGED
                        && (message.getStatus().isPending() || message.isUndelivered()));
        Optional<EmailKind> kind = switch (notice.getKind()) {
            case SUBSTITUTION_CANCELLED -> knows ? Optional.of(EmailKind.SUBSTITUTION_CANCELLED) : Optional.empty();
            case SUBSTITUTION_CHANGED -> knows ? Optional.of(EmailKind.SUBSTITUTION_CHANGED)
                    : waiting.isEmpty() ? undeliveredKind(round) : Optional.of(waiting.getLast().getKind());
            default -> Optional.of(notice.getKind());
        };
        if (model instanceof SubstitutionMail mail && kind.isPresent()
                && (kind.get() == EmailKind.SUBSTITUTION_CHANGED || kind.get() == EmailKind.SUBSTITUTION_REMINDER)) {
            return sinceLastRead(kind.get(), mail, round, waiting);
        }
        return new Settled(kind, model, waiting, NOT_TOLD);
    }

    /**
     * A changed letter or a reminder says what changed since the teacher last read about the change; the letters
     * after that told him nothing. When the change reads as it did then, a changed letter is not needed, but a
     * reminder that a waiting letter had replaced still is.
     */
    private Settled sinceLastRead(EmailKind kind, SubstitutionMail mail, List<EmailMessage> round,
                                  List<EmailMessage> waiting) {
        List<SubstitutionMail> states = round.stream().map(letter -> modelOf(letter, SubstitutionMail.class)).toList();
        int read = lastRead(round, states, mail);
        boolean reminder = kind == EmailKind.SUBSTITUTION_REMINDER;
        if (read < 0) {
            return new Settled(Optional.of(kind), reminder ? mail.withWhatChanged(null) : mail, waiting, NOT_TOLD);
        }
        Optional<String> changes = comparison.whatChanged(states.get(read), mail);
        SubstitutionMail content = mail.withWhatChanged(changes.orElse(null));
        if (reminder || changes.isPresent()) {
            return new Settled(Optional.of(kind), content, waiting, NOT_TOLD);
        }
        boolean asked = round.subList(read + 1, round.size()).stream()
                .anyMatch(letter -> letter.getKind() == EmailKind.SUBSTITUTION_REMINDER
                        && !letter.getStatus().isDropped());
        return new Settled(asked ? Optional.of(EmailKind.SUBSTITUTION_REMINDER) : Optional.empty(), content, waiting,
                SAME_AS_READ);
    }

    /**
     * The letter that says the change as the teacher last read it, or -1: the last one sent, or a later one whose
     * state he answered in the cabinet or Telegram although the letter did not leave. An answer shows in the next event: a notice asks anew after every change, so {@code known} there is
     * an answer to the state just before it; a request stays confirmed, so only the first {@code known} is one.
     */
    private static int lastRead(List<EmailMessage> round, List<SubstitutionMail> states, SubstitutionMail current) {
        for (int i = round.size() - 1; i >= 0; i--) {
            SubstitutionMail next = i + 1 < states.size() ? states.get(i + 1) : current;
            boolean answered = next.knownToTeacher() && (next.notice() || !states.get(i).knownToTeacher());
            if (answered || round.get(i).getStatus() == EmailMessageStatus.SENT) {
                return i;
            }
        }
        return -1;
    }

    /**
     * The first letter of the change that could not be delivered: the change is still news, so it is written again. A
     * reminder that took the place of the waiting request counts as the request.
     */
    private static Optional<EmailKind> undeliveredKind(List<EmailMessage> round) {
        return round.stream().filter(EmailMessage::isUndelivered).map(EmailMessage::getKind)
                .map(kind -> kind == EmailKind.SUBSTITUTION_REMINDER ? EmailKind.SUBSTITUTION_REQUEST : kind)
                .filter(FIRST_KINDS::contains).reduce((first, second) -> second);
    }

    /**
     * The letter about an order as the teacher needs it now, or empty when nothing is news to him. The letters after
     * the last one he got told him nothing: without any sent one the whole order is news, otherwise their rows are news
     * together with {@code own}, as far as the order still says so and he has not read the same: a row he was told
     * already is not new, and a row that stood in no order he knows of cannot stop holding.
     */
    private Optional<OrderMail> settleOrder(OrderMail own, List<EmailMessage> earlier) {
        int lastSent = -1;
        for (int i = 0; i < earlier.size(); i++) {
            if (earlier.get(i).getStatus() == EmailMessageStatus.SENT) {
                lastSent = i;
            }
        }
        List<EmailMessage> untold = earlier.subList(lastSent + 1, earlier.size());
        if (untold.isEmpty()) {
            return Optional.of(own);
        }
        if (lastSent < 0) {
            return withRows(own, own.whole(), false);
        }
        Set<String> rows = rowsOf(untold);
        rows.addAll(own.rows());
        // null: a letter written before whole was stored, so what he knows is unknown and nothing more is left out
        List<String> then = modelOf(earlier.get(lastSent), OrderMail.class).whole();
        Set<String> told = rowsOf(earlier.subList(0, lastSent + 1));
        List<String> news = rows.stream()
                .filter(row -> {
                    if (row.startsWith(MailTexts.NO_LONGER)) {
                        String gone = row.substring(MailTexts.NO_LONGER.length());
                        return !own.whole().contains(gone) && (then == null || then.contains(gone));
                    }
                    return own.whole().contains(row)
                            && (then == null || !then.contains(row) || !told.contains(row));
                })
                .sorted(Comparator.comparing(row -> row.startsWith(MailTexts.NO_LONGER))) // the new ones first
                .toList();
        return withRows(own, news, true);
    }

    private static Optional<OrderMail> withRows(OrderMail mail, List<String> rows, boolean corrected) {
        return rows.isEmpty() ? Optional.empty()
                : Optional.of(new OrderMail(mail.orderId(), mail.number(), mail.amendment(), mail.date(),
                        mail.parityLabel(), rows, corrected, mail.whole()));
    }

    /** The rows the events of these order letters brought. */
    private Set<String> rowsOf(List<EmailMessage> letters) {
        Set<String> rows = new LinkedHashSet<>();
        letters.forEach(letter -> rows.addAll(modelOf(letter, OrderMail.class).rows()));
        return rows;
    }

    /** What the event of an earlier letter said (its intent is kept as long as the letter). */
    private <T extends MailModel> T modelOf(EmailMessage letter, Class<T> type) {
        EmailNotice intent = notices.findById(letter.getNoticeId())
                .orElseThrow(() -> new IllegalStateException("E-mail intent disappeared: " + letter.getNoticeId()));
        return json.readValue(intent.getModel(), type);
    }

    private void finish(UUID noticeId, Consumer<EmailNotice> change) {
        transactions.executeWithoutResult(tx -> notices.findById(noticeId).ifPresent(change));
    }

    private void count(String outcome) {
        meters.counter("notification.emails", "outcome", outcome).increment();
    }

    private record Selection(List<Recipient> targets, List<String> skipped, Map<UUID, EmailPreference> settings) {
    }

    /** {@code notNeeded}: why nothing is sent when {@code kind} is empty. */
    private record Settled(Optional<EmailKind> kind, MailModel content, List<EmailMessage> waiting,
                           String notNeeded) {
    }
}
