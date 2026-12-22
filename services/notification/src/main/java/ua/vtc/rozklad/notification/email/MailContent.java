package ua.vtc.rozklad.notification.email;

import java.util.List;
import java.util.regex.Pattern;

/**
 * A letter's content before layout: plain strings only (the HTML template escapes every one of them, the text
 * template prints them as they are). The same structure fits every kind, so one HTML and one text template
 * render all letters. Colours come only from {@link Tone}, a closed set, never from data.
 *
 * @param preheader   the hidden first line mail clients show next to the subject; it adds to the subject
 * @param tone        the status colour of the badge (and of the ticket, unless the ticket has its own)
 * @param badge       the short status word above the title («Нова заміна», «Відмова»), or null
 * @param title       the headline: what happened, in plain words
 * @param lead        one concrete sentence under the title, or null
 * @param ticket      the lesson (or the teacher) the letter is about, or null
 * @param callout     a quiet boxed line (the reason a generation failed), or null
 * @param stats       big numbers side by side (a generation's scores), may be empty
 * @param rowsTitle   the line right above the rows («Найчастіші порушення»), or null
 * @param rows        order rows, lessons or penalties, may be empty
 * @param outro       what to do and where, one paragraph each
 * @param button      the one main link, or null
 * @param links       further links shown as text
 * @param footer      why this person gets the letter (the first sentence of the footer)
 * @param settingsUrl the settings page in the footer and in {@code List-Unsubscribe}
 */
