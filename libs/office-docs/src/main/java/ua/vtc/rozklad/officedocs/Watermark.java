package ua.vtc.rozklad.officedocs;

/**
 * A document-wide mark that the document is not final. DOCX: a diagonal text watermark on every page. XLSX
 * (which has no watermarks): a red banner row on top of every sheet and the text in the printed page header.
 */
public record Watermark(String text) {

    /** Draft documents (rating list before approval, scholarship order draft). */
    public static final Watermark DRAFT = new Watermark("ЧЕРНЕТКА");

    private static final int MAX_LENGTH = 40;

    public Watermark {
        text = Texts.required(text, "A watermark text");
        if (text.length() > MAX_LENGTH || text.contains("\n")) {
            throw new IllegalArgumentException("A watermark is one line of at most " + MAX_LENGTH + " characters");
        }
    }
}
