package ua.vtc.rozklad.notification.documents.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;
import ua.vtc.rozklad.notification.config.DocumentProperties;
import ua.vtc.rozklad.notification.config.ProblemDetailSecurityHandlers;
import ua.vtc.rozklad.notification.config.Roles;
import ua.vtc.rozklad.notification.config.SecurityConfig;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.documents.DocumentConversion;
import ua.vtc.rozklad.notification.documents.FakeOfficePdfConverter;
import ua.vtc.rozklad.notification.documents.OfficeFormat;
import ua.vtc.rozklad.notification.documents.OfficeSamples;
import ua.vtc.rozklad.notification.documents.PdfPngRenderer;

/**
 * {@code POST /api/internal/documents/convert} in an MVC slice with the real security rules and a PDFBox stand-in
 * for LibreOffice: only core's own token converts; the answers and every error carry what core's
 * {@code PdfClient} needs (content type, page count, a stable {@code code}).
 */
@WebMvcTest(controllers = DocumentsInternalController.class)
@Import({SecurityConfig.class, ProblemDetailSecurityHandlers.class, DocumentConversion.class, PdfPngRenderer.class,
        DocumentsInternalControllerTest.Doubles.class})
class DocumentsInternalControllerTest {

    private static final String URL = "/api/internal/documents/convert";
    private static final String DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private static final String XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final byte[] DOCX = OfficeSamples.docx("Список групи 4КІ1", "Андрієнко Олена Петрівна");
    private static final byte[] XLSX = OfficeSamples.xlsx("Список групи 4КІ1", "Білик Тарас Іванович");

    @Autowired
    private MockMvc mvc;

    @Autowired
    private FakeOfficePdfConverter converter;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @TestConfiguration
    static class Doubles {

        @Bean
        FakeOfficePdfConverter fakeOfficePdfConverter() {
            return new FakeOfficePdfConverter();
        }

        @Bean
        DocumentProperties documentProperties() {
            return new DocumentProperties(System.getProperty("java.io.tmpdir"), Duration.ofSeconds(5), 1);
        }
    }

    @BeforeEach
    void resetConverter() {
        converter.reset();
    }

