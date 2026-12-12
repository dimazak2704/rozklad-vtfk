package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException.Reason;

/**
 * A Google service account key (the JSON file of the Cloud console: {@code client_email}, {@code private_key} as a
 * PKCS#8 PEM, {@code private_key_id}) and the signed JWT of the OAuth 2.0 JWT bearer grant with domain-wide
 * delegation (developers.google.com/identity/protocols/oauth2/service-account, «HTTP/REST»): header
 * {@code {"alg":"RS256","typ":"JWT","kid":…}}, claims {@code iss} = the service account, {@code sub} = the
 * impersonated user, {@code scope} space-delimited, {@code aud} = the token endpoint, {@code iat}, {@code exp} at
 * most one hour later. The private key never leaves this object and is never logged.
 */
final class ServiceAccountKey {

    /** The longest assertion Google accepts is one hour. */
    static final long ASSERTION_SECONDS = 3600;

    private final String clientEmail;
    private final String keyId;
    private final PrivateKey privateKey;

    private ServiceAccountKey(String clientEmail, String keyId, PrivateKey privateKey) {
        this.clientEmail = clientEmail;
        this.keyId = keyId;
        this.privateKey = privateKey;
    }

    /**
     * @throws ClassroomGatewayException {@code NOT_CONFIGURED} for a file that is not a service account key
     */
    static ServiceAccountKey parse(byte[] file, JsonMapper json) {
        try {
            JsonNode node = json.readTree(new String(file, StandardCharsets.UTF_8));
            String email = text(node, "client_email");
            String pem = text(node, "private_key");
            if (email == null || pem == null) {
                throw notConfigured("the key file has no client_email or private_key", null);
            }
            String base64 = pem.replace("-----BEGIN PRIVATE KEY-----", "")
                    .replace("-----END PRIVATE KEY-----", "")
                    .replaceAll("\\s", "");
            PrivateKey key = KeyFactory.getInstance("RSA")
                    .generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(base64)));
            return new ServiceAccountKey(email, text(node, "private_key_id"), key);
        } catch (JacksonException | IllegalArgumentException | GeneralSecurityException e) {
            throw notConfigured("the key file is not a Google service account key", e);
        }
    }

    String clientEmail() {
        return clientEmail;
    }

    /** The signed assertion for {@code subject}. */
    String assertion(String subject, List<String> scopes, String audience, Instant now, JsonMapper json) {
        Objects.requireNonNull(subject, "subject");
        ObjectNode header = json.createObjectNode();
        header.put("alg", "RS256");
        header.put("typ", "JWT");
        if (keyId != null) {
            header.put("kid", keyId);
        }
        long iat = now.getEpochSecond();
        ObjectNode claims = json.createObjectNode();
        claims.put("iss", clientEmail);
        claims.put("sub", subject);
        claims.put("scope", String.join(" ", scopes));
        claims.put("aud", audience);
        claims.put("iat", iat);
        claims.put("exp", iat + ASSERTION_SECONDS);
        String signingInput = base64(json.writeValueAsString(header).getBytes(StandardCharsets.UTF_8)) + "."
                + base64(json.writeValueAsString(claims).getBytes(StandardCharsets.UTF_8));
        try {
            Signature signature = Signature.getInstance("SHA256withRSA");
            signature.initSign(privateKey);
            signature.update(signingInput.getBytes(StandardCharsets.US_ASCII));
            return signingInput + "." + base64(signature.sign());
        } catch (GeneralSecurityException e) {
            throw notConfigured("cannot sign with the service account key", e);
        }
    }

    @Override
    public String toString() {
        return "ServiceAccountKey[" + clientEmail + "]";
    }

    private static String base64(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isString() && !value.asString().isBlank() ? value.asString() : null;
    }

    private static ClassroomGatewayException notConfigured(String message, Throwable cause) {
        return new ClassroomGatewayException(Reason.NOT_CONFIGURED, 0, message, cause);
    }
}
