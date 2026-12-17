FROM mysql:8.4.13@sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac AS legacy-mysql-dump-client

FROM php:8.5.13-fpm-trixie@sha256:d553ecd923f2c205b416b0823015d9dc1553ac6f45cc9eda534eccb5fa7fd1d9 AS app-base

WORKDIR /var/www/html

ARG PHP_REDIS_VERSION=6.3.0
ARG PHP_REDIS_SHA256=cb8f81df1a275599e4f8ddcfec7e1f65ed1953e6f5673649149fd680ebff4cad
ARG SYSTEM_PACKAGES_REFRESH=manual

# Install system dependencies needed for the PHP runtime and extension builds.
# LEGACY_DATABASE_DUMP_SUPPORT:
# Required for the admin-only /database dump page while legacy MySQL 5.6/5.7 exports exist.
# Remove this package when legacy database exports are retired.
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y \
    libnghttp2-14 \
    git \
    curl \
    libpng-dev \
    libonig-dev \
    libxml2-dev \
    zip \
    unzip \
    libzip-dev \
    libsodium-dev \
    libxslt1-dev \
    libicu-dev \
    g++ \
    netcat-traditional \
    default-mysql-client \
    ca-certificates \
    libssl3t64 \
    openssl \
    openssl-provider-legacy \
    gnupg \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# MariaDB 11.x's dump client is incompatible with the legacy MySQL 5.6 IGSN
# server. Keep this separate Oracle client only while that export is required.
COPY --from=legacy-mysql-dump-client /usr/bin/mysqldump /usr/local/bin/mysql-legacy-mysqldump
RUN /usr/local/bin/mysql-legacy-mysqldump --version

RUN docker-php-ext-install pdo_mysql mbstring exif pcntl bcmath gd zip sodium xsl intl sockets

# Install Redis extension from the official phpredis source tag.
RUN set -eux; \
    curl -fsSL "https://github.com/phpredis/phpredis/archive/refs/tags/${PHP_REDIS_VERSION}.tar.gz" -o /tmp/phpredis.tar.gz; \
    echo "${PHP_REDIS_SHA256}  /tmp/phpredis.tar.gz" | sha256sum -c -; \
    mkdir -p /usr/src/php/ext/redis; \
    tar -xzf /tmp/phpredis.tar.gz -C /usr/src/php/ext/redis --strip-components=1; \
    docker-php-ext-install redis; \
    rm -rf /tmp/phpredis.tar.gz /usr/src/php/ext/redis

COPY --from=composer:2.11.4@sha256:872f2298b722b665f5f3e6d8589d77fdc37f509da946e6835e59d08b86d0f9d6 /usr/bin/composer /usr/bin/composer

COPY docker-entrypoint.sh docker/laravel-runtime.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && command -v setpriv

COPY docker/php/local.ini /usr/local/etc/php/conf.d/local.ini
COPY docker/php/opcache-production.ini /usr/local/etc/php/conf.d/opcache-production.ini
RUN php --ri "Zend OPcache"

# PHP-FPM pool configuration for optimized worker management
# This prevents 502 errors on pages with large Inertia payloads
COPY docker/php/www.conf /usr/local/etc/php-fpm.d/www.conf

COPY docker/certs/sumariopmd-ca.crt /usr/local/share/ca-certificates/sumariopmd-ca.crt
RUN update-ca-certificates

FROM app-base AS app-build

ARG NPM_VERSION=12.2.3
ARG NODE_CHECKSUM_ARM64=9e5b85bcf94d014fa1790a3215f9d72974ad5832fa9f9b9459fa01d415fd30af
ARG NODE_CHECKSUM_X64=8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6

