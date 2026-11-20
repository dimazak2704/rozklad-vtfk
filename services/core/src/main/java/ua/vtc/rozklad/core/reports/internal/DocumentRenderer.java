package ua.vtc.rozklad.core.reports.internal;

import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.reports.BuiltReport;
import ua.vtc.rozklad.core.reports.ReportBuilder;
import ua.vtc.rozklad.core.reports.ReportContext;
import ua.vtc.rozklad.core.reports.ReportFormat;
import ua.vtc.rozklad.core.reports.ReportJob;
import ua.vtc.rozklad.core.reports.ReportParams;
import ua.vtc.rozklad.officedocs.DocxReportWriter;
import ua.vtc.rozklad.officedocs.ReportWriter;
import ua.vtc.rozklad.officedocs.XlsxReportWriter;

/**
 * Runs a builder and writes its document in the asked format: DOCX and XLSX in core (office-docs), PDF by
 * converting the definition's {@code pdfSource} in notification ({@link PdfClient}, DEC-11). A file over 20 MB is
 * refused with 422 {@code REPORT_TOO_LARGE}.
 */
@Component
public class DocumentRenderer {

    private static final int MAX_BASE_NAME = 150;
    /** Characters Windows, macOS and browsers refuse or misread in a download name, and control characters. */
    private static final Pattern UNSAFE = Pattern.compile("[\\\\/:*?\"<>|\\p{Cntrl}]+");
    private static final Pattern SPACES = Pattern.compile("\\s+");

    private final ReportWriter docx = new DocxReportWriter();
    private final ReportWriter xlsx = new XlsxReportWriter();
    private final PdfClient pdf;

    public DocumentRenderer(PdfClient pdf) {
        this.pdf = pdf;
    }

    public RenderedDocument render(ReportBuilder builder, ReportParams params, ReportContext context,
                                   ReportFormat format) {
        BuiltReport built = builder.build(params, context);
        String fileName = fileBaseName(built.fileBaseName()) + "." + format.extension();
        return switch (format) {
            case DOCX -> office(fileName, docx.toBytes(built.document()), format, built.dataRevision());
            case XLSX -> office(fileName, xlsx.toBytes(built.document()), format, built.dataRevision());
            case PDF -> {
                ReportWriter writer = builder.definition().pdfSource() == ReportFormat.XLSX ? xlsx : docx;
                byte[] source = requireSize(writer.toBytes(built.document()));
                PdfClient.Converted converted = pdf.toPdf(source);
                yield new RenderedDocument(fileName, format.mediaType(), requireSize(converted.content()), source,
                        converted.pageCount(), built.dataRevision());
            }
        };
    }

    /** A file name safe on every system: no path or reserved characters, single spaces, at most 150 characters. */
    static String fileBaseName(String name) {
        String safe = SPACES.matcher(UNSAFE.matcher(name).replaceAll(" ")).replaceAll(" ").strip();
        while (safe.startsWith(".")) {
            safe = safe.substring(1).strip();
        }
        if (safe.length() > MAX_BASE_NAME) {
            safe = safe.substring(0, MAX_BASE_NAME).strip();
        }
        return safe.isEmpty() ? "document" : safe;
    }

    private static RenderedDocument office(String fileName, byte[] content, ReportFormat format, String revision) {
        return new RenderedDocument(fileName, format.mediaType(), requireSize(content), null, null, revision);
    }

    private static byte[] requireSize(byte[] content) {
        if (content.length > ReportJob.MAX_FILE_BYTES) {
            throw ReportProblems.tooLarge();
        }
        return content;
    }
}
