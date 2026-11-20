package ua.vtc.rozklad.officedocs;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;

/** Writes a {@link ReportDocument} in one office format. Implementations are stateless and thread-safe. */
public interface ReportWriter {

    /** Media type of the written file, for {@code Content-Type}. */
    String mediaType();

    /** File extension without the dot. */
    String extension();

    /** Writes the document; the stream is left open. */
    void write(ReportDocument document, OutputStream out) throws IOException;

    /** The whole file in memory (documents are capped at 20 MB by their callers). */
    default byte[] toBytes(ReportDocument document) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try {
            write(document, out);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot write the " + extension() + " document", e);
        }
        return out.toByteArray();
    }
}
