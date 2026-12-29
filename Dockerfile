FROM node:22-alpine AS frontend

WORKDIR /app
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM php:8.3-apache

RUN apt-get update \
    && apt-get install -y --no-install-recommends libsqlite3-dev \
    && docker-php-ext-install pdo_sqlite \
    && for module in /etc/apache2/mods-enabled/mpm_*.load; do \
        [ -e "$module" ] || continue; \
        case "$module" in \
            */mpm_prefork.load) ;; \
            *) name="${module##*/}"; a2dismod "${name%.load}" ;; \
        esac; \
    done \
    && a2enmod mpm_prefork rewrite \
    && apache2ctl -t \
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
