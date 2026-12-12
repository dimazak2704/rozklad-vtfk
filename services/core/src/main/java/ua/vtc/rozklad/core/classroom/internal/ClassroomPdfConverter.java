package ua.vtc.rozklad.core.classroom.internal;

import java.net.URI;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;
import ua.vtc.rozklad.core.shared.http.ServicesProperties;

/**
 * The curator's list as a PDF: its DOCX through notification's converter
 * {@code POST /api/internal/documents/convert?format=pdf} (DEC-11: no LibreOffice in core) with core's
 * {@code SERVICE_CORE} token. The module keeps its own small client: it must not use {@code reports} (a leaf) or the
 * journal's internals. The converter down → 503 {@code CONVERTER_UNAVAILABLE}, anything else → 502
 * {@code CONVERSION_FAILED}. Document bytes are never logged.
 */
@Component
class ClassroomPdfConverter {

    static final String CONVERT_PATH = "/api/internal/documents/convert";
    static final String CONVERTER_UNAVAILABLE = "CONVERTER_UNAVAILABLE";
    static final String CONVERSION_FAILED = "CONVERSION_FAILED";

    private static final Logger log = LoggerFactory.getLogger(ClassroomPdfConverter.class);

    private final RestClient notification;

    @Autowired
    ClassroomPdfConverter(ServiceRestClients clients, ServicesProperties services, ClassroomProperties properties) {
        this(clients.forService(services.notificationUrl(), properties.convertTimeout()));
    }

    ClassroomPdfConverter(RestClient notification) {
        this.notification = notification;
    }

    byte[] toPdf(byte[] docx) {
        Objects.requireNonNull(docx, "docx");
        MultiValueMap<String, Object> parts = new LinkedMultiValueMap<>();
        parts.add("file", new NamedBytes(docx));
        try {
            byte[] body = notification.post()
                    .uri(uri -> uri.path(CONVERT_PATH).queryParam("format", "pdf").build())
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(parts)
                    .retrieve()
                    .body(byte[].class);
            if (body == null || body.length == 0) {
                log.warn("The converter answered the classroom list PDF with an empty body");
                throw failed();
            }
            return body;
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            log.warn("The PDF converter answered {} for a classroom list", status);
            if (status == 401 || status == 403 || status == 404 || status == 502 || status == 503 || status == 504) {
                throw unavailable();
            }
            throw failed();
        } catch (ResourceAccessException | OAuth2AuthorizationException e) {
            log.warn("The PDF converter is unreachable: {}", e.getClass().getSimpleName());
            throw unavailable();
        } catch (RestClientException e) {
            log.warn("The PDF converter call failed: {}", e.getClass().getSimpleName());
            throw failed();
        }
    }

    private static ErrorResponseException unavailable() {
        return problem(HttpStatus.SERVICE_UNAVAILABLE, ProblemTypes.SERVICE_UNAVAILABLE, CONVERTER_UNAVAILABLE,
                "Перетворення на PDF зараз недоступне. Завантажте XLSX або спробуйте пізніше.");
    }

    private static ErrorResponseException failed() {
        return problem(HttpStatus.BAD_GATEWAY, ProblemTypes.SERVICE_UNAVAILABLE, CONVERSION_FAILED,
                "Не вдалося перетворити список на PDF. Завантажте XLSX або спробуйте пізніше.");
    }

    private static ErrorResponseException problem(HttpStatus status, URI type, String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(type);
        body.setTitle("Документ недоступний");
        body.setProperty("code", code);
        return new ErrorResponseException(status, body, null);
    }

    /** The multipart part needs a file name; the converter detects the kind from the bytes. */
    private static final class NamedBytes extends ByteArrayResource {

        NamedBytes(byte[] content) {
            super(content);
        }

        @Override
        public String getFilename() {
            return "classroom.docx";
        }
    }
}
