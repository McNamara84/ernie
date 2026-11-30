FROM mysql:9.7.4@sha256:1f2ca53a9e94ff9f1f313099fa7dc7fb2f72e180ca5b2ef83574031e451bbbf1

# The server and its SQL clients are supplied by mysql-community-server-minimal.
# ERNIE does not run MySQL Shell or the Python and Node runtimes it embeds.
RUN rpm -e mysql-shell \
    && grep -Fq 'exec gosu mysql "$BASH_SOURCE" "$@"' /usr/local/bin/docker-entrypoint.sh \
    && sed -i 's|exec gosu mysql |exec chroot --skip-chdir --userspec=mysql:mysql / |' /usr/local/bin/docker-entrypoint.sh \
    && rm /usr/local/bin/gosu \
    && test "$(chroot --skip-chdir --userspec=mysql:mysql / id -un)" = mysql \
    && mysqld --version && mysql --version && mysqladmin --version && mysqldump --version
