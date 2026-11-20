package ua.vtc.rozklad.core.reports.internal;

/**
 * A document written in its final format.
 *
 * @param source    the DOCX/XLSX a PDF was converted from (for the preview), otherwise {@code null}
 * @param pageCount pages of a PDF, otherwise {@code null} (known after the first preview)
 */
public record RenderedDocument(String fileName, String mediaType, byte[] content, byte[] source, Integer pageCount,
                               String dataRevision) {
}
