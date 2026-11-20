package ua.vtc.rozklad.notification.documents;

/** The bytes are neither a DOCX nor an XLSX: 415 {@code UNSUPPORTED_DOCUMENT}. */
public class UnsupportedDocumentException extends RuntimeException {

    public static final String CODE = "UNSUPPORTED_DOCUMENT";

    public UnsupportedDocumentException() {
        super("Файл не є документом DOCX або таблицею XLSX.");
    }
}
