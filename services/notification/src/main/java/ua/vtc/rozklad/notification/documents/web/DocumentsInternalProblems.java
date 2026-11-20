package ua.vtc.rozklad.notification.documents.web;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import ua.vtc.rozklad.notification.documents.ConverterUnavailableException;
import ua.vtc.rozklad.notification.documents.DocumentRenderingException;
import ua.vtc.rozklad.notification.documents.DocumentTooLargeException;
import ua.vtc.rozklad.notification.documents.PageOutOfRangeException;
import ua.vtc.rozklad.notification.documents.UnsupportedDocumentException;
import ua.vtc.rozklad.notification.web.RequestIdFilter;

/**
 * Errors of {@link DocumentsInternalController} with a stable {@code code} that core's {@code PdfClient} maps
 * (503 {@code CONVERTER_UNAVAILABLE} becomes core's own 503 for PDF only). Runs before the service-wide
 * {@code ApiExceptionHandler}, which still answers validation errors and everything else.
 */
@RestControllerAdvice(assignableTypes = DocumentsInternalController.class)
@Order(Ordered.HIGHEST_PRECEDENCE)
public class DocumentsInternalProblems {

    public static final String CONVERTER_UNAVAILABLE = "CONVERTER_UNAVAILABLE";
    public static final String CONVERSION_FAILED = "CONVERSION_FAILED";

    private static final Logger log = LoggerFactory.getLogger(DocumentsInternalProblems.class);
    private static final String TYPE_PREFIX = "urn:rozklad:problem:";

    @ExceptionHandler(DocumentTooLargeException.class)
    ResponseEntity<ProblemDetail> tooLarge(DocumentTooLargeException ex, HttpServletRequest request) {
        return problem(HttpStatus.CONTENT_TOO_LARGE, "payload-too-large", "Завеликий документ",
                ex.getMessage(), DocumentTooLargeException.CODE, request);
    }

    @ExceptionHandler(UnsupportedDocumentException.class)
    ResponseEntity<ProblemDetail> unsupported(UnsupportedDocumentException ex, HttpServletRequest request) {
        return problem(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported-media-type", "Непідтримуваний документ",
                ex.getMessage(), UnsupportedDocumentException.CODE, request);
    }

    @ExceptionHandler(PageOutOfRangeException.class)
    ResponseEntity<ProblemDetail> pageOutOfRange(PageOutOfRangeException ex, HttpServletRequest request) {
        ResponseEntity<ProblemDetail> response = problem(HttpStatus.UNPROCESSABLE_CONTENT, "business-rule",
                "Немає такої сторінки", ex.getMessage(), PageOutOfRangeException.CODE, request);
        response.getBody().setProperty("pageCount", ex.pageCount());
        return response;
    }

    @ExceptionHandler(ConverterUnavailableException.class)
    ResponseEntity<ProblemDetail> unavailable(ConverterUnavailableException ex, HttpServletRequest request) {
        log.warn("{}", ex.getMessage());
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "service-unavailable", ConverterUnavailableException.MESSAGE,
                "Конвертер PDF недоступний: на цьому сервері немає LibreOffice. DOCX і XLSX доступні.",
                CONVERTER_UNAVAILABLE, request);
    }

    @ExceptionHandler(DocumentRenderingException.class)
    ResponseEntity<ProblemDetail> failed(DocumentRenderingException ex, HttpServletRequest request) {
        log.error("Document conversion failed: {}", ex.getMessage(), ex);
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "document-rendering", "Не вдалося сформувати документ",
                "Не вдалося перетворити документ на PDF. Спробуйте ще раз або завантажте DOCX чи XLSX.",
                CONVERSION_FAILED, request);
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String type, String title,
                                                         String detail, String code, HttpServletRequest request) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(URI.create(TYPE_PREFIX + type));
        body.setTitle(title);
        body.setInstance(URI.create(request.getRequestURI()));
        body.setProperty("code", code);
        String requestId = MDC.get(RequestIdFilter.MDC_KEY);
        if (requestId != null) {
            body.setProperty("requestId", requestId);
        }
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body);
    }
}
