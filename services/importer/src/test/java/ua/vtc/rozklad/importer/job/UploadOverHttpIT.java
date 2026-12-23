package ua.vtc.rozklad.importer.job;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.convention.TestBean;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.support.TestcontainersConfiguration;

/** An upload as a browser sends it: MockMvc does not know the limits of the servlet container. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = "app.ai.provider=fake")
@Import(TestcontainersConfiguration.class)
class UploadOverHttpIT {

    private static final String BOUNDARY = "rozklad-upload-it";
    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    @TestBean
    JwtDecoder jwtDecoder;

    static JwtDecoder jwtDecoder() {
        return token -> Jwt.withTokenValue(token).header("alg", "none").subject("admin")
                .claim("preferred_username", "admin").claim("roles", List.of("ADMIN")).build();
    }

    @LocalServerPort
    int port;

    @Autowired
    JsonMapper jsonMapper;

    /** 255 characters, the longest name a disk keeps, are 505 bytes here; Tomcat takes 512 for all part headers. */
    @Test
    void aFileWithTheLongestUkrainianNameIsAccepted() throws Exception {
        String name = "ж".repeat(250) + ".xlsx";

        HttpResponse<String> response = upload(name);

        assertThat(response.statusCode()).as(response.body()).isEqualTo(202);
        assertThat(jsonMapper.readTree(response.body()).get("fileName").asString()).isEqualTo(name);
    }

    private HttpResponse<String> upload(String fileName) throws IOException, InterruptedException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        body.write(("--" + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"kind\"\r\n\r\nTIMETABLE_XLSX\r\n--"
                + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + fileName
                + "\"\r\nContent-Type: " + XLSX + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        body.write(workbook());
        body.write(("\r\n--" + BOUNDARY + "--\r\n").getBytes(StandardCharsets.UTF_8));
        try (HttpClient client = HttpClient.newHttpClient()) {
            return client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/import/jobs"))
                    .header("Authorization", "Bearer it")
                    .header("Content-Type", "multipart/form-data; boundary=" + BOUNDARY)
                    .POST(BodyPublishers.ofByteArray(body.toByteArray())).build(), BodyHandlers.ofString());
        }
    }

    private static byte[] workbook() throws IOException {
        try (XSSFWorkbook book = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            book.createSheet("Аркуш").createRow(0).createCell(0).setCellValue("Немає розкладу");
            book.write(out);
            return out.toByteArray();
        }
    }
}
