package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.mail.BodyPart;
import jakarta.mail.Multipart;
import jakarta.mail.Part;
import jakarta.mail.internet.MimeBodyPart;
import jakarta.mail.internet.MimeMessage;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.time.Clock;
import org.junit.jupiter.api.Test;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import ua.vtc.rozklad.notification.config.MailChannelProperties;
import ua.vtc.rozklad.notification.support.MailTestProperties;

/**
 * The MIME tree of a letter, without an SMTP server: the HTML that shows the logo travels with it as an inline
 * part ({@code alternative → [plain, related → [html, png]]}), so a plain-text reader sees no attachment.
 */
class SmtpMailStructureTest {

    private final MailChannelProperties properties = MailTestProperties.of("host", "localhost", "starttls", "false",
            "from", "rozklad@vtc.vn.ua");
    private final SmtpMailTransport transport = new SmtpMailTransport(new JavaMailSenderImpl(),
            MailTestProperties.channel(properties, "http://localhost:8088"), Clock.systemUTC());

    @Test
    void theLogoIsAnInlinePartWithTheContentIdTheHtmlNames() throws Exception {
        String html = "<p><img src=\"cid:" + MailTemplates.LOGO_CID + "\" alt=\"ВТФК\"> Аудиторія 214</p>";
        MimeMessage message = roundTrip(transport.build(new OutgoingMail("k.mykola@vtc.vn.ua", null, "Тема", html,
                "Аудиторія: 214\n", "letter-1@rozklad.local", "change-1@rozklad.local", "http://localhost/me")));

        assertThat(message.getContentType()).startsWith("multipart/alternative");
        Multipart alternative = (Multipart) message.getContent();
        assertThat(alternative.getCount()).isEqualTo(2);
        assertThat(alternative.getBodyPart(0).getContentType()).startsWith("text/plain");
        assertThat(alternative.getBodyPart(0).getContent()).asString().isEqualTo("Аудиторія: 214\n");

        BodyPart relatedPart = alternative.getBodyPart(1);
        assertThat(relatedPart.getContentType()).startsWith("multipart/related");
        Multipart related = (Multipart) relatedPart.getContent();
        assertThat(related.getCount()).isEqualTo(2);
        assertThat(related.getBodyPart(0).getContentType()).startsWith("text/html").containsIgnoringCase("utf-8");
        assertThat(related.getBodyPart(0).getContent()).asString().isEqualTo(html);

        MimeBodyPart logo = (MimeBodyPart) related.getBodyPart(1);
        assertThat(logo.getContentType()).startsWith("image/png");
        assertThat(logo.getContentID()).isEqualTo("<" + MailTemplates.LOGO_CID + ">");
        assertThat(logo.getDisposition()).isEqualTo(Part.INLINE);
        assertThat(logo.getFileName()).isEqualTo("logo.png");
        try (InputStream in = logo.getInputStream()) {
            byte[] png = in.readAllBytes();
            assertThat(png).isEqualTo(SmtpMailTransport.logo());
            // a PNG signature, not a broken resource
            assertThat(png).startsWith((byte) 0x89, (byte) 'P', (byte) 'N', (byte) 'G');
        }

        // the headers stay as they were
        assertThat(message.getHeader("Message-ID")).containsExactly("<letter-1@rozklad.local>");
        assertThat(message.getHeader("In-Reply-To")).containsExactly("<change-1@rozklad.local>");
        assertThat(message.getHeader("Auto-Submitted")).containsExactly("auto-generated");
        assertThat(message.getHeader("List-Unsubscribe")).containsExactly("<http://localhost/me>");
    }

    @Test
    void anHtmlWithoutTheLogoStaysAPlainAlternative() throws Exception {
        // a letter queued before the logo existed (its HTML is stored) goes out as it was rendered
        MimeMessage message = roundTrip(transport.build(new OutgoingMail("k.mykola@vtc.vn.ua", null, "Тема",
                "<p>x</p>", "x\n", "letter-2@rozklad.local", null, null)));
        Multipart alternative = (Multipart) message.getContent();
        assertThat(alternative.getBodyPart(1).getContentType()).startsWith("text/html");
    }

    @Test
    void theLogoIsOnTheClasspathAndSmall() {
        byte[] logo = SmtpMailTransport.logo();
        assertThat(logo.length).isBetween(1_000, 40_000);
    }

    private static MimeMessage roundTrip(MimeMessage message) throws Exception {
        // as JavaMailSenderImpl does: saving the changes would replace our Message-ID, so it is set back
        String id = message.getMessageID();
        message.saveChanges();
        message.setHeader("Message-ID", id);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        message.writeTo(out);
        return new MimeMessage(null, new java.io.ByteArrayInputStream(out.toByteArray()));
    }
}
