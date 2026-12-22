package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import jakarta.mail.Address;
import jakarta.mail.MessagingException;
import jakarta.mail.SendFailedException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.eclipse.angus.mail.smtp.SMTPAddressFailedException;
import org.eclipse.angus.mail.smtp.SMTPSendFailedException;
import org.eclipse.angus.mail.smtp.SMTPSenderFailedException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.config.MailConfig;
import ua.vtc.rozklad.notification.email.EmailRetryPolicy.Decision;
import ua.vtc.rozklad.notification.support.MailTestProperties;

/**
 * How an SMTP refusal is read, with the exceptions Angus Mail really throws (wrapped by Spring as it does): only a
 * refused recipient fails a letter at once; a refused sender is our own setup and every letter waits for the fix.
 */
class SmtpFailureClassificationTest {

    private static final String TO = "k.mykola@vtc.vn.ua";

    private final MailChannelProperties properties = MailTestProperties.of("host", "localhost", "starttls", "false",
            "from", "rozklad@vtc.vn.ua");
    private final EmailRetryPolicy retry = new EmailRetryPolicy(properties);

    @Test
    void aRefusedSenderIsAConfigurationProblemAndIsRetried() throws Exception {
        // Angus: MAIL FROM answered 553 → SMTPSendFailedException with an SMTPSenderFailedException next to it
        SMTPSendFailedException mailFrom = new SMTPSendFailedException("MAIL FROM:<rozklad@vtc.vn.ua>", 553,
                "553 5.7.1 Sender address rejected: not owned by user", null, new Address[0], new Address[0], null);
        mailFrom.setNextException(new SMTPSenderFailedException(new InternetAddress("rozklad@vtc.vn.ua"),
                "MAIL FROM:<rozklad@vtc.vn.ua>", 553, "553 5.7.1 Sender address rejected"));

        MailTransportException failure = sendFailingWith(mailFrom);

        assertThat(failure.configProblem()).isTrue();
        assertThat(failure.permanent()).isFalse();
        assertThat(failure.smtpCode()).isEqualTo(553);
        assertThat(failure.getMessage()).startsWith("SMTP-сервер не прийняв адресу відправника (MAIL_FROM)")
                .doesNotContain("rozklad@vtc.vn.ua");
        assertThat(retry.onSendFailure(failure, 1, 1, Instant.EPOCH)).isInstanceOf(Decision.Retry.class);
    }

    @Test
    void aRelayDeniedAtMailFromWithoutTheSenderDetailIsAConfigurationProblemToo() {
        SMTPSendFailedException relay = new SMTPSendFailedException("MAIL FROM:<rozklad@vtc.vn.ua>", 550,
                "550 5.7.1 Invalid credentials for relay", null, new Address[0], new Address[0], null);

        MailTransportException failure = sendFailingWith(relay);

        assertThat(failure.configProblem()).isTrue();
        assertThat(failure.permanent()).isFalse();
    }

    @Test
    void aRefusedRecipientFailsTheLetterAtOnce() throws Exception {
        InternetAddress to = new InternetAddress(TO);
        SendFailedException invalid = new SendFailedException("Invalid Addresses",
                new SMTPAddressFailedException(to, "RCPT TO:<" + TO + ">", 550, "550 5.1.1 User unknown"),
                new Address[0], new Address[0], new Address[]{to});

        MailTransportException failure = sendFailingWith(invalid);

        assertThat(failure.permanent()).isTrue();
        assertThat(failure.configProblem()).isFalse();
        assertThat(failure.smtpCode()).isEqualTo(550);
        assertThat(failure.getMessage()).startsWith("Сервер відхилив адресата").doesNotContain(TO);
        assertThat(retry.onSendFailure(failure, 1, 1, Instant.EPOCH)).isInstanceOf(Decision.Fail.class);
    }

    @Test
    void aRefusalAfterDataIsRetriedNotTakenForTheRecipient() throws Exception {
        // the recipient was accepted, the server refused the message itself
        SMTPSendFailedException data = new SMTPSendFailedException(".", 554, "554 5.7.0 Message rejected", null,
                new Address[]{new InternetAddress(TO)}, new Address[0], new Address[0]);

        MailTransportException failure = sendFailingWith(data);

        assertThat(failure.permanent()).isFalse();
        assertThat(failure.configProblem()).isFalse();
        assertThat(failure.getMessage()).startsWith("SMTP не прийняв лист");
    }

    /** A server that is down for hours: no attempt limit, only the age of the letter ends it. */
    @Test
    void aServerThatCannotBeReachedIsRetriedWithoutAnAttemptLimit() throws Exception {
        int closed;
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            closed = socket.getLocalPort();
        }
        MailTransportException failure = catchThrowableOfType(MailTransportException.class, () -> realTransport(closed)
                .send(letter()));

