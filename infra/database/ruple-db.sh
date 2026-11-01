#!/bin/sh
# Manages the dedicated Ruple PostgreSQL instance. Run it on the host that owns the database.
# Generated passwords stay in $RUPLE_DB_HOME/.env (default: beside this script), never in Git.
set -eu
umask 077
export LC_ALL=C

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
home=${RUPLE_DB_HOME:-$here}
env_file=$home/.env
password_settings='RUPLE_ADMIN_PASSWORD RUPLE_CONTEXT_MIGRATOR_PASSWORD RUPLE_CONTEXT_RUNTIME_PASSWORD
RUPLE_AUTOMATION_MIGRATOR_PASSWORD RUPLE_AUTOMATION_RUNTIME_PASSWORD
RUPLE_INTERACTION_MIGRATOR_PASSWORD RUPLE_INTERACTION_RUNTIME_PASSWORD'

usage() {
  cat >&2 <<'EOF'
Usage: ruple-db.sh <command>
  init <allowed-cidrs> <tls-san>     Create passwords, start PostgreSQL, apply everything
  apply                              Reapply TLS, access rules, databases and roles
  add-developer <name> <a|b>         Create a developer or rotate their password and track
  remove-developer <name>            End their sessions and delete the role
  list                               Show developers and their tracks
  certificate                        Print the TLS certificate clients verify against

allowed-cidrs: IPv4 networks that may connect, for example 192.168.50.20/32,100.64.0.5/32
tls-san:       certificate names, for example IP:192.168.50.10,DNS:nas
EOF
  exit 2
}

die() { echo "$1" >&2; exit 1; }
compose() { docker compose --project-directory "$here" --env-file "$env_file" -f "$here/compose.yaml" "$@"; }
in_postgres() { compose exec -T --user postgres postgres "$@"; }
admin_psql() { in_postgres psql -X -q -v ON_ERROR_STOP=1 --username ruple_admin "$@"; }
admin_value() { admin_psql --dbname postgres --tuples-only --no-align -c "$1"; }
secret() { openssl rand -hex 32; }
setting() { sed -n "s/^$1=//p" "$env_file"; }
require_env() { [ -f "$env_file" ] || die "Run init first: $env_file is missing"; }

developer_role() {
  case $1 in
    ''|[!a-z]*|*[!a-z0-9_]*) die 'Name must start with a letter and use lowercase letters, digits or _' ;;
  esac
  [ "${#1}" -le 30 ] || die 'Name must be 30 characters or fewer'
  echo "dev_$1"
}

check_networks() {
  case $1 in
    ''|*[!0-9./,]*) die "Allowed networks must be IPv4 CIDRs separated by commas: $1" ;;
  esac
  for cidr in $(printf '%s' "$1" | tr ',' ' '); do
    printf '%s\n' "$cidr" | awk -F'[./]' 'NF == 5 && $1 <= 255 && $2 <= 255 && $3 <= 255 && $4 <= 255 && $5 <= 32 { ok = 1 } END { exit !ok }' \
      || die "Invalid network: $cidr"
  done
}

check_san() {
  case $1 in
    ''|*[!A-Za-z0-9:.,-]*) die "Certificate names must look like IP:192.168.50.10,DNS:nas: $1" ;;
  esac
  for name in $(printf '%s' "$1" | tr ',' ' '); do
    case $name in
      IP:?*|DNS:?*) ;;
      *) die "Certificate name needs an IP: or DNS: prefix: $name" ;;
    esac
  done
}

check_settings() {
  require_env
  check_networks "$(setting RUPLE_ALLOWED_CIDRS)"
  check_san "$(setting RUPLE_TLS_SAN)"
  case $(setting RUPLE_DB_DATA) in
    ''|*[!A-Za-z0-9/_.-]*) die 'RUPLE_DB_DATA must be a volume name or a plain path' ;;
  esac
  for name in $password_settings; do
    value=$(setting "$name")
    case $value in
      ''|*[!0-9a-f]*) die "$name in $env_file is not a generated password" ;;
    esac
    [ "${#value}" -eq 64 ] || die "$name in $env_file is not a generated password"
  done
}

