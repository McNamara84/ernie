ARG SOURCE_DATE_EPOCH=0

FROM golang:1.27.5-trixie@sha256:9e90ede802d84ae4c908cea5ebd9751386bd5c925d94e51c45b38844341e4e50 AS go-build

FROM traefik:v3.8.3@sha256:1b619d8d1a5b81c0669c88bb131d09e8fbf578f5105e6d4bc516121ef7db0a09 AS traefik

# Build gosu 1.20 with the patched Go standard library and x/sys.
FROM go-build AS gosu
WORKDIR /src
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
RUN go mod init ernie/gosu-build \
    && go get github.com/tianon/gosu@29b939aa5bd4dc588af765b8248f6e39150d2565 \
        github.com/moby/sys/user@v0.5.1 golang.org/x/sys@v0.51.0 \
    && go build -trimpath -o /out/gosu github.com/tianon/gosu

# Keep the server package, entrypoint and data directory of the pinned 9.7.4 image.
FROM mysql:9.7.4@sha256:2649e23cc0ddb47550b1d4159662390e43a2326a190ae40365479ef94bded9c0 AS db
ARG SYSTEM_PACKAGES_REFRESH=manual
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && microdnf remove -y mysql-shell \
    && microdnf upgrade -y gnupg2 sqlite-libs libzstd zstd openssl openssl-libs glibc glibc-common glibc-minimal-langpack libxml2 shadow-utils \
    && microdnf clean all
COPY --from=gosu /out/gosu /usr/local/bin/gosu
RUN gosu mysql true

FROM redis:8.12.2-alpine@sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2 AS redis
ARG SYSTEM_PACKAGES_REFRESH=manual
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apk upgrade --no-cache
