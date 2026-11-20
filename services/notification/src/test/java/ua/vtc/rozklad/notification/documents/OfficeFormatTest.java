package ua.vtc.rozklad.notification.documents;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;

class OfficeFormatTest {

    @Test
    void realPoiFilesAreToldApartByTheirBytes() {
        assertThat(OfficeFormat.detect(OfficeSamples.docx("Відомість"))).contains(OfficeFormat.DOCX);
        assertThat(OfficeFormat.detect(OfficeSamples.xlsx("Відомість"))).contains(OfficeFormat.XLSX);
    }

    @Test
    void anythingElseIsNotAnOfficeDocument() throws IOException {
        assertThat(OfficeFormat.detect(null)).isEmpty();
        assertThat(OfficeFormat.detect(new byte[0])).isEmpty();
        assertThat(OfficeFormat.detect(new byte[] {'P', 'K'})).isEmpty();
        assertThat(OfficeFormat.detect(FakeOfficePdfConverter.pdf(1))).isEmpty();
        // an OpenDocument or any other ZIP
        assertThat(OfficeFormat.detect(zip("content.xml", "META-INF/manifest.xml"))).isEmpty();
        // the main part's name without the ZIP header (plain text that mentions it)
        assertThat(OfficeFormat.detect("see word/document.xml".getBytes(StandardCharsets.US_ASCII))).isEmpty();
    }

    @Test
    void aPackageThatClaimsBothKindsIsRefused() throws IOException {
        assertThat(OfficeFormat.detect(zip("word/document.xml", "xl/workbook.xml"))).isEmpty();
    }

    @Test
    void eachKindUsesItsOwnLibreOfficeFilter() {
        assertThat(OfficeFormat.DOCX.pdfFilter()).isEqualTo("writer_pdf_Export");
        assertThat(OfficeFormat.XLSX.pdfFilter()).isEqualTo("calc_pdf_Export");
    }

    @Test
    void theCommandLineConvertsWithTheFilterOfTheKind() {
        Path work = Path.of("work");
        List<String> command = LibreOfficeConverter.command("/usr/bin/soffice", Path.of("profile").toAbsolutePath(),
                OfficeFormat.XLSX, work, work.resolve("document.xlsx"));

        assertThat(command.getFirst()).isEqualTo("/usr/bin/soffice");
        assertThat(command).contains("--headless", "--norestore")
                .containsSubsequence("--convert-to", "pdf:calc_pdf_Export", "--outdir", work.toString(),
                        work.resolve("document.xlsx").toString());
        assertThat(command.get(1)).startsWith("-env:UserInstallation=file:");
    }

    @Test
    void indexOfFindsTheFirstMatch() {
        byte[] content = "abcabd".getBytes(StandardCharsets.US_ASCII);
        assertThat(OfficeFormat.indexOf(content, "abd".getBytes(StandardCharsets.US_ASCII))).isEqualTo(3);
        assertThat(OfficeFormat.indexOf(content, "abe".getBytes(StandardCharsets.US_ASCII))).isEqualTo(-1);
        assertThat(OfficeFormat.indexOf(content, "abcabdx".getBytes(StandardCharsets.US_ASCII))).isEqualTo(-1);
    }

    private static byte[] zip(String... entries) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            for (String entry : entries) {
                zip.putNextEntry(new ZipEntry(entry));
                zip.write("<x/>".getBytes(StandardCharsets.US_ASCII));
                zip.closeEntry();
            }
        }
        return out.toByteArray();
    }
}