access_rules() {
  echo 'local all ruple_admin trust'
  echo 'hostssl all ruple_admin all reject'
  echo 'hostnossl all all all reject'
  for cidr in $(setting RUPLE_ALLOWED_CIDRS | tr ',' ' '); do
    echo "hostssl all all $cidr scram-sha-256"
  done
}

apply_tls() {
  compose exec -T --user postgres -e "SAN=$(setting RUPLE_TLS_SAN)" postgres sh -eu -c '
    if [ -f "$PGDATA/server.key" ]; then
      [ "$(cat "$PGDATA/server.san")" = "$SAN" ] || {
        echo "The certificate was issued for $(cat "$PGDATA/server.san"); RUPLE_TLS_SAN differs" >&2
        exit 1
      }
    else
      openssl req -new -x509 -days 825 -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
        -subj /CN=ruple-db -addext "subjectAltName=$SAN" \
        -keyout "$PGDATA/server.key" -out "$PGDATA/server.crt" 2>/dev/null
      printf "%s" "$SAN" > "$PGDATA/server.san"
    fi
    chmod 600 "$PGDATA/server.key"'
}

apply_server_settings() {
  admin_psql --dbname postgres <<'SQL'
ALTER SYSTEM SET ssl = on;
ALTER SYSTEM SET ssl_min_protocol_version = 'TLSv1.2';
ALTER SYSTEM SET ssl_ciphers = 'ECDHE+AESGCM:ECDHE+CHACHA20';
ALTER SYSTEM SET password_encryption = 'scram-sha-256';
ALTER SYSTEM SET temp_file_limit = '2GB';
ALTER SYSTEM SET log_connections = on;
ALTER ROLE ruple_admin SET search_path = pg_catalog;
REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
SQL
  admin_value 'SELECT pg_reload_conf()' > /dev/null
  wait_for_tls
}

# hostssl rules count as errors until the server has actually turned TLS on.
wait_for_tls() {
  tries=0
  until [ "$(admin_value 'SHOW ssl')" = on ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 20 ] || die 'TLS did not turn on; check the certificate in the data volume'
    sleep 0.2
  done
}

apply_access() {
  access_rules | in_postgres sh -c 'cp "$PGDATA/pg_hba.conf" "$PGDATA/pg_hba.previous" && cat > "$PGDATA/pg_hba.conf"'
  errors=$(admin_value 'SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL')
  if [ "$errors" != 0 ]; then
    in_postgres sh -c 'cp "$PGDATA/pg_hba.previous" "$PGDATA/pg_hba.conf"'
    die 'PostgreSQL rejected the access rules; the previous rules were kept'
  fi
  admin_value 'SELECT pg_reload_conf()' > /dev/null
  admin_value "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
    WHERE client_addr IS NOT NULL
      AND NOT client_addr <<= ANY (string_to_array('$(setting RUPLE_ALLOWED_CIDRS)', ',')::inet[])" > /dev/null
}

apply_database() {
  service=$1 database=$2 track=$3
  upper=$(printf '%s' "$service" | tr '[:lower:]' '[:upper:]')
  {
    printf '\\set database %s\n\\set track %s\n' "$database" "$track"
    printf '\\set migrator ruple_%s_migrator\n\\set runtime ruple_%s_runtime\n' "$service" "$service"
    printf "\\\\set migrator_password '%s'\n" "$(setting "RUPLE_${upper}_MIGRATOR_PASSWORD")"
    printf "\\\\set runtime_password '%s'\n" "$(setting "RUPLE_${upper}_RUNTIME_PASSWORD")"
    cat "$here/database.sql"
  } | admin_psql --dbname postgres
}

verify_closed() {
  wait_for_tls
  open=$(admin_value "SELECT count(*) FROM pg_hba_file_rules WHERE type = 'host' OR error IS NOT NULL")
  [ "$open" = 0 ] || die 'Access rules still allow plain connections'
}

apply() {
  check_settings
  compose up -d --wait
  apply_tls
  apply_server_settings
  apply_access
  apply_database context ruple_context ruple_track_a
  apply_database automation ruple_automation ruple_track_b
  apply_database interaction ruple_interaction ruple_track_b
  admin_psql --dbname ruple_context -c 'CREATE EXTENSION IF NOT EXISTS vector SCHEMA app;'
  verify_closed
  echo 'Applied: TLS, access rules, databases and roles'
}

