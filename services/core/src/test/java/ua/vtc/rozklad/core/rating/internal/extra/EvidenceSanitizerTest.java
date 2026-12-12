package ua.vtc.rozklad.core.rating.internal.extra;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.rating.RatingExtraEvidence;

/**
 * {@link EvidenceSanitizer}: the type comes from the bytes; EXIF (with a GPS-like marker) and data appended after
 * the image are gone; the EXIF orientation turns the pixels; big photos shrink; PDFs stay; empty, unknown, broken,
 * oversized and lying files are refused with the right codes; file names lose folders and take the real extension.
 */
class EvidenceSanitizerTest {

    private static final String SECRET = "GPS 49.2331N 28.4682E owner Тестенко";

    @Test
    void aJpegLosesItsExifAndAnythingAppendedButKeepsItsPixels() throws IOException {
        byte[] photo = withExif(jpeg(40, 20, Color.RED), 1);
        byte[] tampered = concat(photo, SECRET.getBytes(StandardCharsets.UTF_8));

        EvidenceSanitizer.Clean clean = EvidenceSanitizer.clean(tampered, "IMG_0001.JPG");

        assertThat(clean.contentType()).isEqualTo("image/jpeg");
        assertThat(clean.fileName()).isEqualTo("IMG_0001.jpg");
        String text = new String(clean.content(), StandardCharsets.ISO_8859_1);
        assertThat(text).doesNotContain("Exif").doesNotContain("GPS");
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(clean.content()));
        assertThat(image.getWidth()).isEqualTo(40);
        assertThat(image.getHeight()).isEqualTo(20);
        assertThat(new Color(image.getRGB(20, 10)).getRed()).isGreaterThan(200);
    }

    @Test
    void theExifOrientationTurnsThePhotoUpright() throws IOException {
        // ліва половина червона, права синя; орієнтація 6 = повернути на 90° за годинниковою
        BufferedImage source = new BufferedImage(40, 20, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = source.createGraphics();
        g.setColor(Color.RED);
        g.fillRect(0, 0, 20, 20);
        g.setColor(Color.BLUE);
        g.fillRect(20, 0, 20, 20);
        g.dispose();

        byte[] clean = EvidenceSanitizer.clean(withExif(encode(source, "jpeg"), 6), "turned.jpeg").content();

        BufferedImage upright = ImageIO.read(new ByteArrayInputStream(clean));
        assertThat(upright.getWidth()).isEqualTo(20);
        assertThat(upright.getHeight()).isEqualTo(40);
        // після повороту ліва (червона) половина стає верхньою
        assertThat(new Color(upright.getRGB(10, 5)).getRed()).isGreaterThan(200);
        assertThat(new Color(upright.getRGB(10, 35)).getBlue()).isGreaterThan(200);
        assertThat(EvidenceSanitizer.orientation(withExif(encode(source, "jpeg"), 8))).isEqualTo(8);
        assertThat(EvidenceSanitizer.orientation(encode(source, "jpeg"))).isEqualTo(1);
    }

    @Test
    void bigPhotosShrinkToTheLongSideLimit() throws IOException {
        byte[] big = jpeg(EvidenceSanitizer.MAX_SIDE * 2 + 40, 300, Color.GREEN);

        BufferedImage image = ImageIO.read(new ByteArrayInputStream(EvidenceSanitizer.clean(big, "x.jpg").content()));

        assertThat(image.getWidth()).isEqualTo(EvidenceSanitizer.MAX_SIDE);
        assertThat(image.getHeight()).isLessThan(300);
    }

    @Test
    void aPngStaysAPngWithItsTransparencyAndWithoutTextChunks() throws IOException {
        BufferedImage source = new BufferedImage(10, 10, BufferedImage.TYPE_INT_ARGB);
        source.setRGB(1, 1, 0x80FF0000);
        byte[] png = insertPngText(encode(source, "png"), SECRET);

        EvidenceSanitizer.Clean clean = EvidenceSanitizer.clean(png, "скан.png");

        assertThat(clean.contentType()).isEqualTo("image/png");
        assertThat(clean.fileName()).isEqualTo("скан.png");
        assertThat(new String(clean.content(), StandardCharsets.ISO_8859_1)).doesNotContain("GPS");
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(clean.content()));
        assertThat(image.getColorModel().hasAlpha()).isTrue();
        assertThat(image.getRGB(0, 0) >>> 24).isZero();
    }

    @Test
    void aPdfIsKeptAsItIs() {
        byte[] pdf = "%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF".getBytes(StandardCharsets.US_ASCII);

        EvidenceSanitizer.Clean clean = EvidenceSanitizer.clean(pdf, "../../etc/диплом олімпіади.PDF");

        assertThat(clean.contentType()).isEqualTo("application/pdf");
        assertThat(clean.fileName()).isEqualTo("диплом олімпіади.pdf");
        assertThat(clean.content()).isEqualTo(pdf);
    }

    @Test
    void theTypeComesFromTheBytesNotTheName() {
        byte[] html = "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.UTF_8);

        assertProblem(() -> EvidenceSanitizer.clean(html, "photo.jpg"), HttpStatus.UNPROCESSABLE_CONTENT,
                ExtraProblems.EVIDENCE_UNSUPPORTED);
        // заголовок JPEG без зображення: не читається
        assertProblem(() -> EvidenceSanitizer.clean(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 0, 1, 2},
                "broken.jpg"), HttpStatus.UNPROCESSABLE_CONTENT, ExtraProblems.EVIDENCE_UNSUPPORTED);
        assertProblem(() -> EvidenceSanitizer.clean(new byte[0], "empty.pdf"), HttpStatus.UNPROCESSABLE_CONTENT,
                ExtraProblems.EVIDENCE_UNSUPPORTED);
        assertProblem(() -> EvidenceSanitizer.clean(null, null), HttpStatus.UNPROCESSABLE_CONTENT,
                ExtraProblems.EVIDENCE_UNSUPPORTED);
    }

    @Test
    void aFileAboveFiveMegabytesIsRefused() {
        byte[] large = new byte[RatingExtraEvidence.MAX_BYTES + 1];
        System.arraycopy("%PDF-".getBytes(StandardCharsets.US_ASCII), 0, large, 0, 5);

        assertProblem(() -> EvidenceSanitizer.clean(large, "big.pdf"), HttpStatus.CONTENT_TOO_LARGE,
                ExtraProblems.EVIDENCE_TOO_LARGE);
    }

    @Test
    void namesLoseFoldersAndControlCharacters() {
        assertThat(EvidenceSanitizer.name("C:\\Users\\x\\Сертифікат\u0007.jpeg", EvidenceSanitizer.Kind.JPEG))
                .isEqualTo("Сертифікат.jpg");
        assertThat(EvidenceSanitizer.name(null, EvidenceSanitizer.Kind.PDF)).isEqualTo("доказ.pdf");
        assertThat(EvidenceSanitizer.name("...", EvidenceSanitizer.Kind.PNG)).isEqualTo("доказ.png");
        assertThat(EvidenceSanitizer.name("a".repeat(500) + ".pdf", EvidenceSanitizer.Kind.PDF)).hasSize(124);
    }

    private static void assertProblem(Runnable call, HttpStatus status, String code) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ErrorResponseException.class, problem -> {
            assertThat(problem.getStatusCode()).isEqualTo(status);
            assertThat(problem.getBody().getProperties()).containsEntry("code", code);
        });
    }

    private static byte[] jpeg(int width, int height, Color color) throws IOException {
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(color);
        g.fillRect(0, 0, width, height);
        g.dispose();
        return encode(image, "jpeg");
    }

    private static byte[] encode(BufferedImage image, String format) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, format, out);
        return out.toByteArray();
    }

    /** The JPEG with an APP1 «Exif» segment right after SOI: IFD0 with the orientation and an ASCII tag. */
    static byte[] withExif(byte[] jpeg, int orientation) {
        byte[] text = (SECRET + "\0").getBytes(StandardCharsets.ISO_8859_1);
        ByteArrayOutputStream tiff = new ByteArrayOutputStream();
        tiff.writeBytes(new byte[] {'M', 'M', 0, 42, 0, 0, 0, 8});
        tiff.writeBytes(new byte[] {0, 2});
        // 0x0112 Orientation, SHORT, 1
        tiff.writeBytes(new byte[] {0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, (byte) orientation, 0, 0});
        // 0x010E ImageDescription, ASCII, count, offset 8 + 2 + 24 + 4 = 38
        int count = text.length;
        tiff.writeBytes(new byte[] {0x01, 0x0E, 0, 2, (byte) (count >>> 24), (byte) (count >>> 16),
                (byte) (count >>> 8), (byte) count, 0, 0, 0, 38});
        tiff.writeBytes(new byte[] {0, 0, 0, 0});
        tiff.writeBytes(text);
        byte[] body = concat("Exif\0\0".getBytes(StandardCharsets.ISO_8859_1), tiff.toByteArray());
        int length = body.length + 2;
        byte[] segment = concat(new byte[] {(byte) 0xFF, (byte) 0xE1, (byte) (length >>> 8), (byte) length}, body);
        return concat(concat(Arrays.copyOf(jpeg, 2), segment), Arrays.copyOfRange(jpeg, 2, jpeg.length));
    }

    /** The PNG with a tEXt chunk right after IHDR (the CRC is not checked by readers of ancillary chunks). */
    private static byte[] insertPngText(byte[] png, String text) {
        int afterHeader = 8 + 25;
        byte[] data = ("Comment\0" + text).getBytes(StandardCharsets.ISO_8859_1);
        ByteArrayOutputStream chunk = new ByteArrayOutputStream();
        chunk.writeBytes(new byte[] {(byte) (data.length >>> 24), (byte) (data.length >>> 16),
                (byte) (data.length >>> 8), (byte) data.length});
        byte[] typeAndData = concat("tEXt".getBytes(StandardCharsets.ISO_8859_1), data);
        chunk.writeBytes(typeAndData);
        java.util.zip.CRC32 crc = new java.util.zip.CRC32();
        crc.update(typeAndData);
        long value = crc.getValue();
        chunk.writeBytes(new byte[] {(byte) (value >>> 24), (byte) (value >>> 16), (byte) (value >>> 8),
                (byte) value});
        return concat(concat(Arrays.copyOf(png, afterHeader), chunk.toByteArray()),
                Arrays.copyOfRange(png, afterHeader, png.length));
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] out = Arrays.copyOf(a, a.length + b.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }
}