    @Test
    void docxBecomesAPdfWithItsPageCount() throws Exception {
        converter.setPages(3);

        MockHttpServletResponse response = mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).with(core()))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", MediaType.APPLICATION_PDF_VALUE))
                .andExpect(header().string(DocumentsInternalController.PAGE_COUNT_HEADER, "3"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andReturn().getResponse();

        try (PDDocument pdf = Loader.loadPDF(response.getContentAsByteArray())) {
            assertThat(pdf.getNumberOfPages()).isEqualTo(3);
        }
        assertThat(converter.conversions()).containsExactly(OfficeFormat.DOCX);
    }

    @Test
    void xlsxBecomesAPngOfTheAskedPage() throws Exception {
        converter.setPages(3);

        MockHttpServletResponse response = mvc.perform(convert(file("roster.xlsx", XLSX_TYPE, XLSX))
                        .param("format", "png").param("page", "2").with(core()))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", MediaType.IMAGE_PNG_VALUE))
                .andExpect(header().string(DocumentsInternalController.PAGE_COUNT_HEADER, "3"))
                .andReturn().getResponse();

        BufferedImage page = ImageIO.read(new ByteArrayInputStream(response.getContentAsByteArray()));
        // the whole A4 page at scale 1, not a crop
        assertThat(page.getWidth()).isEqualTo((int) PDRectangle.A4.getWidth());
        assertThat(page.getHeight()).isEqualTo((int) PDRectangle.A4.getHeight());
        assertThat(blackBoxesInTheTopRow(page)).as("page 2 carries two boxes").isEqualTo(2);
        assertThat(converter.conversions()).containsExactly(OfficeFormat.XLSX);
    }

    @Test
    void theKindComesFromTheBytesNotFromTheNameOrType() throws Exception {
        // an XLSX sent under a DOCX name and type is still converted with the Calc filter
        mvc.perform(convert(file("report.docx", DOCX_TYPE, XLSX)).with(core())).andExpect(status().isOk());

        assertThat(converter.conversions()).containsExactly(OfficeFormat.XLSX);
    }

    @Test
    void onlyCoresTokenConverts() throws Exception {
        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX))).andExpect(status().isUnauthorized());
        for (String role : List.of(Roles.ADMIN, Roles.TEACHER, Roles.STUDENT)) {
            mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).with(jwt(role.toLowerCase(), role)))
                    .andExpect(status().isForbidden());
        }
        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX))
                        .with(jwt("service-account-rozklad-notification", Roles.SERVICE, "SERVICE_NOTIFICATION")))
                .andExpect(status().isForbidden());
        // a service token without SERVICE_CORE is not core
        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX))
                        .with(jwt("service-account-rozklad-importer", Roles.SERVICE)))
                .andExpect(status().isForbidden());

        assertThat(converter.conversions()).isEmpty();
    }

    @Test
    void aDocumentAboveTwentyMegabytesIs413AndNotConverted() throws Exception {
        byte[] tooLarge = officeLike("word/document.xml", (int) DocumentConversion.MAX_INPUT_BYTES + 1);

        mvc.perform(convert(file("big.docx", DOCX_TYPE, tooLarge)).with(core()))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().string("Content-Type", MediaType.APPLICATION_PROBLEM_JSON_VALUE))
                .andExpect(jsonPath("$.code").value("DOCUMENT_TOO_LARGE"))
                .andExpect(jsonPath("$.detail").value("Документ завеликий: можна до 20 МБ."));

        assertThat(converter.conversions()).isEmpty();
    }

    @Test
    void exactlyTwentyMegabytesIsAccepted() throws Exception {
        byte[] atLimit = officeLike("xl/workbook.xml", (int) DocumentConversion.MAX_INPUT_BYTES);

        mvc.perform(convert(file("big.xlsx", XLSX_TYPE, atLimit)).with(core())).andExpect(status().isOk());

        assertThat(converter.conversions()).containsExactly(OfficeFormat.XLSX);
    }

    @ParameterizedTest
    @ValueSource(strings = {"pdf", "zip", "text"})
    void somethingElseThanDocxOrXlsxIs415(String kind) throws Exception {
        byte[] content = switch (kind) {
            case "pdf" -> new FakeOfficePdfConverter().toPdf(DOCX, OfficeFormat.DOCX);
            // a ZIP that is no office document
            case "zip" -> officeLike("content.xml", 2048);
            default -> "Прізвище;Ім'я".getBytes(StandardCharsets.UTF_8);
        };

        mvc.perform(convert(file("report.docx", DOCX_TYPE, content)).with(core()))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.code").value("UNSUPPORTED_DOCUMENT"))
                .andExpect(jsonPath("$.detail").value("Файл не є документом DOCX або таблицею XLSX."));
        assertThat(converter.conversions()).isEmpty();
    }

    @Test
    void anEmptyFileIs400() throws Exception {
        mvc.perform(convert(file("report.docx", DOCX_TYPE, new byte[0])).with(core()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("file"))
                .andExpect(jsonPath("$.errors[0].message").value("Файл порожній."));
    }

    @Test
    void aMissingFilePartIs400() throws Exception {
        mvc.perform(multipart(URL).file(new MockMultipartFile("document", "r.docx", DOCX_TYPE, DOCX)).with(core()))
                .andExpect(status().isBadRequest());
        assertThat(converter.conversions()).isEmpty();
    }

    @Test
    void aBodyThatIsNotMultipartIs415() throws Exception {
        mvc.perform(post(URL).contentType(DOCX_TYPE).content(DOCX).with(core()))
                .andExpect(status().isUnsupportedMediaType());
        assertThat(converter.conversions()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"docx", "xlsx", "nope", "PNG2"})
    void onlyPdfAndPngAreTargets(String format) throws Exception {
        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).param("format", format).with(core()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("format"))
                .andExpect(jsonPath("$.errors[0].message").value("Формат має бути pdf або png."));
        assertThat(converter.conversions()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-1", "10001"})
    void aPageOutsideOneToTenThousandIs400(String page) throws Exception {
        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).param("format", "png").param("page", page)
                        .with(core()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("page"));
        assertThat(converter.conversions()).isEmpty();
    }

    @Test
    void aPageTheDocumentDoesNotHaveIs422WithThePageCount() throws Exception {
        converter.setPages(2);

        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).param("format", "png").param("page", "3")
                        .with(core()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("PAGE_OUT_OF_RANGE"))
                .andExpect(jsonPath("$.pageCount").value(2))
                .andExpect(jsonPath("$.detail").value("Сторінки 3 немає: у документі 2 стор."));
    }

    @Test
    void thePageIsIgnoredForPdf() throws Exception {
        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).param("page", "7").with(core()))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", MediaType.APPLICATION_PDF_VALUE));
    }

    @Test
    void withoutLibreOfficeItIs503ConverterUnavailable() throws Exception {
        converter.setAvailable(false);

        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).with(core()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("CONVERTER_UNAVAILABLE"))
                .andExpect(jsonPath("$.title").value("Конвертер PDF недоступний"));
    }

    @Test
    void aFailedConversionIs500ConversionFailed() throws Exception {
        converter.setFailing(true);

        mvc.perform(convert(file("report.docx", DOCX_TYPE, DOCX)).param("format", "png").with(core()))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("CONVERSION_FAILED"))
                .andExpect(jsonPath("$.instance").value(URL));
    }

    private static MockMultipartHttpServletRequestBuilder convert(MockMultipartFile file) {
        return multipart(URL).file(file);
    }

    private static MockMultipartFile file(String name, String type, byte[] content) {
        return new MockMultipartFile("file", name, type, content);
    }

    private static JwtRequestPostProcessor core() {
        return jwt("service-account-rozklad-core", Roles.SERVICE, Roles.SERVICE_CORE);
    }

    private static JwtRequestPostProcessor jwt(String username, String... roles) {
        return SecurityMockMvcRequestPostProcessors.jwt()
                .jwt(jwt -> jwt.subject(UUID.randomUUID().toString())
                        .claim("preferred_username", username)
                        .claim("roles", List.of(roles)))
                .authorities(TokenRoles::authorities);
    }

    /** {@code size} bytes that start like a ZIP and name {@code entry}, the rest zeros. */
    private static byte[] officeLike(String entry, int size) {
        byte[] content = new byte[size];
        byte[] header = {'P', 'K', 3, 4};
        System.arraycopy(header, 0, content, 0, header.length);
        byte[] name = entry.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(name, 0, content, 30, name.length);
        return content;
    }

    /** Boxes of the fake's page: dark runs along the row through their middle (y = 700 + 10 pt from the bottom). */
    private static int blackBoxesInTheTopRow(BufferedImage page) {
        int y = page.getHeight() - 710;
        int boxes = 0;
        boolean inBox = false;
        for (int x = 0; x < page.getWidth(); x++) {
            boolean dark = (page.getRGB(x, y) & 0xFF) < 128;
            if (dark && !inBox) {
                boxes++;
            }
            inBox = dark;
        }
        return boxes;
    }
}
