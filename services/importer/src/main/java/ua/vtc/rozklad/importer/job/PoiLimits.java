package ua.vtc.rozklad.importer.job;

import org.apache.poi.openxml4j.util.ZipArchiveFakeEntry;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.util.IOUtils;
import org.springframework.context.annotation.Configuration;

/**
 * Process-wide limits of Apache POI for uploaded XLSX, DOCX and DOC. POI's defaults let one part of a package
 * unpack to 100 MB, and XmlBeans needs several times that: a small crafted file then ran the importer's 320 MB
 * heap out, and {@code -XX:+ExitOnOutOfMemoryError} took every running job down. The largest real part (a
 * timetable sheet, a program with pictures) is under 2 MB.
 * <ul>
 *   <li>one package part: at most {@value #MAX_ENTRY_BYTES} bytes unpacked (zip in memory and on disk);</li>
 *   <li>one allocation of a record (DOC, OLE2): at most {@value #MAX_RECORD_BYTES} bytes, the upload limit.</li>
 * </ul>
 * A file over a limit fails to open, and the parsers report it as damaged ({@link ExcelWorkbooks}).
 */
@Configuration(proxyBeanMethods = false)
public class PoiLimits {

    static final int MAX_ENTRY_BYTES = 16 * 1024 * 1024;
    static final int MAX_RECORD_BYTES = 25 * 1024 * 1024;

    public PoiLimits() {
        apply();
    }

    /** Idempotent; also called by tests that open documents without the Spring context. */
    public static void apply() {
        ZipArchiveFakeEntry.setMaxEntrySize(MAX_ENTRY_BYTES);
        ZipSecureFile.setMaxEntrySize(MAX_ENTRY_BYTES);
        IOUtils.setByteArrayMaxOverride(MAX_RECORD_BYTES);
    }
}
