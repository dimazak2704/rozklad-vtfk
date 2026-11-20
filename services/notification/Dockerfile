# syntax=docker/dockerfile:1
# Образ збирається з готового jar (контекст = каталог сервісу):
#   mvn -q -pl services/notification -am package -DskipTests
FROM eclipse-temurin:25-jre-noble AS extractor
WORKDIR /builder
COPY target/app.jar application.jar
# шари Spring Boot: залежності окремо від коду → швидкі повторні збірки образу
RUN java -Djarmode=tools -jar application.jar extract --layers --destination extracted

FROM eclipse-temurin:25-jre-noble
# LibreOffice without a GUI: Writer for DOCX -> PDF, Calc for XLSX -> PDF (POST /api/internal/documents/convert).
# Fonts with Cyrillic: Liberation (metric twins of Times New Roman, Arial, Courier New), Carlito and Caladea (of
# Calibri and Cambria, the POI defaults), DejaVu as the last fallback.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libreoffice-writer-nogui libreoffice-calc-nogui fontconfig \
       fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu \
    && rm -rf /var/lib/apt/lists/*
# Documents are typeset in Times New Roman (DEC-12): pin it to Liberation Serif (same metrics, so line and page
# breaks match Word) instead of leaving the choice to the fontconfig defaults; the build fails if it does not hold
COPY <<'EOF' /etc/fonts/conf.d/99-rozklad-metric-aliases.conf
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <alias binding="same">
    <family>Times New Roman</family>
    <accept><family>Liberation Serif</family></accept>
  </alias>
  <alias binding="same">
    <family>Arial</family>
    <accept><family>Liberation Sans</family></accept>
  </alias>
  <alias binding="same">
    <family>Calibri</family>
    <accept><family>Carlito</family></accept>
  </alias>
</fontconfig>
EOF
RUN fc-cache -f \
    && fc-match "Times New Roman" | grep -q "Liberation Serif" \
    && fc-match "Calibri" | grep -q "Carlito"
RUN useradd --system --uid 10001 --user-group --create-home --home-dir /home/app app
ENV SOFFICE_PATH=/usr/bin/soffice \
    HOME=/home/app
WORKDIR /application
COPY --from=extractor /builder/extracted/dependencies/ ./
COPY --from=extractor /builder/extracted/spring-boot-loader/ ./
COPY --from=extractor /builder/extracted/snapshot-dependencies/ ./
COPY --from=extractor /builder/extracted/application/ ./
USER app
EXPOSE 8084
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-XX:+ExitOnOutOfMemoryError", "-jar", "application.jar"]