public record MailContent(String subject, String preheader, Tone tone, String badge, String title, String lead,
                          Ticket ticket, String callout, List<Stat> stats, String rowsTitle, List<Row> rows,
                          List<String> outro, Link button, List<Link> links, String footer, String settingsUrl) {

    /** «Непийвода М.В.», «М. В.»: the surname and its initials, and the initials, stay on one line. */
    private static final Pattern INITIALS = Pattern.compile("(?<=[\\p{L}.]) (?=\\p{Lu}\\.)");
    /** «не» never ends a line: «Непийвода М.В. не / відповідає» is a typesetting error in Ukrainian. */
    private static final Pattern PARTICLE = Pattern.compile("(?<!\\p{L})([Нн]е) ");
    private static final String NBSP = "\u00A0";

    public MailContent {
        title = keepTogether(title);
        lead = keepTogether(lead);
        tone = tone == null ? Tone.NEUTRAL : tone;
        stats = stats == null ? List.of() : List.copyOf(stats);
        rows = rows == null ? List.of() : List.copyOf(rows);
        outro = outro == null ? List.of() : List.copyOf(outro);
        links = links == null ? List.of() : List.copyOf(links);
    }

    /**
     * Binds with a no-break space (U+00A0) what must not be split across lines in the big text (the title, the
     * lead): a surname and its initials, and «не» with the next word. Both templates print the character as it is.
     */
    static String keepTogether(String text) {
        return text == null ? null : PARTICLE.matcher(keepInitials(text)).replaceAll("$1" + NBSP);
    }

    /** «Кренцін М.Д.» on one line: in a card's fact a name must not break between the surname and the initials. */
    static String keepInitials(String text) {
        return text == null ? null : INITIALS.matcher(text).replaceAll(NBSP);
    }

    /** The Content-ID of the inline logo ({@code mail/logo.png}): the template refers to it as {@code cid:…}. */
    public String logoCid() {
        return MailTemplates.LOGO_CID;
    }

    /** The colour of the «змінено» mark next to a changed fact (blue: the changed letter's own tone). */
    public Tone changedTone() {
        return Tone.INFO;
    }

    /**
     * A fact of the card; {@code changed}: this is what a changed letter is about, so it is drawn bold with a
     * «змінено» mark.
     */
    public record Detail(String label, String value, boolean changed) {

        /** A value is data (a discipline may start with «Не…»): only a name's initials are kept together. */
        public Detail {
            value = keepInitials(value);
        }

        public Detail(String label, String value) {
            this(label, value, false);
        }

        public Detail asChanged() {
            return new Detail(label, value, true);
        }
    }

    public record Link(String label, String url) {
    }

    /**
     * The lesson card. {@code numeral}: the pair number shown big, or null (an absence is about a teacher, not a
     * pair); {@code headline}: the time, the date or the teacher's name; {@code subline}: the date or the dates, or
     * null; {@code trackPair}: the pair marked on the day track (1..8), or null for no track; {@code lastTrackPair}:
     * the last marked pair of a change over several pairs («3–4» as the numeral), or null; {@code obsolete}: the
     * lesson no longer stands (a cancelled substitution), so it is drawn muted and the text marks it.
     */
    public record Ticket(Tone tone, String numeral, String headline, String subline, Integer trackPair,
                         Integer lastTrackPair, List<Detail> facts, boolean obsolete) {

        /** Pairs of a day are numbered 1..8 (DOMAIN.md). */
        static final int PAIRS_A_DAY = 8;

        public Ticket {
            tone = tone == null ? Tone.NEUTRAL : tone;
            facts = facts == null ? List.of() : List.copyOf(facts);
        }

        public Ticket(Tone tone, String numeral, String headline, String subline, Integer trackPair,
                      List<Detail> facts, boolean obsolete) {
            this(tone, numeral, headline, subline, trackPair, null, facts, obsolete);
        }

        private boolean several() {
            return numeral != null && numeral.indexOf('–') > 0;
        }

        /** Pixels of the numeral's column: a range («3–4») is wider than one digit. */
        public int numeralWidth() {
            return several() ? 88 : 64;
        }

        /** Font size of the numeral in pixels. */
        public int numeralSize() {
            return several() ? 36 : 44;
        }

        /** The word that belongs to the numeral: «пара» or «пари». */
        public String pairWord() {
            return several() ? "пари" : "пара";
        }

        /** Whether pair {@code number} of the day track is one of the change's pairs. */
        public boolean marked(int number) {
            return trackPair != null
                    && number >= trackPair && number <= (lastTrackPair == null ? trackPair : lastTrackPair);
        }

        public boolean hasTrack() {
            return trackPair != null && trackPair >= 1 && trackPair <= PAIRS_A_DAY;
        }

        public List<Integer> track() {
            return java.util.stream.IntStream.rangeClosed(1, PAIRS_A_DAY).boxed().toList();
        }
    }

    /** A big number with its label under it; {@code tone} colours the number, null keeps it the text colour. */
    public record Stat(String value, String label, Tone tone) {
    }

    /**
     * One row of a list. With a {@code tone} it is drawn with a coloured left rule (an order row, a lesson); without
     * one it is a plain table row with {@code value} on the right (a penalty and its count).
     */
    public record Row(String text, String value, Tone tone) {

        /**
         * What a teacher scans for in an order row, drawn bold: «4КІ1, 2 пара:» before the first «: », or null
         * when the row has no such prefix.
         */
        public String head() {
            int colon = text == null ? -1 : text.indexOf(": ");
            return colon > 0 ? text.substring(0, colon + 1) : null;
        }

        /** The rest of the row after {@link #head()}; the whole text when there is no head. */
        public String tail() {
            int colon = text == null ? -1 : text.indexOf(": ");
            return colon > 0 ? text.substring(colon + 2) : text;
        }
    }

    /**
     * The status colours of the site's change vocabulary, as hex for e-mail (web/src/styles/theme.css). {@code bar}
     * fills the ticket's left rule and the marked pair; {@code onBar} is the text on that fill (dark on amber and
     * green, where white is below 4.5:1); the pill colours are the light theme's, the dark theme is in the
     * template's {@code <style>} by {@link #css()}.
     */
    public enum Tone {
        CHANGE("#c4780b", "#181e28", "#fdf1dc", "#925512", "#eac490"),
        CANCEL("#d33b36", "#ffffff", "#fdf0ef", "#ba2b28", "#f6c3bc"),
        ADD("#319751", "#181e28", "#e5fae8", "#1d7339", "#aedbb6"),
        ROOM("#2a8aa6", "#181e28", "#e3f6fd", "#026b85", "#abd6e5"),
        INFO("#0a6bb0", "#ffffff", "#e1f0fd", "#0a6bb0", "#a5c9e9"),
        NEUTRAL("#9aa3ad", "#181e28", "#f1f5f8", "#4d555e", "#d2d8de");

        private final String bar;
        private final String onBar;
        private final String pillBackground;
        private final String text;
        private final String pillBorder;

        Tone(String bar, String onBar, String pillBackground, String text, String pillBorder) {
            this.bar = bar;
            this.onBar = onBar;
            this.pillBackground = pillBackground;
            this.text = text;
            this.pillBorder = pillBorder;
        }

        public String bar() {
            return bar;
        }

        public String onBar() {
            return onBar;
        }

        public String pillBackground() {
            return pillBackground;
        }

        /** Tone-coloured text on a light surface (the pill, the pair numeral, a stat). */
        public String text() {
            return text;
        }

        public String pillBorder() {
            return pillBorder;
        }

        /** The CSS class suffix of the dark-mode overrides: {@code tone-change}… */
        public String css() {
            return "tone-" + name().toLowerCase(java.util.Locale.ROOT);
        }
    }
}