        assertThat(failure.permanent()).isFalse();
        assertThat(failure.configProblem()).isFalse();
        assertThat(retry.onSendFailure(failure, 6, 40, Instant.EPOCH))
                .isEqualTo(new Decision.Retry(Instant.EPOCH.plus(Duration.ofMinutes(30)), false));
    }

    /** 421 instead of the greeting: nobody gets in, so every letter waits for the server. */
    @Test
    void a421GreetingIsAServerOutOfReach() throws Exception {
        MailTransportException failure = sendToAServerThatSays421To("CONNECT");
        assertThat(failure.connectionProblem()).isTrue();
        assertThat(failure.permanent()).isFalse();
    }

    /** 421 to the recipient or to the letter itself (a rate limit, greylisting): the other letters need not wait. */
    @ParameterizedTest
    @ValueSource(strings = {"RCPT", "DATA", "."})
    void a421AboutOneLetterIsAnOrdinaryRetry(String command) throws Exception {
        MailTransportException failure = sendToAServerThatSays421To(command);
        assertThat(failure.connectionProblem()).isFalse();
        assertThat(failure.configProblem()).isFalse();
        assertThat(failure.permanent()).isFalse();
        assertThat(failure.smtpCode()).isEqualTo(421);
        assertThat(retry.onSendFailure(failure, 6, 0, Instant.EPOCH)).isInstanceOf(Decision.Fail.class);
    }

    private static MailTransportException sendToAServerThatSays421To(String command) throws IOException {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Thread.ofVirtual().start(() -> say421To(command, socket));
            return catchThrowableOfType(MailTransportException.class, () -> realTransport(socket.getLocalPort())
                    .send(letter()));
        }
    }

    /**
     * Answers {@code command} (CONNECT, a verb or the final «.») with 421. The session stays open for the client's RSET:
     * closing it at once would race with that command, and Angus then sometimes loses the reply code.
     */
    private static void say421To(String command, ServerSocket socket) {
        try (Socket client = socket.accept();
             BufferedReader in = new BufferedReader(new InputStreamReader(client.getInputStream(),
                     StandardCharsets.US_ASCII));
             OutputStream out = client.getOutputStream()) {
            if ("CONNECT".equals(command)) {
                reply(out, "421 4.3.2 Service not available");
                return;
            }
            reply(out, "220 stub");
            boolean data = false;
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                if (data && !".".equals(line)) {
                    continue;
                }
                data = false;
                boolean refused = line.startsWith(command);
                data = !refused && line.startsWith("DATA");
                reply(out, refused ? "421 4.7.0 Try again later" : data ? "354 go on" : "250 ok");
            }
        } catch (IOException ignored) {
            // the client went away: the assertion on the failure tells
        }
    }

    /** The server took the letter (250 after DATA) and the connection broke at QUIT: a retry would send it twice. */
    @Test
    void aLetterAcceptedBeforeAFailedQuitIsSent() throws Exception {
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Thread server = Thread.ofVirtual().start(() -> acceptOneLetterAndBreakAtQuit(socket));
            assertThat(realTransport(socket.getLocalPort()).send(letter())).isEqualTo("letter-1@rozklad.local");
            server.join(Duration.ofSeconds(5));
        }
    }

    private static void acceptOneLetterAndBreakAtQuit(ServerSocket socket) {
        try (Socket client = socket.accept();
             BufferedReader in = new BufferedReader(new InputStreamReader(client.getInputStream(),
                     StandardCharsets.US_ASCII));
             OutputStream out = client.getOutputStream()) {
            reply(out, "220 stub");
            boolean data = false;
            for (String line = in.readLine(); line != null; line = in.readLine()) {
                if (data) {
                    if (".".equals(line)) {
                        data = false;
                        reply(out, "250 accepted");
                    }
                } else if (line.startsWith("DATA")) {
                    data = true;
                    reply(out, "354 go on");
                } else if (line.startsWith("QUIT")) {
                    client.setSoLinger(true, 0); // a reset instead of «221 bye»
                    return;
                } else {
                    reply(out, "250 ok");
                }
            }
        } catch (IOException ignored) {
            // the client went away: the assertion on the letter tells
        }
    }

    private static void reply(OutputStream out, String line) throws IOException {
        out.write((line + "\r\n").getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static OutgoingMail letter() {
        return new OutgoingMail(TO, null, "Тема", "<p>x</p>", "x\n", "letter-1@rozklad.local", null, null);
    }

    private static SmtpMailTransport realTransport(int port) {
        MailChannelProperties local = MailTestProperties.of("host", "127.0.0.1", "port", Integer.toString(port),
                "starttls", "false", "from", "rozklad@rozklad.local", "connect-timeout", "2s", "read-timeout", "2s");
        return new SmtpMailTransport(MailConfig.javaMailSender(local),
                MailTestProperties.channel(local, "http://localhost:8088"), Clock.systemUTC());
    }

    private MailTransportException sendFailingWith(MessagingException cause) {
        JavaMailSenderImpl sender = new JavaMailSenderImpl() {
            @Override
            public void send(MimeMessage message) {
                Map<Object, Exception> failed = new LinkedHashMap<>();
                failed.put(message, cause);
                throw new MailSendException(failed);
            }
        };
        SmtpMailTransport transport = new SmtpMailTransport(sender,
                MailTestProperties.channel(properties, "http://localhost:8088"), Clock.systemUTC());
        Throwable thrown = catchThrowable(() -> transport.send(new OutgoingMail(TO,
                null, "Тема", "<p>x</p>", "x\n", "letter-1@rozklad.local", null, null)));
        assertThat(thrown).isInstanceOf(MailTransportException.class);
        return (MailTransportException) thrown;
    }

    @Test
    void aFailureWithoutAnSmtpReplyIsRetried() {
        MailTransportException failure = sendFailingWith(new MessagingException("Could not connect to SMTP host"));

        assertThat(failure.permanent()).isFalse();
        assertThat(failure.configProblem()).isFalse();
    }
}
