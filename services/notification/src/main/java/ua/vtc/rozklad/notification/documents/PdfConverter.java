package ua.vtc.rozklad.notification.documents;

/**
 * DOCX or XLSX → PDF for core's documents ({@code POST /api/internal/documents/convert}). Implemented with
 * LibreOffice headless ({@link LibreOfficeConverter}); controller tests use a PDFBox-made stand-in.
 */
public interface PdfConverter {

    boolean isAvailable();

    /**
     * @throws ConverterUnavailableException no converter on this host
     * @throws DocumentRenderingException    the conversion failed or timed out
     */
    byte[] toPdf(byte[] content, OfficeFormat format);
}
