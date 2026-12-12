package ua.vtc.rozklad.auth.avatar;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.Ellipse2D;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.util.Set;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.Ordered;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.auth.account.AccountRepository;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * Synthetic photos for some demo accounts of the local stand, so the avatar path (signed URL, hide switch, initials
 * fallback) can be walked without a real Google account: {@link #WITH_PHOTO} get a generated picture (a plain figure
 * on a colour taken from the account id, no real person), {@code admin} and {@code student3} stay without one.
 * Runs after {@code DemoSeed}, under the same rule (demo seed on, http issuer), and only for an account that has
 * never had an avatar row, so a photo the stand already shows, hid or removed stays as it is.
 */
@Component
class DemoAvatars implements ApplicationRunner, Ordered {

    static final Set<String> WITH_PHOTO = Set.of("krentsin", "nepyivoda", "student1", "student2");
    private static final Logger log = LoggerFactory.getLogger(DemoAvatars.class);

    private final AuthServerProperties properties;
    private final AccountRepository accounts;
    private final AvatarStore store;
    private final AvatarProperties avatars;
    private final Clock clock;

    DemoAvatars(AuthServerProperties properties, AccountRepository accounts, AvatarStore store,
            AvatarProperties avatars, Clock clock) {
        this.properties = properties;
        this.accounts = accounts;
        this.store = store;
        this.avatars = avatars;
        this.clock = clock;
    }

    @Override
    public int getOrder() {
        return 20;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (!properties.demoSeed().enabled() || properties.secure()) {
            return;
        }
        for (AuthServerProperties.DemoAccount demo : properties.demoSeed().accounts()) {
            if (!WITH_PHOTO.contains(demo.username()) || accounts.findById(demo.id()).isEmpty()
                    || store.state(demo.id()).isPresent()) {
                continue;
            }
            byte[] jpeg = AvatarImages.reencode(picture(demo.id()), avatars.size(), avatars.maxSourceDimension())
                    .orElseThrow();
            store.storeImage(demo.id(), jpeg, AvatarService.sha256("demo:" + demo.id()), clock.instant());
            log.info("demo account {} got a synthetic photo", demo.username());
        }
    }

    /** A generated head-and-shoulders figure on a background whose hue comes from the id (PNG). */
    static byte[] picture(UUID id) {
        int size = 256;
        float hue = (Math.floorMod(id.hashCode(), 360)) / 360f;
        BufferedImage image = new BufferedImage(size, size, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(Color.getHSBColor(hue, 0.35f, 0.85f));
            g.fillRect(0, 0, size, size);
            g.setColor(Color.getHSBColor(hue, 0.45f, 0.45f));
            g.fill(new Ellipse2D.Double(78, 44, 100, 100));
            g.fill(new RoundRectangle2D.Double(38, 160, 180, 140, 90, 90));
        } finally {
            g.dispose();
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try {
            ImageIO.write(image, "png", bytes);
        } catch (IOException impossible) {
            throw new UncheckedIOException(impossible);
        }
        return bytes.toByteArray();
    }
}
