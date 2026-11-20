package ua.vtc.rozklad.notification.documents;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.DocumentProperties;
import ua.vtc.rozklad.notification.config.OfficeProperties;

/**
 * {@code soffice --headless --convert-to pdf:<filter>} ({@code SOFFICE_PATH}): the Writer filter for DOCX, the Calc
 * filter for XLSX ({@link OfficeFormat#pdfFilter()}). One conversion at a time:
 * LibreOffice cannot share its user profile between processes, and it is memory hungry. {@code soffice} is a
 * launcher (a shell script that runs {@code oosplash}, which starts {@code soffice.bin}): a conversion that times
 * out or is interrupted kills the whole process tree, otherwise a hung {@code soffice.bin} would keep the shared
 * profile and spoil the next conversions until a restart.
 */
@Component
public class LibreOfficeConverter implements DocxToPdfConverter, PdfConverter {

    private static final Logger log = LoggerFactory.getLogger(LibreOfficeConverter.class);
    private static final int LOG_TAIL = 400;

    private final OfficeProperties office;
    private final DocumentProperties documents;
    private final Semaphore oneAtATime = new Semaphore(1, true);

    public LibreOfficeConverter(OfficeProperties office, DocumentProperties documents) {
        this.office = office;
        this.documents = documents;
    }

    @Override
    public boolean isAvailable() {
        return office.conversionEnabled();
    }

    @Override
    public byte[] toPdf(byte[] docx) {
        return toPdf(docx, OfficeFormat.DOCX);
    }

    @Override
    public byte[] toPdf(byte[] content, OfficeFormat format) {
        if (!isAvailable()) {
            throw new ConverterUnavailableException("SOFFICE_PATH не задано");
        }
        long timeoutMs = documents.conversionTimeout().toMillis();
        try {
            if (!oneAtATime.tryAcquire(timeoutMs, TimeUnit.MILLISECONDS)) {
                throw new DocumentRenderingException("LibreOffice is busy for longer than " + timeoutMs + " ms");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new DocumentRenderingException("Interrupted while waiting for LibreOffice", e);
        }
        Path work = null;
        try {
            Files.createDirectories(documents.cachePath());
            work = Files.createTempDirectory(documents.cachePath(), "convert-");
            return convert(content, format, work, timeoutMs);
        } catch (IOException e) {
            throw new DocumentRenderingException("Cannot prepare the conversion: " + e.getMessage(), e);
        } finally {
            oneAtATime.release();
            deleteQuietly(work);
        }
    }

    private byte[] convert(byte[] content, OfficeFormat format, Path work, long timeoutMs) throws IOException {
        // LibreOffice picks the import filter by the extension and names the output after the input
        Path input = work.resolve("document." + format.extension());
        Path output = work.resolve("document.pdf");
        Path logFile = work.resolve("soffice.log");
        Files.write(input, content);
        Path profile = documents.cachePath().resolve("libreoffice-profile");
        List<String> command = command(office.sofficePath(), profile, format, work, input);
        Process process;
        try {
            process = new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(logFile.toFile()).start();
        } catch (IOException e) {
            throw new ConverterUnavailableException("не вдалося запустити " + office.sofficePath());
        }
        try {
            if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                destroyTree(process);
                throw new DocumentRenderingException("LibreOffice did not finish in " + timeoutMs + " ms");
            }
        } catch (InterruptedException e) {
            destroyTree(process);
            Thread.currentThread().interrupt();
            throw new DocumentRenderingException("Interrupted while converting", e);
        }
        if (process.exitValue() != 0 || !Files.exists(output)) {
            throw new DocumentRenderingException("LibreOffice exit code " + process.exitValue() + ": "
                    + tail(logFile));
        }
        byte[] pdf = Files.readAllBytes(output);
        log.debug("Converted {} ({} bytes) to PDF ({} bytes)", format, content.length, pdf.length);
        return pdf;
    }

    /** The {@code soffice} command line: a private profile, no UI, the export filter of {@code format}. */
    static List<String> command(String soffice, Path profile, OfficeFormat format, Path outDir, Path input) {
        return List.of(soffice,
                "-env:UserInstallation=" + profile.toUri(),
                "--headless", "--invisible", "--norestore", "--nolockcheck", "--nodefault", "--nofirststartwizard",
                "--convert-to", "pdf:" + format.pdfFilter(), "--outdir", outDir.toString(), input.toString());
    }

    /**
     * Kills {@code process} and everything it started. Descendants are collected first: once the launcher is dead
     * its children are re-parented and no longer listed as its descendants.
     */
    static void destroyTree(Process process) {
        List<ProcessHandle> descendants = process.descendants().toList();
        process.destroyForcibly();
        descendants.forEach(ProcessHandle::destroyForcibly);
        if (!descendants.isEmpty()) {
            log.warn("LibreOffice stopped together with {} child process(es)", descendants.size());
        }
    }

    private static String tail(Path logFile) {
        try {
            String text = Files.readString(logFile, StandardCharsets.UTF_8).strip();
            return text.length() <= LOG_TAIL ? text : text.substring(text.length() - LOG_TAIL);
        } catch (IOException | UncheckedIOException e) {
            return "(no log)";
        }
    }

    private static void deleteQuietly(Path directory) {
        if (directory == null) {
            return;
        }
        try (Stream<Path> paths = Files.walk(directory)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException e) {
                    log.debug("Cannot delete {}: {}", path, e.getMessage());
                }
            });
        } catch (IOException e) {
            log.debug("Cannot clean {}: {}", directory, e.getMessage());
        }
    }
}
