package ua.vtc.rozklad.officedocs;

/** Starts a new page (DOCX) or inserts a printed page break after the last row (XLSX). */
public record PageBreak() implements Block {

    public static final PageBreak INSTANCE = new PageBreak();
}
