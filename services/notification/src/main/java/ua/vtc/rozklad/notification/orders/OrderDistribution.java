package ua.vtc.rozklad.notification.orders;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPayload.AffectedTeacher;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.RozkladEvent;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.Outbox;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.documents.DocumentPrerenderer;
import ua.vtc.rozklad.notification.documents.OrderDocuments;
import ua.vtc.rozklad.notification.documents.PublicHistoryGate;
import ua.vtc.rozklad.notification.documents.PublishedOrders;
import ua.vtc.rozklad.notification.email.EmailKind;
import ua.vtc.rozklad.notification.email.EmailNotices;
import ua.vtc.rozklad.notification.email.MailModels.OrderMail;
import ua.vtc.rozklad.notification.text.WebLinks;

/**
 * {@code order.published}: stores the order for public documents and queues its distribution —
 * each bound group chat gets only its rows plus the order picture, each affected teacher with
 * Telegram gets his rows, admin chats get a summary with the picture; with the bot off only the order is stored
 * and the teachers' letters are written. Group chats are visitors: an order dated
 * before core's public history window (back-filled or amended later) skips them ({@link #beforePublicWindow}).
 * A corrected order (same id and number, {@code revision} 2 or later) replaces the stored one, so the documents
 * and the site show it; the groups and teachers hear «Виправлено розпорядження №N» with only their rows that are
 * new, changed or no longer hold — the rest of the order did not change for them. An older revision that comes after
 * a newer one (a late outbox resend, a replayed dead letter) replaces nothing and gives no second summary; its groups
 * and teachers are told what the stored order says now ({@link OrderRows#newsForTeacher}).
 */
@Service
public class OrderDistribution {

    private static final Logger log = LoggerFactory.getLogger(OrderDistribution.class);

    private final PublishedOrders publishedOrders;
    private final OrderDocuments documents;
    private final DocumentPrerenderer prerenderer;
    private final ChatBindings bindings;
    private final Outbox outbox;
    private final CoreQueries queries;
    private final PublicHistoryGate history;
    private final WebLinks links;
    private final EmailNotices mail;
    private final TelegramProperties telegram;

    public OrderDistribution(PublishedOrders publishedOrders, OrderDocuments documents,
                             DocumentPrerenderer prerenderer, ChatBindings bindings, Outbox outbox,
                             CoreQueries queries, PublicHistoryGate history, WebLinks links, EmailNotices mail,
                             TelegramProperties telegram) {
        this.publishedOrders = publishedOrders;
        this.documents = documents;
        this.prerenderer = prerenderer;
        this.bindings = bindings;
        this.outbox = outbox;
        this.queries = queries;
        this.history = history;
        this.links = links;
        this.mail = mail;
        this.telegram = telegram;
    }

    /**
     * Whether the order of an {@code order.published} is dated before core's public history window, which visitors
     * and so bound group chats do not see (owner rule, the same day rule as the order documents). Called before the
     * event's transaction: a past-dated order reads core's meta (cached 30 s), on a cache miss an HTTP call that must
     * not run while a row is locked. core unreachable: false, the order goes out as before (logged).
     */
    public boolean beforePublicWindow(RozkladEvent event) {
        if (!(event instanceof OrderPublished published) || published.order().status() != OrderStatus.PUBLISHED) {
            return false;
        }
        OrderPayload order = published.order();
        try {
            return history.closedFrom(order.date()).isPresent();
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            log.warn("Order {} of {}: core's public history window is unknown ({}), group chats get it as before",
                    order.id(), order.date(), e.getMessage());
            return false;
        }
    }

