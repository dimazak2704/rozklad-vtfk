package ua.vtc.rozklad.core.rating.internal.extra;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Iterator;
import java.util.Locale;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.ImageOutputStream;
import ua.vtc.rozklad.core.rating.RatingExtraEvidence;

/**
 * Makes an uploaded evidence file safe to keep and show (R-03, ROADMAP §4.3 rule 9). The type is taken from the
 * bytes, never from the client's header or name: a JPEG or PNG is decoded and drawn anew from its pixels only, so
 * EXIF (GPS, camera, owner), ICC profiles, comments and anything appended after the image are gone; the EXIF
 * orientation is applied to the pixels first, so a phone photo stays upright. Big photos are scaled down to
 * {@value #MAX_SIDE} px on the long side; the header's size is checked before any pixel is decoded. A PDF is kept
 * as it is after its signature is checked. Pure: no I/O besides the given bytes.
 */
public final class EvidenceSanitizer {

    /** The long side of a stored picture at most. */
    static final int MAX_SIDE = 2560;
    /** Pictures whose header claims more than this per side are refused before decoding. */
    static final int MAX_SOURCE_SIDE = 16_000;
    /** And more pixels than this. */
    static final long MAX_SOURCE_PIXELS = 60_000_000L;

    private static final float JPEG_QUALITY = 0.9f;
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    private static final byte[] PDF = "%PDF-".getBytes(StandardCharsets.US_ASCII);
    private static final int FILE_NAME_MAX = 120;

    private EvidenceSanitizer() {
    }

    /**
     * @param fileName the client's name, used only to name the stored file (sanitised; the extension follows the
     *                 real type)
     * @throws org.springframework.web.ErrorResponseException 413 {@value ExtraProblems#EVIDENCE_TOO_LARGE} above
     *         5 MB, 422 {@value ExtraProblems#EVIDENCE_UNSUPPORTED} for an empty, unknown or unreadable file
     */
    public static Clean clean(byte[] content, String fileName) {
        if (content == null || content.length == 0) {
            throw ExtraProblems.evidenceUnsupported();
        }
        if (content.length > RatingExtraEvidence.MAX_BYTES) {
            throw ExtraProblems.evidenceTooLarge();
        }
        Kind kind = sniff(content);
        byte[] clean = switch (kind) {
            case PDF -> content;
            case JPEG -> redraw(content, orientation(content), "jpeg");
            case PNG -> redraw(content, 1, "png");
        };
        if (clean.length > RatingExtraEvidence.MAX_BYTES) {
            throw ExtraProblems.evidenceTooLarge();
        }
        return new Clean(kind.contentType, name(fileName, kind), clean);
    }

    static Kind sniff(byte[] content) {
        if (content.length >= 3 && (content[0] & 0xFF) == 0xFF && (content[1] & 0xFF) == 0xD8
                && (content[2] & 0xFF) == 0xFF) {
            return Kind.JPEG;
        }
        if (startsWith(content, PNG)) {
            return Kind.PNG;
        }
        if (startsWith(content, PDF)) {
            return Kind.PDF;
        }
        throw ExtraProblems.evidenceUnsupported();
    }

    /**
     * The EXIF orientation (1..8) of a JPEG: tag 0x0112 of IFD0 in the first APP1 «Exif» segment; 1 when there is
     * none or it cannot be read.
     */
    static int orientation(byte[] jpeg) {
        int at = 2;
        while (at + 4 <= jpeg.length && (jpeg[at] & 0xFF) == 0xFF) {
            int marker = jpeg[at + 1] & 0xFF;
            if (marker == 0xDA || marker == 0xD9) {
                return 1;
            }
            int length = ((jpeg[at + 2] & 0xFF) << 8) | (jpeg[at + 3] & 0xFF);
            if (length < 2 || at + 2 + length > jpeg.length) {
                return 1;
            }
            if (marker == 0xE1 && length >= 8 && jpeg[at + 4] == 'E' && jpeg[at + 5] == 'x' && jpeg[at + 6] == 'i'
                    && jpeg[at + 7] == 'f') {
                return tiffOrientation(jpeg, at + 10, at + 2 + length);
            }
            at += 2 + length;
        }
        return 1;
    }

    private static int tiffOrientation(byte[] data, int tiff, int end) {
        try {
            if (tiff + 8 > end) {
                return 1;
            }
            ByteBuffer buffer = ByteBuffer.wrap(data, 0, end);
            if (data[tiff] == 'I' && data[tiff + 1] == 'I') {
                buffer.order(ByteOrder.LITTLE_ENDIAN);
            } else if (data[tiff] == 'M' && data[tiff + 1] == 'M') {
                buffer.order(ByteOrder.BIG_ENDIAN);
            } else {
                return 1;
            }
            int ifd = tiff + buffer.getInt(tiff + 4);
            if (ifd < tiff || ifd + 2 > end) {
                return 1;
            }
            int entries = buffer.getShort(ifd) & 0xFFFF;
            for (int i = 0; i < entries; i++) {
                int entry = ifd + 2 + i * 12;
                if (entry + 12 > end) {
                    return 1;
                }
                if ((buffer.getShort(entry) & 0xFFFF) == 0x0112) {
                    int value = buffer.getShort(entry + 8) & 0xFFFF;
                    return value >= 1 && value <= 8 ? value : 1;
                }
            }
            return 1;
        } catch (IndexOutOfBoundsException broken) {
            return 1;
        }
    }

