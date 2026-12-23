package ua.vtc.rozklad.notification.bot;

import static ua.vtc.rozklad.notification.text.Html.code;
import static ua.vtc.rozklad.notification.text.Html.escape;

import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.core.CoreDtos.SearchHit;
import ua.vtc.rozklad.notification.core.CoreQueries;
import ua.vtc.rozklad.notification.core.OwnerType;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.core.UpstreamUnavailableException;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineButton;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineKeyboard;

/** «Знайти»: a group, a teacher or a room by any spelling (core's fuzzy search) → today's card. */
@Component
public class SearchFlow {

    static final int MAX_QUERY = 50;
    static final int MAX_HITS = 8;

    private static final Locale UKRAINIAN = Locale.forLanguageTag("uk");
    /** Latin letters and, at the same place, the Cyrillic ones they look like. */
    private static final String LATIN = "aceiopxykmthb";
    private static final String CYRILLIC = "асеіорхукмтнв";

    private final CoreQueries queries;
    private final DialogStore dialogs;
    private final BotReplies replies;
    private final ScheduleViews views;
    private final Clock clock;

    public SearchFlow(CoreQueries queries, DialogStore dialogs, BotReplies replies, ScheduleViews views, Clock clock) {
        this.queries = queries;
        this.dialogs = dialogs;
        this.replies = replies;
        this.views = views;
        this.clock = clock;
    }

    public void start(long chatId) {
        dialogs.save(chatId, Dialog.search());
        replies.send(chatId, "🔎 Кого шукаємо? Напишіть групу, прізвище викладача або аудиторію.\n"
                + "Наприклад: " + code("4КІ1") + ", " + code("Кренцін") + ", " + code("204"), null);
    }

    public void query(long chatId, String text) {
        query(chatId, text, null);
    }

    /**
     * @param otherwise called instead of a hint when the text is no search: empty, too long or nothing is found
     *                  ({@code null}: the hint)
     */
    public void query(long chatId, String text, Runnable otherwise) {
        String query = text.strip();
        if (query.isEmpty() || query.length() > MAX_QUERY) {
            if (otherwise != null) {
                otherwise.run();
                return;
            }
            replies.send(chatId, "Напишіть коротко: група, прізвище або номер аудиторії.", null);
            return;
        }
        List<SearchHit> hits;
        try {
            hits = queries.search(query).stream().filter(hit -> hit.ownerType() != null && hit.id() != null).toList();
        } catch (UpstreamUnavailableException | UpstreamRejectedException e) {
            replies.send(chatId, BotTexts.CORE_DOWN, null);
            return;
        }
        if (hits.isEmpty()) {
            if (otherwise != null) {
                otherwise.run();
                return;
            }
            dialogs.save(chatId, Dialog.search());
            replies.send(chatId, "Нічого не знайшов за «" + escape(query) + "» 🤷\n"
                    + "Спробуйте інакше: " + code("4КІ1") + ", " + code("Кренцін") + ", " + code("204") + ".", null);
            return;
        }
        dialogs.clear(chatId);
        Optional<SearchHit> found = hits.size() == 1 ? Optional.of(hits.getFirst()) : namedGroup(hits, query);
        if (found.isPresent()) {
            views.showDay(chatId, null, found.get().ownerType(), found.get().id(), LocalDate.now(clock), true);
            return;
        }
        List<InlineButton> buttons = hits.stream().limit(MAX_HITS)
                .map(hit -> InlineButton.callback(buttonText(hit), CallbackData.pick(hit.ownerType(), hit.id())))
                .toList();
        replies.send(chatId, hits.size() > MAX_HITS
                ? "Збігів багато, ось перші " + MAX_HITS + ". Немає потрібного — напишіть точніше, наприклад "
                + code("4КІ1") + "."
                : "Знайшов кілька варіантів — оберіть:", InlineKeyboard.grid(buttons, 1));
    }

    /**
     * The group whose whole code was typed («3КІ2», «3 кі 2», «3ki2»): core also offers its neighbours (1КІ2, 3КІ1…),
     * for a misprint, but a full code needs no choice.
     */
    private static Optional<SearchHit> namedGroup(List<SearchHit> hits, String query) {
        String wanted = groupKey(query);
        List<SearchHit> named = hits.stream()
                .filter(hit -> hit.ownerType() == OwnerType.GROUP && groupKey(hit.label()).equals(wanted))
                .toList();
        return named.size() == 1 ? Optional.of(named.getFirst()) : Optional.empty();
    }

    /** Lower case, letters and digits only, Latin look-alikes as Cyrillic letters (as core compares codes). */
    private static String groupKey(String text) {
        StringBuilder key = new StringBuilder();
        for (char ch : text.toLowerCase(UKRAINIAN).toCharArray()) {
            if (Character.isLetterOrDigit(ch)) {
                int lookalike = LATIN.indexOf(ch);
                key.append(lookalike < 0 ? ch : CYRILLIC.charAt(lookalike));
            }
        }
        return key.toString();
    }

    /** A result button: today's card in place of the list. */
    public void pick(long chatId, long messageId, OwnerType type, UUID ownerId) {
        views.showDay(chatId, messageId, type, ownerId, LocalDate.now(clock), true);
    }

    private static String buttonText(SearchHit hit) {
        String icon = switch (hit.ownerType()) {
            case GROUP -> "👥 ";
            case TEACHER -> "🧑‍🏫 ";
            case ROOM -> "🚪 ";
        };
        String text = icon + hit.label() + (hit.sublabel() == null || hit.sublabel().isBlank() ? ""
                : " · " + hit.sublabel());
        return text.length() > 60 ? text.substring(0, 59) + "…" : text;
    }
}
