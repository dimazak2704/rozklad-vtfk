package ua.vtc.rozklad.core.rating.web;

import java.nio.charset.StandardCharsets;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraDtos.EvidenceFile;

/** An evidence file as a private, never-cached, never-sniffed inline download. */
final class EvidenceResponses {

    private EvidenceResponses() {
    }

    static ResponseEntity<byte[]> of(EvidenceFile file) {
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(file.contentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline()
                        .filename(file.fileName(), StandardCharsets.UTF_8).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(file.content());
    }
}
