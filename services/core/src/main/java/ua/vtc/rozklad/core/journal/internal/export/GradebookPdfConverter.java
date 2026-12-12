package ua.vtc.rozklad.core.journal.internal.export;

import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import ua.vtc.rozklad.core.shared.http.ServiceRestClients;
import ua.vtc.rozklad.core.shared.http.ServicesProperties;

/**
 * Turns the archival DOCX of a gradebook into a PDF through notification's converter
 * {@code POST /api/internal/documents/convert?format=pdf} (0b-4a, DEC-11: no LibreOffice in core), with core's
 * {@code SERVICE_CORE} token from {@link ServiceRestClients}. The journal keeps its own small client because it
 * must not use the {@code reports} module.
 * <p>
 * The converter down, unreachable, refusing the token or without the endpoint → 503 {@code CONVERTER_UNAVAILABLE};
 * too large → 422 {@code EXPORT_TOO_LARGE}; anything else → 502 {@code CONVERSION_FAILED}. Document bytes are
 * never logged.
 */
@Component
public class GradebookPdfConverter {

    static final String CONVERT_PATH = "/api/internal/documents/convert";

    private static final Logger log = LoggerFactory.getLogger(GradebookPdfConverter.class);

    private final RestClient notification;

    @Autowired
    public GradebookPdfConverter(ServiceRestClients clients, ServicesProperties services,
                                 GradebookExportProperties properties) {
        // власний клієнт: конвертація LibreOffice довша за типовий тайм-аут сервісних викликів
        this(clients.forService(services.notificationUrl(), properties.convertTimeout()));
    }

    GradebookPdfConverter(RestClient notification) {
        this.notification = notification;
    }

    /** The DOCX as a PDF. */
    public byte[] toPdf(byte[] docx) {
        Objects.requireNonNull(docx, "docx");
        MultiValueMap<String, Object> parts = new LinkedMultiValueMap<>();
        parts.add("file", new NamedBytes(docx));
        try {
            byte[] body = notification.post()
                    .uri(uri -> uri.path(CONVERT_PATH).queryParam("format", "pdf").queryParam("page", 1).build())
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(parts)
                    .retrieve()
                    .body(byte[].class);
            if (body == null || body.length == 0) {
                log.warn("The converter answered the gradebook PDF with an empty body");
                throw ExportProblems.conversionFailed(null);
            }
            return body;
        } catch (RestClientResponseException e) {
            throw mapStatus(e);
        } catch (ResourceAccessException | OAuth2AuthorizationException e) {
            log.warn("The PDF converter is unreachable: {}", e.getClass().getSimpleName());
            throw ExportProblems.converterUnavailable(e);
        } catch (RestClientException e) {
            log.warn("The PDF converter call failed: {}", e.getClass().getSimpleName());
            throw ExportProblems.conversionFailed(e);
        }
    }

    private static ErrorResponseException mapStatus(RestClientResponseException e) {
        int status = e.getStatusCode().value();
        log.warn("The PDF converter answered {} for a gradebook", status);
        if (status == HttpStatus.CONTENT_TOO_LARGE.value()) {
            return ExportProblems.tooLarge();
        }
        // 401/403: токен ще не прийнято; 404: notification без цього endpoint
        if (status == 401 || status == 403 || status == 404 || status == 502 || status == 503 || status == 504
                || e.getResponseBodyAsString().contains(ExportProblems.CONVERTER_UNAVAILABLE)) {
            return ExportProblems.converterUnavailable(e);
        }
        return ExportProblems.conversionFailed(e);
    }

    /** The multipart part needs a file name; the converter detects the kind from the bytes. */
    private static final class NamedBytes extends ByteArrayResource {

        NamedBytes(byte[] content) {
            super(content);
        }

        @Override
        public String getFilename() {
            return "gradebook.docx";
        }
    }
}
