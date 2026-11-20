package ua.vtc.rozklad.officedocs;

/** One piece of a report section, written top to bottom. */
public sealed interface Block permits Title, KeyValueHeader, Table, Paragraph, Signatures, PageBreak {
}
