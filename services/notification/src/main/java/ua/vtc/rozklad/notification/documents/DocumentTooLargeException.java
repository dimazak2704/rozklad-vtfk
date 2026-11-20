package ua.vtc.rozklad.notification.documents;

/** A document to convert is above {@link DocumentConversion#MAX_INPUT_BYTES}: 413 {@code DOCUMENT_TOO_LARGE}. */
public class DocumentTooLargeException extends RuntimeException {

    public static final String CODE = "DOCUMENT_TOO_LARGE";

    public DocumentTooLargeException(long maxBytes) {
        super("Документ завеликий: можна до " + maxBytes / (1024 * 1024) + " МБ.");
    }
}
