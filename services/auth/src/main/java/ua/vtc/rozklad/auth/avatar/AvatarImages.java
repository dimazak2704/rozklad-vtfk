package ua.vtc.rozklad.auth.avatar;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Iterator;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.ImageOutputStream;

/**
 * Turns a downloaded picture into the stored avatar: a centred square JPEG of at most {@code size} pixels, drawn
 * anew from the pixels only, so nothing of the source file survives (EXIF with GPS, ICC profiles, comments, a
 * payload appended after the image). The dimensions are read from the header first: a larger source is refused
 * before any pixel is decoded. Anything that is not a readable JPEG, PNG or GIF gives {@link Optional#empty()}.
 */
public final class AvatarImages {

    static final Set<String> FORMATS = Set.of("jpeg", "png", "gif");
    private static final float QUALITY = 0.86f;

    private AvatarImages() {
    }

    public static Optional<byte[]> reencode(byte[] source, int size, int maxSourceDimension) {
        if (source == null || source.length == 0) {
            return Optional.empty();
        }
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(source))) {
            if (in == null) {
                return Optional.empty();
            }
            Iterator<ImageReader> readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) {
                return Optional.empty();
            }
            ImageReader reader = readers.next();
            try {
                if (!FORMATS.contains(reader.getFormatName().toLowerCase(Locale.ROOT))) {
                    return Optional.empty();
                }
                // метадані не читаємо взагалі: ні EXIF, ні ICC до нового файла не потраплять
                reader.setInput(in, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width <= 0 || height <= 0 || width > maxSourceDimension || height > maxSourceDimension) {
                    return Optional.empty();
                }
                BufferedImage image = reader.read(0);
                return Optional.of(jpeg(square(image, size)));
            } finally {
                reader.dispose();
            }
        } catch (IOException | RuntimeException unreadable) {
            return Optional.empty();
        }
    }

    /** The centred square of the image, scaled down (never up) to {@code size}, on white (no alpha in JPEG). */
    static BufferedImage square(BufferedImage image, int size) {
        int side = Math.min(image.getWidth(), image.getHeight());
        int x = (image.getWidth() - side) / 2;
        int y = (image.getHeight() - side) / 2;
        BufferedImage current = image.getSubimage(x, y, side, side);
        int target = Math.min(size, side);
        // зменшення кроками навпіл: один крок з 2048 до 256 дає «зубці»
        int step = side;
        while (step / 2 >= target * 2) {
            step /= 2;
            current = draw(current, step);
        }
        return draw(current, target);
    }

    private static BufferedImage draw(BufferedImage source, int side) {
        BufferedImage target = new BufferedImage(side, side, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = target.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, side, side);
            g.drawImage(source, 0, 0, side, side, null);
        } finally {
            g.dispose();
        }
        return target;
    }

    private static byte[] jpeg(BufferedImage image) throws IOException {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ImageOutputStream out = ImageIO.createImageOutputStream(bytes)) {
            writer.setOutput(out);
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(QUALITY);
            // без метаданих: лише JFIF-заголовок, який записувач додає сам
            writer.write(null, new IIOImage(image, null, null), param);
        } finally {
            writer.dispose();
        }
        return bytes.toByteArray();
    }
}
