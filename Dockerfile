FROM node:22-alpine AS frontend

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM php:8.3-apache

RUN apt-get update \
    && apt-get install -y --no-install-recommends libsqlite3-dev \
    && docker-php-ext-install pdo_sqlite \
    && for mpm in mpm_event mpm_worker; do \
        if [ -e "/etc/apache2/mods-enabled/${mpm}.load" ]; then a2dismod "$mpm"; fi; \
    done \
    && a2enmod mpm_prefork rewrite \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /var/www/html
COPY --from=frontend /app/dist/ ./
COPY api/ ./api/
COPY docker/entrypoint.sh /usr/local/bin/tajiri-entrypoint

RUN printf '%s\n' \
    '<Directory /var/www/html>' \
    '    AllowOverride All' \
    '    Require all granted' \
    '</Directory>' \
    > /etc/apache2/conf-available/tajiri.conf \
    && a2enconf tajiri \
    && mkdir -p /var/www/html/api/data \
    && chown -R www-data:www-data /var/www/html/api/data \
    && chmod +x /usr/local/bin/tajiri-entrypoint

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/tajiri-entrypoint"]
