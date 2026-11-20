package ua.vtc.rozklad.notification.documents;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;

/**
 * The {@link PdfConverter} of controller tests (no LibreOffice on the test host): a PDFBox-made A4 PDF with
 * {@link #setPages(int) pages} pages, page N carrying N black boxes, so a PNG of a page can be told apart. It
 * records what it was asked to convert and can play an unavailable or a failing converter.
 */
public class FakeOfficePdfConverter implements PdfConverter {

    private final List<OfficeFormat> conversions = new ArrayList<>();
    private volatile boolean available = true;
    private volatile boolean failing;
    private volatile int pages = 1;

    public void reset() {
        synchronized (conversions) {
            conversions.clear();
        }
        available = true;
        failing = false;
        pages = 1;
    }

    public void setAvailable(boolean value) {
        available = value;
    }

    public void setFailing(boolean value) {
        failing = value;
    }

    public void setPages(int value) {
        pages = value;
    }

    /** Source formats of the conversions so far, in order. */
    public List<OfficeFormat> conversions() {
        synchronized (conversions) {
            return List.copyOf(conversions);
        }
    }

    @Override
    public boolean isAvailable() {
        return available;
    }

    @Override
    public byte[] toPdf(byte[] content, OfficeFormat format) {
        if (!available) {
            throw new ConverterUnavailableException("test");
        }
        synchronized (conversions) {
            conversions.add(format);
        }
        if (failing) {
            throw new DocumentRenderingException("LibreOffice exit code 1: test");
        }
        return pdf(pages);
    }

    static byte[] pdf(int pages) {
        try (PDDocument document = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            for (int number = 1; number <= pages; number++) {
                PDPage page = new PDPage(PDRectangle.A4);
                document.addPage(page);
                try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                    for (int box = 0; box < number; box++) {
                        content.addRect(60 + box * 40, 700, 20, 20);
                    }
                    content.fill();
                }
            }
            document.save(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
