package ua.vtc.rozklad.notification.documents.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.io.UncheckedIOException;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import ua.vtc.rozklad.notification.documents.DocumentConversion;
import ua.vtc.rozklad.notification.documents.DocumentConversion.ConvertedDocument;
import ua.vtc.rozklad.notification.documents.DocumentFormat;
import ua.vtc.rozklad.notification.documents.DocumentTooLargeException;
import ua.vtc.rozklad.notification.web.FieldValidationException;

/**
 * PDF for core's reports (diploma ROADMAP 0b-4a): {@code POST /api/internal/documents/convert}, SERVICE_CORE only
 * ({@code SecurityConfig}); the gateway never routes {@code /api/internal/**}.
 *
 * <p>Request: {@code multipart/form-data} with the part {@code file} (a DOCX or an XLSX, at most 20 MB; the kind
 * is read from the bytes, the part's file name and content type are not trusted), query {@code format=pdf|png}
 * (default {@code pdf}) and {@code page} (1-based, default 1, PNG only). Answer: the PDF, or the PNG of that page
 * (the whole page, uncropped), with the page count of the PDF in {@value #PAGE_COUNT_HEADER}. Errors are
 * ProblemDetail with a {@code code}: 413 {@code DOCUMENT_TOO_LARGE}, 415 {@code UNSUPPORTED_DOCUMENT}, 422
 * {@code PAGE_OUT_OF_RANGE} (+ {@code pageCount}), 503 {@code CONVERTER_UNAVAILABLE}, 500 {@code CONVERSION_FAILED};
 * 400 (validation, {@code errors[]}) for a bad {@code format} or {@code page}, an empty or missing {@code file}.
 */
@RestController
@RequestMapping("/api/internal/documents")
@Tag(name = "Конвертація документів (внутрішнє)")
public class DocumentsInternalController {

    public static final String PAGE_COUNT_HEADER = "X-Page-Count";
    /** More pages than any report has; a larger number is a client error, not a missing page. */
    static final int MAX_PAGE = 10_000;

    private final DocumentConversion conversion;

    public DocumentsInternalController(DocumentConversion conversion) {
        this.conversion = conversion;
    }

    @PostMapping(path = "/convert", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "DOCX/XLSX → PDF або PNG сторінки (лише SERVICE_CORE)")
    public ResponseEntity<byte[]> convert(@RequestPart("file") MultipartFile file,
                                          @RequestParam(defaultValue = "pdf") String format,
                                          @RequestParam(defaultValue = "1") int page) {
        DocumentFormat target = DocumentFormat.fromExtension(format)
                .filter(candidate -> candidate != DocumentFormat.DOCX)
                .orElseThrow(() -> new FieldValidationException("format", "Формат має бути pdf або png."));
        if (page < 1 || page > MAX_PAGE) {
            throw new FieldValidationException("page", "Номер сторінки має бути від 1 до " + MAX_PAGE + ".");
        }
        // the size is known before the bytes are read
        if (file.getSize() > DocumentConversion.MAX_INPUT_BYTES) {
            throw new DocumentTooLargeException(DocumentConversion.MAX_INPUT_BYTES);
        }
        if (file.isEmpty()) {
            throw new FieldValidationException("file", "Файл порожній.");
        }
        ConvertedDocument converted = conversion.convert(bytes(file), target, page);
        String fileName = target == DocumentFormat.PDF ? "document.pdf" : "page-" + page + ".png";
        return ResponseEntity.ok()
                .contentType(converted.format().mediaType())
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.inline().filename(fileName).build().toString())
                .header(PAGE_COUNT_HEADER, String.valueOf(converted.pageCount()))
                .body(converted.content());
    }

    private static byte[] bytes(MultipartFile file) {
        try {
            return file.getBytes();
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read the uploaded document", e);
        }
    }
}
