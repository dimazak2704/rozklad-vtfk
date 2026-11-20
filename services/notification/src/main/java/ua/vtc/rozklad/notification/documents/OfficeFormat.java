package ua.vtc.rozklad.notification.documents;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * Office Open XML documents that LibreOffice turns into PDF here. The kind is read from the bytes, not from a file
 * name: an OOXML package is a ZIP whose entry names (stored uncompressed in the local headers and the central
 * directory) include {@code word/document.xml} for a DOCX and {@code xl/workbook.xml} for an XLSX.
 */
public enum OfficeFormat {
    DOCX("docx", "writer_pdf_Export", "word/document.xml"),
    XLSX("xlsx", "calc_pdf_Export", "xl/workbook.xml");

    private static final byte[] ZIP_LOCAL_HEADER = {'P', 'K', 3, 4};

    private final String extension;
    private final String pdfFilter;
    private final byte[] mainPart;

    OfficeFormat(String extension, String pdfFilter, String mainPart) {
        this.extension = extension;
        this.pdfFilter = pdfFilter;
        this.mainPart = mainPart.getBytes(StandardCharsets.US_ASCII);
    }

    public String extension() {
        return extension;
    }

    /** LibreOffice export filter: Writer for documents, Calc for spreadsheets. */
    public String pdfFilter() {
        return pdfFilter;
    }

    /**
     * The format of {@code content}; empty when it is not a ZIP, names neither main part, or names both (a
     * package that claims to be a document and a spreadsheet at once is not converted).
     */
    public static Optional<OfficeFormat> detect(byte[] content) {
        if (content == null || !startsWith(content, ZIP_LOCAL_HEADER)) {
            return Optional.empty();
        }
        OfficeFormat found = null;
        for (OfficeFormat format : values()) {
            if (indexOf(content, format.mainPart) >= 0) {
                if (found != null) {
                    return Optional.empty();
                }
                found = format;
            }
        }
        return Optional.ofNullable(found);
    }

    private static boolean startsWith(byte[] content, byte[] prefix) {
        if (content.length < prefix.length) {
            return false;
        }
        for (int i = 0; i < prefix.length; i++) {
            if (content[i] != prefix[i]) {
                return false;
            }
        }
        return true;
    }

    static int indexOf(byte[] content, byte[] needle) {
        int last = content.length - needle.length;
        outer:
        for (int i = 0; i <= last; i++) {
            if (content[i] != needle[0]) {
                continue;
            }
            for (int j = 1; j < needle.length; j++) {
                if (content[i + j] != needle[j]) {
                    continue outer;
                }
            }
            return i;
        }
        return -1;
    }
}
