#!/usr/bin/env python3
"""Deploys the committed, pushed code in web/ to the server.

    python3 web/deploy.py

Run from your laptop. It needs the `minclutter` host in ~/.ssh/config (or set
MINCLUTTER_HOST), as a user with passwordless sudo, and a server where nginx, its
certificate, PostgreSQL and python3-venv are already installed.

It refuses unless the working tree is clean and HEAD is pushed, copies exactly
the committed files, then on the server: installs the Python packages, creates
the database and settings file if missing, backs up the database (and sets up a
nightly backup, in /var/backups/minclutter), creates any new tables, limits how fast passwords can be tried, restarts the service and
checks that it can reach the database. It is safe to run again.
"""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

HOST = os.environ.get("MINCLUTTER_HOST", "minclutter")
APP_DIR = "/opt/minclutter"
DOMAINS = ("goalshepherd.com", "goalshepherd.in", "minclutter.com")
REPO = Path(__file__).resolve().parent.parent

# The server's half, run there as root.
REMOTE = r"""
set -euo pipefail
export LC_ALL=C.UTF-8
APP_DIR=@APP_DIR@
ENV_FILE=/etc/minclutter/minclutter.env

id minclutter >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin minclutter
chown -R -h root:root "$APP_DIR/web"
chmod -R a+rX "$APP_DIR/web"

echo "--- Python packages"
[ -x "$APP_DIR/.venv/bin/pip" ] || python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install --quiet -r "$APP_DIR/web/requirements.txt"

echo "--- Database"
if [ -z "$(pg_lsclusters -h)" ]; then
  pg_createcluster "$(ls /usr/lib/postgresql | sort -V | tail -n 1)" main
fi
systemctl start postgresql
as_postgres() { (cd /tmp && runuser -u postgres -- "$@"); }
for _ in $(seq 1 20); do as_postgres pg_isready -q && break; sleep 1; done
# The role has the service account's name, so it needs no password.
[ "$(as_postgres psql -Atc "SELECT 1 FROM pg_roles WHERE rolname = 'minclutter'")" = 1 ] \
  || as_postgres createuser minclutter
[ "$(as_postgres psql -Atc "SELECT 1 FROM pg_database WHERE datname = 'minclutter'")" = 1 ] \
  || as_postgres createdb --owner=minclutter minclutter

if [ ! -f "$ENV_FILE" ]; then
  install -d -m 700 /etc/minclutter
  (umask 077; printf 'DATABASE_URL=postgresql:///minclutter\nSECRET_KEY=%s\nCOOKIE_SECURE=1\n' \
    "$(python3 -c 'import secrets; print(secrets.token_hex(32))')" > "$ENV_FILE")
  echo "created $ENV_FILE"
fi

grep -q '^POSTMARK_TOKEN=.' "$ENV_FILE" \
  || echo "WARNING: no POSTMARK_TOKEN in $ENV_FILE, so password reset emails will not be sent." >&2

# One script for the backups taken before a deploy and every night. Each kind is
# pruned on its own, so that many deploys don't push out the nightly ones.
cat > /usr/local/sbin/minclutter-backup <<'BACKUP'
#!/usr/bin/env bash
# Usage: minclutter-backup NAME KEEP
set -euo pipefail
dir=/var/backups/minclutter
install -d -m 700 "$dir"
umask 077
backup="$dir/$1-$(date +%Y%m%d-%H%M%S).dump"
# Written aside first, so that a failed dump is never kept as a backup.
trap 'rm -f "$backup.part"' EXIT
cd /tmp
runuser -u postgres -- pg_dump -Fc minclutter > "$backup.part"
mv "$backup.part" "$backup"
echo "backed up the database to $backup"
ls -1t "$dir/$1"-*.dump | tail -n +$(($2 + 1)) | xargs -r rm -f
BACKUP
chmod 755 /usr/local/sbin/minclutter-backup
/usr/local/sbin/minclutter-backup deploy 10

(set -a; . "$ENV_FILE"; set +a; cd "$APP_DIR/web" \
  && PYTHONDONTWRITEBYTECODE=1 runuser -u minclutter -- "$APP_DIR/.venv/bin/flask" --app app init-db)

echo "--- Service"
cat > /etc/systemd/system/minclutter.service <<UNIT
[Unit]
Description=Goal Shepherd web app
After=network.target postgresql.service
Wants=postgresql.service

[Service]
User=minclutter
WorkingDirectory=$APP_DIR/web
Environment=PYTHONDONTWRITEBYTECODE=1
EnvironmentFile=$ENV_FILE
ExecStart=$APP_DIR/.venv/bin/gunicorn --bind 127.0.0.1:8000 --workers 2 --worker-tmp-dir /dev/shm app:app
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
UNIT

# Reminders to the person in charge of each group invited to a meeting.
cat > /etc/systemd/system/minclutter-reminders.service <<UNIT
[Unit]
Description=Send Goal Shepherd meeting reminders
After=network.target postgresql.service
Wants=postgresql.service

[Service]
Type=oneshot
User=minclutter
WorkingDirectory=$APP_DIR/web
Environment=PYTHONDONTWRITEBYTECODE=1
EnvironmentFile=$ENV_FILE
ExecStart=$APP_DIR/.venv/bin/flask --app app send-reminders
UNIT
cat > /etc/systemd/system/minclutter-reminders.timer <<'UNIT'
[Unit]
Description=Send Goal Shepherd meeting reminders every quarter hour

[Timer]
OnCalendar=*:0/15
Persistent=true

[Install]
WantedBy=timers.target
UNIT

cat > /etc/systemd/system/minclutter-backup.service <<'UNIT'
[Unit]
Description=Back up the Goal Shepherd database
After=postgresql.service
Wants=postgresql.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/minclutter-backup nightly 14
UNIT
cat > /etc/systemd/system/minclutter-backup.timer <<'UNIT'
[Unit]
Description=Back up the Goal Shepherd database every night

[Timer]
OnCalendar=*-*-* 02:30:00 Asia/Kolkata
# A night missed while the server was off is made up when it starts.
Persistent=true

[Install]
WantedBy=timers.target
UNIT

# One certificate and one site for all the names. A name is added to the
# certificate only once its DNS points here.
site=/etc/nginx/sites-available/minclutter
live=/etc/letsencrypt/live/minclutter.com
names="@NAMES@"
mine=" $(hostname -I) "
certified=$(openssl x509 -in "$live/fullchain.pem" -noout -ext subjectAltName | grep -o 'DNS:[^,]*' | cut -d: -f2 | tr -d ' ')
wanted="$certified"
for name in $names; do
  address=$(getent ahostsv4 "$name" | awk 'NR == 1 {print $1}' || true)
  if [ -n "$address" ] && [[ "$mine" == *" $address "* ]]; then
    wanted="$wanted $name"
  else
    echo "WARNING: $name does not point to this server, so it is not being certified." >&2
  fi
done
wanted=$(printf '%s\n' $wanted | sort -u)
if [ "$wanted" != "$(printf '%s\n' $certified | sort -u)" ]; then
  certbot certonly --nginx --non-interactive --cert-name minclutter.com --expand \
    --deploy-hook "systemctl reload nginx" $(printf -- '-d %s ' $wanted) \
    || echo "WARNING: couldn't add the new names to the certificate (see above)." >&2
fi
cp "$site" "$site.previous"
cat > "$site" <<SITE
server {
    listen 80;
    listen [::]:80;
    server_name $names;
    return 301 https://\$host\$request_uri;
}
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name $names;
    ssl_certificate $live/fullchain.pem;
    ssl_certificate_key $live/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
SITE
nginx -t -q || { cp "$site.previous" "$site"; echo "FAILED: nginx rejected the site; the old one is kept." >&2; exit 1; }

# Ten password attempts a minute from one address. Other requests have an empty
# key, which nginx does not limit. The site's own file is left to Certbot.
limits=/etc/nginx/conf.d/minclutter-limits.conf
cat > "$limits" <<'NGINX'
map "$request_method $uri" $minclutter_password_try {
    default "";
    "~^POST /(signin|signup|account/|account/password|forgot-password|reset-password/.*)$" $binary_remote_addr;
}
limit_req_zone $minclutter_password_try zone=minclutter_passwords:1m rate=10r/m;
limit_req zone=minclutter_passwords burst=5 nodelay;
limit_req_status 429;
client_max_body_size 2m;
NGINX
nginx -t -q || { rm -f "$limits"; echo "FAILED: nginx rejected the limits." >&2; exit 1; }
# Scripts, styles and data are sent compressed; nginx by itself does this only for pages.
compress=/etc/nginx/conf.d/minclutter-compress.conf
cat > "$compress" <<'NGINX'
gzip_types text/css text/javascript application/javascript application/json image/svg+xml;
gzip_proxied any;
gzip_vary on;
gzip_comp_level 5;
gzip_min_length 1024;
NGINX
nginx -t -q || { rm -f "$compress"; echo "FAILED: nginx rejected the compression settings." >&2; exit 1; }
systemctl reload nginx

systemctl daemon-reload
systemctl enable --quiet minclutter
systemctl enable --quiet --now minclutter-backup.timer minclutter-reminders.timer
systemctl restart minclutter
# A made-up token makes the app look it up, so 401 means the database answers.
for _ in $(seq 1 20); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer check' http://127.0.0.1:8000/api/data || true)
  [ "$code" = 401 ] && { echo "OK: minclutter is answering."; exit 0; }
  sleep 1
done
echo "FAILED: minclutter isn't answering (last HTTP code: $code). Recent log:" >&2
journalctl -u minclutter -n 30 --no-pager >&2
exit 1
""".replace("@APP_DIR@", APP_DIR).replace("@NAMES@", " ".join(
    f"{prefix}{domain}" for domain in DOMAINS for prefix in ("", "www.")))