init() {
  [ $# -eq 2 ] || usage
  [ ! -e "$env_file" ] || die "$env_file exists; use apply"
  check_networks "$1"
  check_san "$2"
  mkdir -p "$home"
  {
    echo "RUPLE_ALLOWED_CIDRS=$1"
    echo "RUPLE_TLS_SAN=$2"
    echo "RUPLE_DB_BIND=${RUPLE_DB_BIND:-127.0.0.1}"
    echo "RUPLE_DB_PORT=${RUPLE_DB_PORT:-5434}"
    echo "RUPLE_DB_DATA=${RUPLE_DB_DATA:-data}"
    echo "RUPLE_ADMIN_PASSWORD=$(secret)"
    for service in CONTEXT AUTOMATION INTERACTION; do
      echo "RUPLE_${service}_MIGRATOR_PASSWORD=$(secret)"
      echo "RUPLE_${service}_RUNTIME_PASSWORD=$(secret)"
    done
  } > "$env_file"
  apply
}

add_developer() {
  [ $# -eq 2 ] || usage
  role=$(developer_role "$1")
  case $2 in
    a) track=ruple_track_a ;;
    b) track=ruple_track_b ;;
    *) die 'Track must be a or b' ;;
  esac
  require_env
  password=$(secret)
  admin_psql --dbname postgres > /dev/null <<SQL
SET log_statement = 'none';
SET log_min_duration_statement = -1;
SET log_min_error_statement = 'panic';
\\set role $role
\\set track $track
\\set password '$password'
SELECT format('CREATE ROLE %I LOGIN', :'role')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'role') \\gexec
ALTER ROLE :"role" NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 3 PASSWORD :'password';
ALTER ROLE :"role" SET statement_timeout = '60s';
ALTER ROLE :"role" SET lock_timeout = '5s';
ALTER ROLE :"role" SET idle_in_transaction_session_timeout = '60s';
SET client_min_messages = 'error';
REVOKE ruple_track_a, ruple_track_b FROM :"role";
GRANT :"track" TO :"role";
SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = :'role';
SQL
  # A file, not stdout: this command may run through a logged remote session.
  mkdir -p "$home/developers"
  printf '%s\n' "$password" > "$home/developers/$role.password"
  echo "Role: $role"
  echo "Password file: $home/developers/$role.password"
}

remove_developer() {
  [ $# -eq 1 ] || usage
  role=$(developer_role "$1")
  require_env
  if [ -z "$(admin_value "SELECT 1 FROM pg_roles WHERE rolname = '$role'")" ]; then
    echo "No such developer: $role"
    return
  fi
  admin_psql --dbname postgres > /dev/null <<SQL
\\set role $role
ALTER ROLE :"role" NOLOGIN PASSWORD NULL;
REVOKE ruple_track_a, ruple_track_b FROM :"role";
SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE usename = :'role';
\\connect ruple_context
REASSIGN OWNED BY :"role" TO ruple_admin;
DROP OWNED BY :"role";
\\connect ruple_automation
REASSIGN OWNED BY :"role" TO ruple_admin;
DROP OWNED BY :"role";
\\connect ruple_interaction
REASSIGN OWNED BY :"role" TO ruple_admin;
DROP OWNED BY :"role";
\\connect postgres
DROP ROLE :"role";
SQL
  rm -f "$home/developers/$role.password"
  echo "Removed: $role"
}

list() {
  require_env
  admin_psql --dbname postgres --tuples-only --no-align --field-separator=' ' <<'SQL'
SELECT member.rolname, track.rolname
FROM pg_auth_members link
JOIN pg_roles member ON member.oid = link.member
JOIN pg_roles track ON track.oid = link.roleid
WHERE member.rolname LIKE 'dev\_%' ORDER BY 1;
SQL
}

certificate() {
  require_env
  in_postgres sh -c 'cat "$PGDATA/server.crt"'
}

[ $# -ge 1 ] || usage
command=$1; shift
case $command in
  init) init "$@" ;;
  apply) apply ;;
  add-developer) add_developer "$@" ;;
  remove-developer) remove_developer "$@" ;;
  list) list ;;
  certificate) certificate ;;
  *) usage ;;
esac
