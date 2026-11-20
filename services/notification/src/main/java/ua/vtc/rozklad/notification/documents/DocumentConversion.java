package ua.vtc.rozklad.notification.documents;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.notification.config.DocumentProperties;
import ua.vtc.rozklad.notification.documents.PdfPngRenderer.PagePicture;

/**
 * Core's documents (reports module) → PDF or a PNG of one page. Nothing is stored: the input, the PDF and the
 * picture live only for the request, and nothing of the content is logged.
 */
@Service
public class DocumentConversion {

    /** 20 MB: the largest report core keeps ({@code report_job.file}, DEC-42). */
    public static final long MAX_INPUT_BYTES = 20L * 1024 * 1024;

    private static final Logger log = LoggerFactory.getLogger(DocumentConversion.class);

    private final PdfConverter converter;
    private final PdfPngRenderer pngRenderer;
    private final DocumentProperties properties;

    public DocumentConversion(PdfConverter converter, PdfPngRenderer pngRenderer, DocumentProperties properties) {
        this.converter = converter;
        this.pngRenderer = pngRenderer;
        this.properties = properties;
    }

    /**
     * {@code content} (DOCX or XLSX, told apart by its bytes) as {@code target}: the whole PDF, or page
     * {@code page} (1-based) as PNG; {@code page} is ignored for PDF.
     *
     * @throws DocumentTooLargeException     above {@link #MAX_INPUT_BYTES}
     * @throws UnsupportedDocumentException  neither DOCX nor XLSX
     * @throws IllegalArgumentException      {@code target} is DOCX
     * @throws ConverterUnavailableException no LibreOffice on this host
     * @throws PageOutOfRangeException       the PDF has fewer pages than {@code page}
     * @throws DocumentRenderingException    the conversion or the rendering failed
     */
    public ConvertedDocument convert(byte[] content, DocumentFormat target, int page) {
        if (target == DocumentFormat.DOCX) {
            throw new IllegalArgumentException("DOCX is a source here, not a target");
        }
        if (content.length > MAX_INPUT_BYTES) {
            throw new DocumentTooLargeException(MAX_INPUT_BYTES);
        }
        OfficeFormat source = OfficeFormat.detect(content).orElseThrow(UnsupportedDocumentException::new);
        if (!converter.isAvailable()) {
            throw new ConverterUnavailableException("SOFFICE_PATH не задано");
        }
        long started = System.nanoTime();
        byte[] pdf = converter.toPdf(content, source);
        ConvertedDocument result;
        if (target == DocumentFormat.PDF) {
            result = new ConvertedDocument(pdf, DocumentFormat.PDF, pngRenderer.pageCount(pdf));
        } else {
            PagePicture picture = pngRenderer.renderPage(pdf, page, properties.pngScale());
            result = new ConvertedDocument(picture.png(), DocumentFormat.PNG, picture.pageCount());
        }
        log.info("Converted {} ({} bytes) to {} ({} bytes, {} page(s)) in {} ms", source, content.length,
                target, result.content().length, result.pageCount(), (System.nanoTime() - started) / 1_000_000);
        return result;
    }

    /** PDF or PNG bytes and the page count of the PDF they come from. */
    public record ConvertedDocument(byte[] content, DocumentFormat format, int pageCount) {
    }
}
