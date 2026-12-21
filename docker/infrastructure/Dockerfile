ARG SOURCE_DATE_EPOCH=0

FROM golang:1.27.5-trixie@sha256:0927a69e8e51ee2a7c8a9eebd81faf0dc9b363f3192a7e84f8c9b41635565f3c AS go-build

# The official 3.8.2 binary still uses x/net v0.63.0 (CVE-2026-97044 and CVE-2026-97047).
# Use the release archive with its prebuilt dashboard until upstream ships a fixed binary.
FROM go-build AS traefik-build
WORKDIR /src
ADD --checksum=sha256:279b51c2a98afc5eb2abf25809e23b061d879ee93b74c606ea5f9bb262d9f4ad \
    https://github.com/traefik/traefik/releases/download/v3.8.2/traefik-v3.8.2.src.tar.gz /tmp/traefik.tar.gz
RUN tar -xzf /tmp/traefik.tar.gz && test -s webui/static/index.html
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go get golang.org/x/net@v0.65.0 \
    && go build -trimpath -ldflags "-s -w -X github.com/traefik/traefik/v3/pkg/version.Version=3.8.2 \
        -X github.com/traefik/traefik/v3/pkg/version.Codename=salers" -o /out/traefik ./cmd/traefik \
    && go version -m /out/traefik | grep -F 'golang.org/x/net' | grep -F 'v0.65.0'

FROM traefik:v3.8.3@sha256:06107e29a84b949f5c194b49407c5d09370ebc7e43d4fb1ae2b4652231cf7fb7 AS traefik
COPY --from=traefik-build /out/traefik /usr/local/bin/traefik
RUN traefik version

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
    && microdnf upgrade -y gnupg2 sqlite-libs libzstd zstd openssl openssl-libs glibc glibc-common glibc-minimal-langpack libxml2 \
    && microdnf clean all
COPY --from=gosu /out/gosu /usr/local/bin/gosu
RUN gosu mysql true

FROM redis:8.12.2-alpine@sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2 AS redis
ARG SYSTEM_PACKAGES_REFRESH=manual
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apk upgrade --no-cache
