FROM cgr.dev/chainguard/wolfi-base:latest@sha256:f451ed0bb366a673c00f8c785c525714aee443096c7e2376b7b98aa0b74c88d7

ARG SYSTEM_PACKAGES_REFRESH
RUN echo "System package refresh: ${SYSTEM_PACKAGES_REFRESH}" \
    && apk upgrade --no-cache \
    && apk add --no-cache \
        bash ca-certificates coreutils mariadb-12.3-client mariadb-12.3-dump mariadb-connector-c \
        netcat-openbsd openssl setpriv tzdata unzip zip \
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
COPY --from=app-input /usr/local/etc/php-fpm.d/*.conf /usr/local/etc/php-fpm.d/
RUN printf '%s\n' '[global]' 'include=/usr/local/etc/php-fpm.d/*.conf' > /etc/php/php-fpm.conf
COPY docker/php/local.ini docker/php/opcache-production.ini /etc/php/conf.d/
COPY --chmod=755 docker-entrypoint.sh docker/laravel-runtime.sh /usr/local/bin/
COPY docker/certs/sumariopmd-ca.crt /usr/local/share/ca-certificates/sumariopmd-ca.crt
RUN update-ca-certificates

# app-input already selects the Oracle 8.4 dump executable for the target architecture.
COPY --from=app-input /usr/local/bin/mysql-legacy-mysqldump /usr/local/bin/
COPY --from=app-input /usr/bin/composer /usr/bin/
WORKDIR /var/www/html
COPY --from=app-input /var/www/html ./
RUN composer check-platform-reqs && php --ri 'Zend OPcache' && php-fpm -t \
    && openssl list -providers -provider legacy && mysql --version && mysqldump --version && mysql-legacy-mysqldump --version

EXPOSE 9000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["php-fpm"]