# Install Node.js only in the build stage so the runtime image contains no Node package manifests.
# Download the exact stable release from nodejs.org and verify it for supported architectures.
COPY .node-version /tmp/.node-version
RUN set -eux; \
    NODE_VERSION="$(tr -d '\r\n' < /tmp/.node-version)"; \
    NODE_VERSION="${NODE_VERSION#v}"; \
    case "$(dpkg --print-architecture)" in \
        amd64) NODE_ARCH='x64'; NODE_CHECKSUM="${NODE_CHECKSUM_X64}" ;; \
        arm64) NODE_ARCH='arm64'; NODE_CHECKSUM="${NODE_CHECKSUM_ARM64}" ;; \
        *) echo "Unsupported Node.js build architecture: $(dpkg --print-architecture)" >&2; exit 1 ;; \
    esac; \
    NODE_ARCHIVE="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"; \
    apt-get update; \
    apt-get install -y --no-install-recommends xz-utils; \
    curl -fsSL \
        --retry 5 \
        --retry-all-errors \
        --retry-delay 2 \
        --retry-max-time 120 \
        --connect-timeout 20 \
        "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ARCHIVE}" \
        -o "/tmp/${NODE_ARCHIVE}"; \
    echo "${NODE_CHECKSUM}  /tmp/${NODE_ARCHIVE}" | sha256sum -c -; \
    tar -xJf "/tmp/${NODE_ARCHIVE}" -C /usr/local --strip-components=1 --no-same-owner; \
    rm -f "/tmp/${NODE_ARCHIVE}"; \
    npm install --global "npm@${NPM_VERSION}"; \
    node --version; \
    npm --version; \
    apt-get clean; \
    rm -rf /var/lib/apt/lists/*

# Copy dependency files FIRST (this layer is cached unless dependencies change)
COPY composer.json composer.lock ./
RUN composer install --no-interaction --no-plugins --no-scripts \
    && composer dump-autoload --optimize --no-scripts

RUN --mount=type=bind,source=docker/patch-npm-tar.sh,target=/tmp/patch-npm-tar.sh sh /tmp/patch-npm-tar.sh

# Copy package files and install node dependencies (cached unless package.json changes)
COPY package.json package-lock.json .npmrc ./
COPY packages/deepmerge ./packages/deepmerge
COPY packages/native-abort-controller ./packages/native-abort-controller
RUN npm ci

# NOW copy the rest of the application (this changes frequently)
COPY . /var/www/html

# Copy environment file for build
COPY .env.production /var/www/html/.env

# Clear any cached config files that might reference old packages
RUN rm -rf bootstrap/cache/*.php bootstrap/cache/packages.php bootstrap/cache/services.php \
    && mkdir -p bootstrap/cache \
    && chmod -R 775 bootstrap/cache

# Wayfinder boots Laravel while Vite builds the frontend. Keep that build step
# independent of runtime services; the copied production environment remains
# unchanged for the resulting application image.
RUN APP_ENV=production \
    DB_CONNECTION=sqlite \
    DB_DATABASE=:memory: \
    CACHE_STORE=array \
    SESSION_DRIVER=array \
    QUEUE_CONNECTION=sync \
    QUEUE_FAILED_DRIVER=null \
    BROADCAST_CONNECTION=log \
    BROADCAST_DRIVER=log \
    NODE_ENV=production \
    npm run build \
    && rm -f public/hot \
    && rm -rf node_modules packages/deepmerge packages/native-abort-controller /root/.npm /root/.cache \
    && rm -f package.json package-lock.json .npmrc

FROM cgr.dev/chainguard/wolfi-base:latest@sha256:349d1adbd25aa286f696c7b98fecf82e61949dffb6bc10f408958125ef678464 AS app

ARG SYSTEM_PACKAGES_REFRESH=manual
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apk upgrade --no-cache \
    && apk add --no-cache \
        bash ca-certificates coreutils mariadb-12.3-client mariadb-12.3-dump mariadb-connector-c \
        netcat-openbsd openssl setpriv tzdata unzip zip \
        'openssl-4.0-libcrypto>=4.0.4-r0' 'openssl-4.0-libssl>=4.0.4-r0' \
        php-8.5-fpm php-8.5-bcmath php-8.5-ctype php-8.5-curl php-8.5-dom php-8.5-exif php-8.5-fileinfo \
        php-8.5-gd php-8.5-iconv php-8.5-intl php-8.5-mbstring php-8.5-mysqlnd php-8.5-openssl \
        php-8.5-pcntl php-8.5-pdo php-8.5-pdo_mysql php-8.5-pdo_sqlite php-8.5-phar php-8.5-posix \
        php-8.5-redis php-8.5-simplexml php-8.5-sockets php-8.5-sodium php-8.5-xml php-8.5-xmlreader \
        php-8.5-xmlwriter php-8.5-xsl php-8.5-zip
RUN addgroup -S -g 33 www-data && adduser -S -D -H -u 33 -G www-data www-data \
    && mkdir -p /usr/local/bin \
    && if ! command -v mysql >/dev/null; then ln -s /usr/bin/mariadb /usr/local/bin/mysql; fi \
    && if ! command -v mysqldump >/dev/null; then ln -s /usr/bin/mariadb-dump /usr/local/bin/mysqldump; fi

# Wolfi's versioned client looks here for Connector/C's MySQL 9.7 authentication plugin.
RUN mkdir -p /usr/lib/mariadb-12.3 \
    && ln -s /usr/lib/mariadb/plugin /usr/lib/mariadb-12.3/plugin \
    && test -r /usr/lib/mariadb-12.3/plugin/caching_sha2_password.so

# Reuse the deployment pool, including its log redaction and environment tuning.
COPY --from=app-base /usr/local/etc/php-fpm.d/*.conf /usr/local/etc/php-fpm.d/
RUN printf '%s\n' '[global]' 'include=/usr/local/etc/php-fpm.d/*.conf' > /etc/php/php-fpm.conf
COPY docker/php/local.ini docker/php/opcache-production.ini /etc/php/conf.d/
COPY --chmod=755 docker-entrypoint.sh docker/laravel-runtime.sh /usr/local/bin/
COPY docker/certs/sumariopmd-ca.crt /usr/local/share/ca-certificates/sumariopmd-ca.crt
RUN update-ca-certificates

# The legacy MySQL 5.6 IGSN export uses the target architecture's Oracle 8.4 client.
COPY --from=legacy-mysql-dump-client /usr/bin/mysqldump /usr/local/bin/mysql-legacy-mysqldump
COPY --from=app-base /usr/bin/composer /usr/bin/
WORKDIR /var/www/html
COPY --from=app-build /var/www/html ./
RUN composer check-platform-reqs && php --ri 'Zend OPcache' && php-fpm -t \
    && php -d memory_limit=2G -r 'foreach (["curl","dom","fileinfo","xsl","xml","intl","gd","zip","sodium","pdo_mysql","pdo_sqlite","redis"] as $ext) { if (!extension_loaded($ext)) throw new RuntimeException("Missing PHP extension: ".$ext); }' \
    && openssl list -providers -provider legacy && mysql --version && mysqldump --version && mysql-legacy-mysqldump --version

EXPOSE 9000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["php-fpm"]

FROM nginx:1.31.11-alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8 AS nginx

ARG SYSTEM_PACKAGES_REFRESH=manual

RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apk upgrade --no-cache

WORKDIR /var/www/html

COPY --chmod=755 docker/nginx/18-ernie-error-log.sh /docker-entrypoint.d/18-ernie-error-log.sh
COPY --chmod=755 docker/nginx/19-ernie-edge.sh /docker-entrypoint.d/19-ernie-edge.sh
COPY docker/nginx/conf.d/default.conf /etc/nginx/conf.d/default.conf
COPY --from=app /var/www/html/public /var/www/html/public
COPY --from=app /var/www/html/storage /var/www/html/storage
RUN mkdir -p /var/www/html/public \
    && rm -rf /var/www/html/public/storage \
    && ln -s ../storage/app/public /var/www/html/public/storage
