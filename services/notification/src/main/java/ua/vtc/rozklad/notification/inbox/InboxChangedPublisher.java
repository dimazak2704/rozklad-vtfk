package ua.vtc.rozklad.notification.inbox;

import java.time.Clock;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.amqp.AmqpException;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.InboxChanged;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.notification.config.RequestIdMessages;
import ua.vtc.rozklad.notification.config.StandClock;
import ua.vtc.rozklad.notification.web.RequestIdFilter;

/**
 * Announces {@code inbox.changed {accountId, unread}} after the transaction that changed an inbox commits (one
 * event per account and transaction, however many items it wrote or read). The count is read after the commit in
 * a new read-only transaction, so it includes every change committed so far. The event is a live hint for core's
 * SSE relay (DEC-04): a broker failure is logged and swallowed, the client's polling heals it, and a rolled-back
 * change is never announced.
 */
@Component
class InboxChangedPublisher {

    private static final Logger log = LoggerFactory.getLogger(InboxChangedPublisher.class);
    /** Accounts changed by the current transaction (a transaction-bound resource). */
    private static final Object PENDING = new Object();

    private final RabbitTemplate rabbit;
    private final InboxStore store;
    private final TransactionTemplate freshRead;
    private final Clock clock;

    InboxChangedPublisher(RabbitTemplate rabbit, InboxStore store, PlatformTransactionManager transactions,
                          Clock clock) {
        this.rabbit = rabbit;
        this.store = store;
        this.freshRead = new TransactionTemplate(transactions);
        this.freshRead.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.freshRead.setReadOnly(true);
        this.clock = StandClock.real(clock); // an envelope timestamp, not a domain time
    }

    /** The inbox of the account changed in the current transaction (or just now, without one). */
    void changed(UUID accountId) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            publish(accountId);
            return;
        }
        @SuppressWarnings("unchecked")
        Set<UUID> pending = (Set<UUID>) TransactionSynchronizationManager.getResource(PENDING);
        if (pending == null) {
            Set<UUID> accounts = new LinkedHashSet<>();
            TransactionSynchronizationManager.bindResource(PENDING, accounts);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    accounts.forEach(InboxChangedPublisher.this::publish);
                }

                @Override
                public void afterCompletion(int status) {
                    TransactionSynchronizationManager.unbindResourceIfPossible(PENDING);
                }
            });
            pending = accounts;
        }
        pending.add(accountId);
    }

    private void publish(UUID accountId) {
        try {
            Long unread = freshRead.execute(status -> store.unread(accountId));
            InboxChanged event = new InboxChanged(EventEnvelope.create(clock), accountId, unread == null ? 0 : unread);
            String requestId = MDC.get(RequestIdFilter.MDC_KEY);
            rabbit.convertAndSend(RozkladEvents.EXCHANGE, PlatformEvents.INBOX_CHANGED, event, message -> {
                message.getMessageProperties().setMessageId(event.eventId().toString());
                if (requestId != null) {
                    message.getMessageProperties().setHeader(RequestIdMessages.HEADER, requestId);
                }
                return message;
            });
        } catch (AmqpException | org.springframework.dao.DataAccessException e) {
            // живе оновлення — лише підказка: клієнт однаково перепитує лічильник щохвилини
            log.warn("inbox.changed for account {} was not published: {}", accountId, e.getMessage());
        }
    }
}
