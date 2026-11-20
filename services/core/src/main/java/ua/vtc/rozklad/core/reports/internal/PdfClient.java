package ua.vtc.rozklad.core.reports.internal;

import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;
import ua.vtc.rozklad.core.shared.http.ServicesProperties;

/**
 * Client of notification's converter {@code POST /api/internal/documents/convert} (0b-4a, DEC-11: no LibreOffice in
 * core): a DOCX or XLSX goes up as the multipart part {@code file}, a PDF or the PNG of one page comes back with
 * the page count in {@value #PAGE_COUNT_HEADER}. The call carries core's {@code SERVICE_CORE} token
 * ({@link ServiceRestClients}).
 * <p>
 * Failures become report problems: the converter down, unreachable, refusing the token or without LibreOffice →
 * 503 {@code CONVERTER_UNAVAILABLE}; too large → 422 {@code REPORT_TOO_LARGE}; a page past the end → 422
 * {@code PAGE_OUT_OF_RANGE} with {@code pageCount}; anything else → 502 {@code CONVERSION_FAILED}. Document bytes
 * are never logged.
 */
@Component
public class PdfClient {

    static final String CONVERT_PATH = "/api/internal/documents/convert";
    static final String PAGE_COUNT_HEADER = "X-Page-Count";

    private static final Logger log = LoggerFactory.getLogger(PdfClient.class);

    private final RestClient notification;
    private final JsonMapper json;

    @Autowired
    public PdfClient(ServiceRestClients clients, ServicesProperties services, ReportsProperties properties,
                     JsonMapper json) {
        // власний клієнт: конвертація LibreOffice довша за типовий тайм-аут сервісних викликів
        this(clients.forService(services.notificationUrl(), properties.convertTimeout()), json);
    }

    PdfClient(RestClient notification, JsonMapper json) {
        this.notification = notification;
        this.json = json;
    }

    /** The whole document as a PDF. */
    public Converted toPdf(byte[] office) {
        return convert(office, "pdf", 1);
    }

    /** One page (1-based) of the document as a PNG. */
    public Converted pageAsPng(byte[] office, int page) {
        if (page < 1) {
            throw new IllegalArgumentException("Pages start at 1: " + page);
        }
        return convert(office, "png", page);
    }

    private Converted convert(byte[] office, String format, int page) {
        Objects.requireNonNull(office, "office");
        MultiValueMap<String, Object> parts = new LinkedMultiValueMap<>();
        parts.add("file", new NamedBytes(office));
        try {
            ResponseEntity<byte[]> response = notification.post()
                    .uri(uri -> uri.path(CONVERT_PATH).queryParam("format", format).queryParam("page", page).build())
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(parts)
                    .retrieve()
                    .toEntity(byte[].class);
            byte[] body = response.getBody();
            if (body == null || body.length == 0) {
                log.warn("The converter answered {} {} with an empty body", response.getStatusCode().value(), format);
                throw ReportProblems.conversionFailed(null);
            }
            return new Converted(body, pageCount(response.getHeaders().getFirst(PAGE_COUNT_HEADER)));
        } catch (RestClientResponseException e) {
            throw mapStatus(e, format);
        } catch (ResourceAccessException | OAuth2AuthorizationException e) {
            log.warn("The PDF converter is unreachable: {}", e.getClass().getSimpleName());
            throw ReportProblems.converterUnavailable(e);
        } catch (RestClientException e) {
            log.warn("The PDF converter call failed: {}", e.getClass().getSimpleName());
            throw ReportProblems.conversionFailed(e);
        }
    }

    private ErrorResponseException mapStatus(RestClientResponseException e, String format) {
        int status = e.getStatusCode().value();
        JsonNode problem = problemOf(e);
        String code = problem.path("code").asString("");
        log.warn("The PDF converter answered {} {} for {}", status, code, format);
        if (status == HttpStatus.CONTENT_TOO_LARGE.value()) {
            return ReportProblems.tooLarge();
        }
        if (status == HttpStatus.UNPROCESSABLE_CONTENT.value() && ReportProblems.PAGE_OUT_OF_RANGE.equals(code)) {
            return ReportProblems.pageOutOfRange(problem.path("pageCount").asInt(0));
        }
        // 401/403: токен ще не прийнято (нова роль, ротація секрету); 404: notification без цього endpoint
        if (status == 401 || status == 403 || status == 404 || status == 502 || status == 503 || status == 504
                || ReportProblems.CONVERTER_UNAVAILABLE.equals(code)) {
            return ReportProblems.converterUnavailable(e);
        }
        return ReportProblems.conversionFailed(e);
    }

    private JsonNode problemOf(RestClientResponseException e) {
        byte[] body = e.getResponseBodyAsByteArray();
        if (body.length == 0) {
            return json.missingNode();
        }
        try {
            return json.readTree(body);
        } catch (JacksonException notJson) {
            return json.missingNode();
        }
    }

    private static int pageCount(String header) {
        if (header == null) {
            return 1;
        }
        try {
            return Math.max(1, Integer.parseInt(header.strip()));
        } catch (NumberFormatException e) {
            return 1;
        }
    }

    /** A converted document and the page count of its PDF. */
    public record Converted(byte[] content, int pageCount) {
    }

    /** The multipart part needs a file name; the converter detects the kind from the bytes, not the name. */
    private static final class NamedBytes extends ByteArrayResource {

        NamedBytes(byte[] content) {
            super(content);
        }

        @Override
        public String getFilename() {
            return "document";
        }
    }
}
