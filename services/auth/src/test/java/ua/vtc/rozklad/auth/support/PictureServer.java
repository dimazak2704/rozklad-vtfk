package ua.vtc.rozklad.auth.support;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;

/**
 * A stand-in for Google's picture host in the test JVM (JDK {@link HttpServer} on the loopback address): each path
 * answers with a configured {@link Reply}, and every request is counted. Used with
 * {@code app.auth.avatars.allowed-hosts=127.0.0.1} and {@code require-https=false}; nothing leaves the machine.
 */
public final class PictureServer implements AutoCloseable {

    private final HttpServer server;
    private final Map<String, Reply> replies = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> hits = new ConcurrentHashMap<>();

    private PictureServer(HttpServer server) {
        this.server = server;
    }

    public static PictureServer start() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            PictureServer pictures = new PictureServer(server);
            server.createContext("/", pictures::handle);
            // кожен запит у власному потоці: повільна відповідь не затримує інших
            server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
            server.start();
            return pictures;
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }

    /** {@code http://127.0.0.1:<port><path>}. */
    public String url(String path) {
        return "http://127.0.0.1:" + server.getAddress().getPort() + path;
    }

    public void reply(String path, Reply reply) {
        replies.put(path, reply);
    }

    public int hits(String path) {
        AtomicInteger count = hits.get(path);
        return count == null ? 0 : count.get();
    }

    @Override
    public void close() {
        server.stop(0);
    }

    private void handle(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getRawPath();
        hits.computeIfAbsent(path, any -> new AtomicInteger()).incrementAndGet();
        Reply reply = replies.getOrDefault(path, new Reply(404, "text/plain", new byte[0], 0, null, false));
        try (exchange) {
            if (reply.delayMillis() > 0) {
                try {
                    Thread.sleep(reply.delayMillis());
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
            if (reply.location() != null) {
                exchange.getResponseHeaders().set("Location", reply.location());
            }
            exchange.getResponseHeaders().set("Content-Type", reply.contentType());
            // chunked (0) — без Content-Length, щоб перевірити ліміт на самих байтах
            exchange.sendResponseHeaders(reply.status(), reply.chunked() ? 0 : reply.body().length == 0 ? -1
                    : reply.body().length);
            if (reply.body().length > 0) {
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(reply.body());
                }
            }
        } catch (IOException clientGone) {
            // клієнт скасував завантаження (ліміт розміру чи часу): так і задумано
        }
    }

    /** One canned answer. */
    public record Reply(int status, String contentType, byte[] body, long delayMillis, String location,
                        boolean chunked) {

        public static Reply image(byte[] body) {
            return new Reply(200, "image/jpeg", body, 0, null, false);
        }
    }

    /** A JPEG of the given size: a red square on blue, so cropping and scaling are visible. */
    public static byte[] jpeg(int width, int height) {
        return encode(width, height, "jpeg");
    }

    public static byte[] png(int width, int height) {
        return encode(width, height, "png");
    }

    private static byte[] encode(int width, int height, String format) {
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(Color.BLUE);
        g.fillRect(0, 0, width, height);
        g.setColor(Color.RED);
        g.fillRect(width / 4, height / 4, width / 2, height / 2);
        g.dispose();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try {
            ImageIO.write(image, format, bytes);
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        return bytes.toByteArray();
    }
}