def run(*command, **kwargs):
    return subprocess.run(command, check=True, **kwargs)


def git(*args):
    return run("git", "-C", str(REPO), *args, capture_output=True, text=True).stdout.strip()


def main():
    if len(sys.argv) > 1:
        sys.exit(__doc__)
    if git("status", "--porcelain", "--untracked-files=no"):
        sys.exit("Uncommitted changes -- commit them first.")
    git("fetch", "--quiet", "origin", "main")
    if git("rev-list", "origin/main..HEAD"):
        sys.exit("HEAD isn't pushed to origin/main -- push first.")

    with tempfile.TemporaryDirectory() as stage:
        archive = run("git", "-C", str(REPO), "archive", "HEAD:web", capture_output=True).stdout
        run("tar", "-x", "-C", stage, input=archive)
        # The folder itself arrives with these permissions.
        os.chmod(stage, 0o755)
        print(f"==> Copying {git('rev-parse', '--short', 'HEAD')} to {HOST}:{APP_DIR}/web")
        run("ssh", HOST, f"sudo mkdir -p {APP_DIR}/web")
        run("rsync", "-rlptz", "--delete", "--exclude=/instance", "--exclude=__pycache__",
            "--rsync-path=sudo rsync", "-e", "ssh", f"{stage}/", f"{HOST}:{APP_DIR}/web/")

    print("==> Running the server's steps")
    run("ssh", HOST, "sudo bash -s", input=REMOTE, text=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f"{error.cmd[0]} failed (exit {error.returncode}). {error.stderr or ''}")