    private static byte[] redraw(byte[] content, int orientation, String format) {
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(content))) {
            Iterator<ImageReader> readers = in == null ? null : ImageIO.getImageReaders(in);
            if (readers == null || !readers.hasNext()) {
                throw ExtraProblems.evidenceUnsupported();
            }
            ImageReader reader = readers.next();
            try {
                if (!format.equals(reader.getFormatName().toLowerCase(Locale.ROOT))) {
                    throw ExtraProblems.evidenceUnsupported();
                }
                // метадані не читаємо: ні EXIF, ні ICC, ні коментарі до нового файла не потраплять
                reader.setInput(in, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width <= 0 || height <= 0 || width > MAX_SOURCE_SIDE || height > MAX_SOURCE_SIDE
                        || (long) width * height > MAX_SOURCE_PIXELS) {
                    throw ExtraProblems.evidenceUnsupported();
                }
                ImageReadParam param = reader.getDefaultReadParam();
                // велике фото читаємо через рядок/стовпець: пам'яті менше, а результат однаково зменшиться
                int subsampling = Math.max(1, Math.max(width, height) / (MAX_SIDE * 2));
                param.setSourceSubsampling(subsampling, subsampling, 0, 0);
                BufferedImage image = reader.read(0, param);
                boolean alpha = "png".equals(format) && image.getColorModel().hasAlpha();
                BufferedImage upright = draw(image, orientation, alpha);
                return "png".equals(format) ? png(upright) : jpeg(upright);
            } finally {
                reader.dispose();
            }
        } catch (IOException | RuntimeException unreadable) {
            if (unreadable instanceof org.springframework.web.ErrorResponseException problem) {
                throw problem;
            }
            throw ExtraProblems.evidenceUnsupported();
        }
    }

    /** The picture turned upright by the EXIF orientation and scaled down (never up) to {@link #MAX_SIDE}. */
    static BufferedImage draw(BufferedImage source, int orientation, boolean alpha) {
        int w = source.getWidth();
        int h = source.getHeight();
        boolean turned = orientation >= 5;
        int uprightW = turned ? h : w;
        int uprightH = turned ? w : h;
        double scale = Math.min(1.0, (double) MAX_SIDE / Math.max(uprightW, uprightH));
        int targetW = Math.max(1, (int) Math.round(uprightW * scale));
        int targetH = Math.max(1, (int) Math.round(uprightH * scale));
        AffineTransform transform = AffineTransform.getScaleInstance(
                (double) targetW / uprightW, (double) targetH / uprightH);
        transform.concatenate(orient(orientation, w, h));
        BufferedImage target = new BufferedImage(targetW, targetH,
                alpha ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB);
        Graphics2D g = target.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            if (!alpha) {
                g.setColor(Color.WHITE);
                g.fillRect(0, 0, targetW, targetH);
            }
            g.drawImage(source, transform, null);
        } finally {
            g.dispose();
        }
        return target;
    }

    /** Source pixel (x, y) → upright pixel for the EXIF orientations 1..8. */
    private static AffineTransform orient(int orientation, int w, int h) {
        return switch (orientation) {
            case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
            case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
            case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
            case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
            case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
            case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
            case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
            default -> new AffineTransform();
        };
    }

    private static byte[] jpeg(BufferedImage image) throws IOException {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ImageOutputStream out = ImageIO.createImageOutputStream(bytes)) {
            writer.setOutput(out);
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(JPEG_QUALITY);
            // без метаданих: лише JFIF-заголовок, який записувач додає сам
            writer.write(null, new IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
        return bytes.toByteArray();
    }

    private static byte[] png(BufferedImage image) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        if (!ImageIO.write(image, "png", bytes)) {
            throw new IOException("no PNG writer");
        }
        return bytes.toByteArray();
    }

    /** A plain file name: no folders or control characters, at most {@value #FILE_NAME_MAX} characters. */
    static String name(String original, Kind kind) {
        String base = original == null ? "" : original;
        base = base.substring(Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\')) + 1);
        int dot = base.lastIndexOf('.');
        if (dot >= 0) {
            base = base.substring(0, dot);
        }
        base = base.replaceAll("[\\p{Cntrl}\"<>:|?*]", "").strip();
        if (base.isEmpty() || base.chars().allMatch(c -> c == '.')) {
            base = "доказ";
        }
        if (base.length() > FILE_NAME_MAX) {
            base = base.substring(0, FILE_NAME_MAX);
        }
        return base + "." + kind.extension;
    }

    private static boolean startsWith(byte[] content, byte[] prefix) {
        return content.length >= prefix.length
                && Arrays.equals(content, 0, prefix.length, prefix, 0, prefix.length);
    }

    enum Kind {
        JPEG("image/jpeg", "jpg"),
        PNG("image/png", "png"),
        PDF("application/pdf", "pdf");

        final String contentType;
        final String extension;

        Kind(String contentType, String extension) {
            this.contentType = contentType;
            this.extension = extension;
        }
    }

    /** The file to store. */
    public record Clean(String contentType, String fileName, byte[] content) {
    }
}
