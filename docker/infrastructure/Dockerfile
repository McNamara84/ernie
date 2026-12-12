ARG SOURCE_DATE_EPOCH=0

FROM golang:1.27.4-trixie@sha256:0265811751813d84b20ece57dc7af6c2f9832595c5e8dc3d138f05aca9f9bf28 AS gosu

# Build gosu 1.20 with the patched Go standard library.
RUN CGO_ENABLED=0 GOTOOLCHAIN=local GOBIN=/out \
    go install -trimpath github.com/tianon/gosu@29b939aa5bd4dc588af765b8248f6e39150d2565

# Keep the server package, entrypoint and data directory of the pinned 9.7.4 image.
FROM mysql:9.7.4@sha256:1f2ca53a9e94ff9f1f313099fa7dc7fb2f72e180ca5b2ef83574031e451bbbf1 AS db
ARG SYSTEM_PACKAGES_REFRESH=manual
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && microdnf remove -y mysql-shell \
    && microdnf upgrade -y sqlite-libs libzstd zstd openssl openssl-libs \
    && microdnf clean all
COPY --from=gosu /out/gosu /usr/local/bin/gosu
RUN gosu mysql true

FROM redis:8.12.0-alpine@sha256:5af80107c1eeecb484a2269b80a26d12bfa6521787da4663bd9f19f60a163483 AS redis
ARG SYSTEM_PACKAGES_REFRESH=manual
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apk upgrade --no-cache