    /** {@code beforePublicWindow}: worked out by {@link #beforePublicWindow(RozkladEvent)} before the transaction. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void onPublished(OrderPublished event, boolean beforePublicWindow) {
        OrderPayload order = event.order();
        if (order.status() != OrderStatus.PUBLISHED) {
            log.warn("order.published {} carries order {} in status {}: ignored", event.eventId(), order.id(),
                    order.status());
            return;
        }
        OrderPayload stored = publishedOrders.store(order, event.eventId()).getPayload();
        boolean late = PublishedOrders.revision(stored) > PublishedOrders.revision(order);
        OrderPayload current = late ? stored : order;
        queries.invalidateSchedules();
        boolean picture = documents.canRenderPictures();
        String pictureRef = OrderDocuments.orderPngRef(order.id());

        int groupChats = 0;
        Map<UUID, String> codes = new LinkedHashMap<>();
        order.affectedGroups().forEach(group -> codes.put(group.groupId(), group.code()));
        List<ChatBinding> groupChatsOfOrder = beforePublicWindow || !telegram.enabled() ? List.of()
                : bindings.groupChatsFor(codes.keySet());
        for (ChatBinding chat : groupChatsOfOrder) {
            String code = codes.getOrDefault(chat.getGroupId(), chat.getGroupCode());
            Optional<String> text = groupText(order, current, code, picture);
            if (text.isEmpty()) {
                continue;
            }
            Recipient recipient = Recipient.of(chat);
            outbox.enqueue(OutboundDraft.text(recipient, DeliveryPurpose.ORDER_GROUP, text.get())
                    .forOrder(order.id()).forEvent(event.eventId(), "rows"));
            if (picture) {
                outbox.enqueue(OutboundDraft.photo(recipient, DeliveryPurpose.ORDER_GROUP, pictureRef,
                                OrderTexts.pictureCaption(current))
                        .forOrder(order.id()).forEvent(event.eventId(), "picture"));
            }
            groupChats++;
        }

        int teachers = 0;
        List<String> withoutTelegram = new ArrayList<>();
        for (AffectedTeacher teacher : order.affectedTeachers()) {
            TeacherRows rows = teacherRows(order, current, teacher.name());
            if (!rows.lines().isEmpty()) {
                // with the bot on it is opt-in (useful mostly to teachers without Telegram); without the bot it is
                // on by default: the letter is how a teacher learns that his own lesson moved or went to another
                mail.toTeacher(EmailKind.ORDER_TEACHER, teacher.teacherId(), new OrderMail(current.id(),
                                current.number(), current.kind() == OrderKind.AMENDMENT, current.date(),
                                current.parityLabel(), rows.lines(), order.corrected(), rows.whole()),
                        order.id(), null, null,
                        event.eventId(), EmailNotices.eventKey(event.eventId(), "teacher:" + teacher.teacherId()));
            }
            if (!telegram.enabled()) {
                continue;
            }
            Optional<ChatBinding> chat = bindings.teacherChat(teacher.teacherId());
            if (chat.isEmpty()) {
                withoutTelegram.add(teacher.name());
                continue;
            }
            if (rows.lines().isEmpty()) {
                if (!late) {
                    log.warn("Order {}: no rows match affected teacher {} by name", order.id(), teacher.teacherId());
                }
                continue;
            }
            outbox.enqueue(OutboundDraft.text(Recipient.of(chat.get()), DeliveryPurpose.ORDER_TEACHER,
                            rows.telegram())
                    .forOrder(order.id()).forEvent(event.eventId(), "teacher"));
            teachers++;
        }

        if (late) {
            log.info("Order {} (№{}): revision {} came after revision {}, the stored order stays; {} group chat(s) and "
                            + "{} teacher(s) are told its rows", order.id(), order.number(),
                    PublishedOrders.revision(order), PublishedOrders.revision(current), groupChats, teachers);
            return;
        }
        String summary = OrderTexts.adminSummary(order, groupChats, teachers, withoutTelegram, picture,
                beforePublicWindow, links.changes(order.date()));
        List<ChatBinding> adminChats = telegram.enabled() ? bindings.adminChats() : List.of();
        for (ChatBinding admin : adminChats) {
            Recipient recipient = Recipient.of(admin);
            outbox.enqueue(OutboundDraft.text(recipient, DeliveryPurpose.ORDER_ADMIN, summary)
                    .forOrder(order.id()).forEvent(event.eventId(), "summary"));
            if (picture) {
                outbox.enqueue(OutboundDraft.photo(recipient, DeliveryPurpose.ORDER_ADMIN, pictureRef,
                                OrderTexts.pictureCaption(order))
                        .forOrder(order.id()).forEvent(event.eventId(), "picture"));
            }
        }
        if (picture) {
            prerenderer.pngAfterCommit(order.id());
        } else {
            log.warn("Order {} is distributed without the picture: PDF converter is not available", order.id());
        }
        log.info("Order {} (№{}{}) queued for {} group chat(s){}, {} teacher(s), {} admin chat(s)", order.id(),
                order.number(), order.corrected() ? ", revision " + order.revision() : "", groupChats, beforePublicWindow ? " (before the public history window)" : "", teachers,
                adminChats.size());
    }

    /** A group's message: its rows, or for a corrected order only its rows that changed; empty when none. */
    private static Optional<String> groupText(OrderPayload order, OrderPayload current, String code,
                                              boolean picture) {
        OrderRows.News news = OrderRows.newsForGroup(order, current, code);
        if (news.isEmpty()) {
            return Optional.empty();
        }
        return Optional.of(news.correction() ? OrderTexts.correctionForGroup(current, code, news.rows(), picture)
                : OrderTexts.forGroup(current, code, news.added(), picture));
    }

    /** A teacher's rows as letter lines and as the Telegram message (for a corrected order only what changed). */
    private static TeacherRows teacherRows(OrderPayload order, OrderPayload current, String name) {
        OrderRows.News news = OrderRows.newsForTeacher(order, current, name);
        List<String> whole = OrderRows.forTeacher(current, name).stream().map(OrderTexts::plain).toList();
        if (news.isEmpty()) {
            return new TeacherRows(List.of(), whole, "");
        }
        return new TeacherRows(OrderTexts.correctedPlain(news.rows()), whole,
                news.correction() ? OrderTexts.correctionForTeacher(current, news.rows())
                        : OrderTexts.forTeacher(current, news.added()));
    }

    /** {@code whole}: all his rows of the stored order, for a letter that has to stand in for an unsent one. */
    private record TeacherRows(List<String> lines, List<String> whole, String telegram) {
    }
}
