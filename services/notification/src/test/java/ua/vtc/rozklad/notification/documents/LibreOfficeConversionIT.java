package ua.vtc.rozklad.notification.documents;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashSet;
import java.util.Set;
import javax.imageio.ImageIO;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import ua.vtc.rozklad.notification.config.DocumentProperties;
import ua.vtc.rozklad.notification.config.OfficeProperties;

/**
 * The real LibreOffice ({@code SOFFICE_PATH}, set in the notification image): a DOCX through Writer and an XLSX
 * through Calc become PDFs with the Cyrillic text intact, set in Times New Roman or its metric alias Liberation
 * Serif, and a page of them becomes a PNG. Skipped where LibreOffice is not installed.
 */
@EnabledIfEnvironmentVariable(named = "SOFFICE_PATH", matches = ".+")
class LibreOfficeConversionIT {

    private static final String TEXT = "Список групи 4КІ1: Ґудзь Єва Їжакевич";

    @TempDir
    Path cacheDir;

    @Test
    void docxAndXlsxBecomePdfWithCyrillicInTheTimesNewRomanFamily() throws IOException {
        DocumentConversion conversion = conversion();

        for (byte[] source : new byte[][] {OfficeSamples.docx(TEXT), OfficeSamples.xlsx(TEXT)}) {
            DocumentConversion.ConvertedDocument pdf = conversion.convert(source, DocumentFormat.PDF, 1);

            assertThat(pdf.pageCount()).isEqualTo(1);
            try (PDDocument document = Loader.loadPDF(pdf.content())) {
                assertThat(new PDFTextStripper().getText(document)).contains(TEXT);
                assertThat(fontNames(document.getPage(0)))
                        .anyMatch(name -> name.matches("(?i).*(LiberationSerif|TimesNewRoman).*"));
            }

            DocumentConversion.ConvertedDocument png = conversion.convert(source, DocumentFormat.PNG, 1);
            BufferedImage page = ImageIO.read(new ByteArrayInputStream(png.content()));
            assertThat(page.getWidth()).isGreaterThan(500);
        }
    }

    private DocumentConversion conversion() {
        DocumentProperties properties = new DocumentProperties(cacheDir.toString(), Duration.ofSeconds(120), 1);
        LibreOfficeConverter converter = new LibreOfficeConverter(
                new OfficeProperties(System.getenv("SOFFICE_PATH")), properties);
        return new DocumentConversion(converter, new PdfPngRenderer(), properties);
    }

    private static Set<String> fontNames(PDPage page) throws IOException {
        Set<String> names = new HashSet<>();
        PDResources resources = page.getResources();
        for (COSName name : resources.getFontNames()) {
            names.add(resources.getFont(name).getName());
        }
        return names;
    }
}
