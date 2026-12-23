package ua.vtc.rozklad.notification.documents.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.notification.documents.DocumentFormat;
import ua.vtc.rozklad.notification.documents.OrderDocuments;
import ua.vtc.rozklad.notification.documents.OrderDocuments.RenderedDocument;
import ua.vtc.rozklad.notification.documents.PublicHistoryGate;
import ua.vtc.rozklad.notification.web.FieldValidationException;
import ua.vtc.rozklad.notification.web.NotFoundException;

/**
 * Order documents (CONTRACTS §6): published orders are public, drafts are rendered for ADMIN and DISPATCHER
 * from the posted {@code OrderPayload}. A visitor opens only orders of core's public history window
 * ({@link PublicHistoryGate}); signed-in staff (ADMIN, DISPATCHER, TEACHER token) open every published order, so the
 * answer varies by {@code Authorization} and staff answers are private to caches. A correction keeps the order's id,
 * so a stored file is always checked against the ETag ({@code no-cache}); {@code ?revision=N} also refuses a file
 * older than the revision the page shows.
 */
@RestController
@RequestMapping("/api/documents/orders")
@Tag(name = "Документи розпоряджень")
public class DocumentsController {

    private static final String FORMATS = "docx, pdf або png";

    private static final List<String> REQUIRED = List.of("id", "date", "kind", "status");

    private static final List<String> STAFF_AUTHORITIES = List.of("ROLE_ADMIN", "ROLE_DISPATCHER", "ROLE_TEACHER");

    private final OrderDocuments documents;
    private final PublicHistoryGate history;
    private final JsonMapper jsonMapper;

    public DocumentsController(OrderDocuments documents, PublicHistoryGate history, JsonMapper jsonMapper) {
        this.jsonMapper = jsonMapper;
        this.history = history;
        this.documents = documents;
    }

    @GetMapping("/{orderId}.{format}")
    @Operation(summary = "DOCX/PDF/PNG опублікованого розпорядження (публічно)")
    public ResponseEntity<byte[]> published(@PathVariable UUID orderId, @PathVariable String format,
                                            @RequestParam(required = false) Integer revision,
                                            WebRequest request, HttpServletResponse response) {
        DocumentFormat documentFormat = DocumentFormat.fromExtension(format)
                .orElseThrow(() -> new NotFoundException("Формат «" + format + "» не підтримується: " + FORMATS + "."));
        boolean staff = isStaff(SecurityContextHolder.getContext().getAuthentication());
        RenderedDocument document = documents.published(orderId, documentFormat, revision, staff ? date -> {
        } : history::requireVisible);
        // і на 304: кеш, що зберіг відповідь персоналу, не віддасть її відвідувачу
        response.addHeader(HttpHeaders.VARY, HttpHeaders.AUTHORIZATION);
        CacheControl revalidate = CacheControl.noCache();
        response.setHeader(HttpHeaders.CACHE_CONTROL,
                (staff ? revalidate.cachePrivate() : revalidate.cachePublic()).getHeaderValue());
        String etag = "\"" + document.etag() + "\"";
        if (request.checkNotModified(etag)) {
            return null;
        }
        return ResponseEntity.ok()
                .contentType(document.format().mediaType())
                .eTag(etag)
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition(document).toString())
                .body(document.content());
    }

    @PostMapping("/render")
    @Operation(summary = "Попередній перегляд чернетки розпорядження (ADMIN, DISPATCHER)")
    public ResponseEntity<byte[]> render(@RequestParam(defaultValue = "pdf") String format,
                                         @RequestBody JsonNode body) {
        // формат перевіряється до тіла, а тіло читається тут, щоб назвати обов'язкові поля, яких бракує
        DocumentFormat documentFormat = DocumentFormat.fromExtension(format)
                .orElseThrow(() -> new FieldValidationException("format", "Формат має бути " + FORMATS + "."));
        RenderedDocument document = documents.render(payload(body), documentFormat);
        return ResponseEntity.ok()
                .contentType(document.format().mediaType())
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition(document).toString())
                .body(document.content());
    }

    /** {@code OrderPayload} of the body; a missing required field is a 400 on that field. */
    private OrderPayload payload(JsonNode body) {
        if (!body.isObject()) {
            throw new FieldValidationException("body", "Очікується об'єкт розпорядження.");
        }
        for (String required : REQUIRED) {
            if (!body.hasNonNull(required)) {
                throw new FieldValidationException(required, "Обов'язкове поле.");
            }
        }
        try {
            return jsonMapper.treeToValue(body, OrderPayload.class);
        } catch (JacksonException unreadable) {
            String field = unreadable.getPath().stream()
                    .map(reference -> reference.getPropertyName() != null ? reference.getPropertyName()
                            : "[" + reference.getIndex() + "]")
                    .reduce((left, right) -> right.startsWith("[") ? left + right : left + "." + right)
                    .orElse("body");
            throw new FieldValidationException(field, "Значення має неправильний тип або формат.");
        }
    }

    private static boolean isStaff(Authentication authentication) {
        return authentication instanceof JwtAuthenticationToken token && token.isAuthenticated()
                && token.getAuthorities().stream().map(GrantedAuthority::getAuthority).anyMatch(STAFF_AUTHORITIES::contains);
    }

    private static ContentDisposition disposition(RenderedDocument document) {
        ContentDisposition.Builder builder = document.format() == DocumentFormat.DOCX
                ? ContentDisposition.attachment()
                : ContentDisposition.inline();
        return builder.filename(document.fileName()).build();
    }
}
