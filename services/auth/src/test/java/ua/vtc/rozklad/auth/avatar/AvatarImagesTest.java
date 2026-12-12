package ua.vtc.rozklad.auth.avatar;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.auth.support.PictureServer;

/** The stored avatar is drawn anew: square, at most 256 px, JPEG, and nothing of the source file survives. */
class AvatarImagesTest {

    private static final String SECRET = "GPS-49.2331N-28.4682E-SECRET";

    @Test
    void exifCommentsAndAppendedBytesAreStripped() throws IOException {
        byte[] source = withExifCommentAndTrailer(PictureServer.jpeg(400, 400));
        assertThat(new String(source, StandardCharsets.ISO_8859_1)).contains("Exif").contains(SECRET);

        byte[] stored = AvatarImages.reencode(source, 256, 4096).orElseThrow();

        String text = new String(stored, StandardCharsets.ISO_8859_1);
        assertThat(text).doesNotContain("Exif").doesNotContain(SECRET).doesNotContain("APPENDED");
        assertThat(stored[0] & 0xff).isEqualTo(0xFF);
        assertThat(stored[1] & 0xff).isEqualTo(0xD8);
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(stored));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(256);
    }

    @Test
    void aWidePictureIsCroppedToItsCentreAndScaledDown() throws IOException {
        byte[] stored = AvatarImages.reencode(PictureServer.png(900, 300), 256, 4096).orElseThrow();

        BufferedImage image = ImageIO.read(new ByteArrayInputStream(stored));
        assertThat(image.getWidth()).isEqualTo(256);
        assertThat(image.getHeight()).isEqualTo(256);
        // the centre of the source is the red square: it fills the middle of the crop
        int centre = image.getRGB(128, 128);
        assertThat((centre >> 16) & 0xff).isGreaterThan(200);
        assertThat(centre & 0xff).isLessThan(60);
    }

    @Test
    void aSmallPictureIsNotScaledUp() throws IOException {
        byte[] stored = AvatarImages.reencode(PictureServer.jpeg(96, 96), 256, 4096).orElseThrow();

        assertThat(ImageIO.read(new ByteArrayInputStream(stored)).getWidth()).isEqualTo(96);
    }

    @Test
    void aHugeOrUnreadableOrForeignFormatGivesNothing() throws IOException {
        assertThat(AvatarImages.reencode(PictureServer.png(5000, 8), 256, 4096)).isEmpty();
        assertThat(AvatarImages.reencode("<svg xmlns='http://www.w3.org/2000/svg'/>".getBytes(), 256, 4096))
                .isEmpty();
        assertThat(AvatarImages.reencode(new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 1, 2, 3}, 256, 4096))
                .isEmpty();
        assertThat(AvatarImages.reencode(new byte[0], 256, 4096)).isEmpty();
        assertThat(AvatarImages.reencode(null, 256, 4096)).isEmpty();
        assertThat(AvatarImages.reencode(bmp(), 256, 4096)).isEqualTo(Optional.empty());
    }

    private static byte[] bmp() throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(20, 20, BufferedImage.TYPE_INT_RGB), "bmp", out);
        return out.toByteArray();
    }

    /** Inserts an EXIF APP1 and a COM segment after SOI and appends bytes after EOI, as a phone camera might. */
    static byte[] withExifCommentAndTrailer(byte[] jpeg) {
        byte[] exifBody = ("Exif\0\0II*\0" + SECRET).getBytes(StandardCharsets.ISO_8859_1);
        byte[] comment = ("camera " + SECRET).getBytes(StandardCharsets.ISO_8859_1);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(jpeg, 0, 2);
        segment(out, 0xE1, exifBody);
        segment(out, 0xFE, comment);
        out.write(jpeg, 2, jpeg.length - 2);
        out.writeBytes("APPENDED-PAYLOAD".getBytes(StandardCharsets.ISO_8859_1));
        return out.toByteArray();
    }

    private static void segment(ByteArrayOutputStream out, int marker, byte[] body) {
        int length = body.length + 2;
        out.write(0xFF);
        out.write(marker);
        out.write(length >> 8);
        out.write(length & 0xff);
        out.writeBytes(body);
    }
}
