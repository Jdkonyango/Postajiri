#!/bin/sh
set -eu

port="${PORT:-8080}"
case "$port" in
  ''|*[!0-9]*)
    echo "PORT must be a numeric TCP port" >&2
    exit 1
    ;;
esac

mkdir -p /var/www/html/api/data
chown www-data:www-data /var/www/html/api/data
chmod 770 /var/www/html/api/data

for module in /etc/apache2/mods-enabled/mpm_*.load; do
  [ -e "$module" ] || continue
  case "$module" in
    */mpm_prefork.load) ;;
    *)
      name="${module##*/}"
      a2dismod "${name%.load}"
      ;;
  esac
done
a2enmod mpm_prefork
apache2ctl -t

sed -i "s/Listen 80/Listen ${port}/" /etc/apache2/ports.conf
sed -i "s/<VirtualHost \*:80>/<VirtualHost *:${port}>/" /etc/apache2/sites-available/000-default.conf

php -r '
$values = [
    "VITE_SUPABASE_URL" => getenv("VITE_SUPABASE_URL") ?: "",
    "VITE_SUPABASE_ANON_KEY" => getenv("VITE_SUPABASE_ANON_KEY") ?: "",
];
$json = json_encode($values, JSON_HEX_TAG | JSON_HEX_APOS | JSON_HEX_AMP | JSON_HEX_QUOT);
if ($json === false || file_put_contents(
    "/var/www/html/runtime-config.js",
    "window.__TAJIRI_RUNTIME_CONFIG__ = " . $json . ";\n"
) === false) {
    fwrite(STDERR, "Could not write runtime configuration\n");
    exit(1);
}
'

exec apache2-foreground
