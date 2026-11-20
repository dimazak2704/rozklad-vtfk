package ua.vtc.rozklad.officedocs;

import java.util.Objects;

/** A text paragraph; {@code \n} inside the text breaks the line. Font size in points (8..28). */
public record Paragraph(String text, Align align, boolean bold, boolean italic, int fontSize) implements Block {

    /** Body text size of the college documents. */
    public static final int BODY_SIZE = 14;
    /** Size of notes and footnotes. */
    public static final int NOTE_SIZE = 12;

    public Paragraph {
        text = Texts.required(text, "A paragraph text");
        Objects.requireNonNull(align, "align");
        if (fontSize < 8 || fontSize > 28) {
            throw new IllegalArgumentException("A font size must be 8..28 pt: " + fontSize);
        }
    }

    /** Body text, justified. */
    public static Paragraph of(String text) {
        return new Paragraph(text, Align.JUSTIFY, false, false, BODY_SIZE);
    }

    /** Bold body text, left-aligned (a sub-heading). */
    public static Paragraph bold(String text) {
        return new Paragraph(text, Align.LEFT, true, false, BODY_SIZE);
    }

    /** Smaller italic note, left-aligned. */
    public static Paragraph note(String text) {
        return new Paragraph(text, Align.LEFT, false, true, NOTE_SIZE);
    }
}
