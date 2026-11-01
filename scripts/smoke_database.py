#!/usr/bin/env python3
"""Stand up the real instance in a throwaway project and prove who can reach what."""
import json
import os
import stat
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "infra" / "database" / "ruple-db.sh"
PROJECT = "ruple-db-smoke"
NETWORK = f"{PROJECT}_default"
CONTAINER = f"{PROJECT}-postgres-1"
IMAGE = "pgvector/pgvector:0.8.7-pg17-bookworm"
NO_PERMISSION = "permission denied"
BAD_PASSWORD = "password authentication failed"
NOT_LISTED = "no pg_hba.conf entry"
RULE_REJECTS = "pg_hba.conf rejects connection"


class Instance:
    def __init__(self, home):
        self.home = Path(home)
        self.env = {**os.environ, "RUPLE_DB_HOME": str(home), "COMPOSE_PROJECT_NAME": PROJECT,
                    "RUPLE_DB_PORT": "55439", "RUPLE_DB_BIND": "127.0.0.1"}

    def run(self, *args):
        return subprocess.run([str(TOOL), *args], env=self.env, capture_output=True, text=True)

    def tool(self, *args):
        result = self.run(*args)
        if result.returncode:
            raise SystemExit(f"ruple-db.sh {args[0]} failed:\n{result.stderr or result.stdout}")
        return result.stdout

    def refused(self, *args):
        result = self.run(*args)
        assert result.returncode != 0, f"ruple-db.sh should refuse: {args}"
        return result.stderr

    def compose(self, *args):
        return subprocess.run(["docker", "compose", "--project-directory", str(TOOL.parent),
                               "--env-file", str(self.home / ".env"), "-f", str(TOOL.parent / "compose.yaml"),
                               *args], env=self.env, capture_output=True, text=True)

    def admin(self, sql):
        result = self.compose("exec", "-T", "--user", "postgres", "postgres", "psql", "-X", "-qAt",
                              "-U", "ruple_admin", "-d", "postgres", "-c", sql)
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    def secret(self, name):
        for line in (self.home / ".env").read_text().splitlines():
            if line.startswith(f"{name}="):
                return line.split("=", 1)[1]
        raise KeyError(name)

    def rewrite(self, name, value):
        path = self.home / ".env"
        lines = [f"{name}={value}" if line.startswith(f"{name}=") else line for line in path.read_text().splitlines()]
        path.write_text("\n".join(lines) + "\n")


def client(user, password, database, sql, sslmode):
    return ["docker", "run", "--rm", "--network", NETWORK, "-e", f"PGPASSWORD={password}",
            "-e", f"PGSSLMODE={sslmode}", IMAGE, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
            "-h", "postgres", "-U", user, "-d", database, "-c", sql]


def psql(user, password, database, sql, sslmode="require"):
    result = subprocess.run(client(user, password, database, sql, sslmode), capture_output=True, text=True)
    return result.returncode == 0, (result.stdout + result.stderr).strip()


def allowed(user, password, database, sql="SELECT 1", **options):
    ok, output = psql(user, password, database, sql, **options)
    assert ok, f"{user}@{database} should succeed: {sql}: {output}"
    return output


def denied(reason, user, password, database, sql="SELECT 1", **options):
    ok, output = psql(user, password, database, sql, **options)
    assert not ok, f"{user}@{database} should be refused: {sql}"
    assert reason in output, f"{user}@{database} refused for the wrong reason: {output}"


def developer(instance, name, track):
    output = instance.tool("add-developer", name, track)
    path = instance.home / "developers" / f"dev_{name}.password"
    assert stat.S_IMODE(path.stat().st_mode) == 0o600, oct(path.stat().st_mode)
    password = path.read_text().strip()
    assert len(password) == 64 and password not in output, "The password must stay out of command output"
    return password


def session_is_ended(user, password, database, action):
    session = subprocess.Popen(client(user, password, database, "SELECT pg_sleep(30)", "require"),
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(1.5)
        assert session.poll() is None, "The long session should be running"
        action()
        return session.wait(timeout=5) != 0
    finally:
        session.kill()


def bad_input_stops_before_anything_starts(instance):
    for network in ["192.168.50.256/32", "10.255.0.0/33", "192.168.50.10", "everyone", "10.0.0.0/8\nhost all all all trust"]:
        assert "etwork" in instance.refused("init", network, "DNS:postgres")
    for san in ["postgres", "IP:", "DNS:a b"]:
        assert "ertificate" in instance.refused("init", "10.0.0.0/8", san)
    assert not (instance.home / ".env").exists()
    running = subprocess.run(["docker", "ps", "-aq", "--filter", f"name={CONTAINER}"], capture_output=True, text=True)
    assert not running.stdout.strip()


def verify_access_rules(instance, runtime):
    denied(RULE_REJECTS, "ruple_context_runtime", runtime, "ruple_context", sslmode="disable")
    assert allowed("ruple_context_runtime", runtime, "ruple_context",
                   "SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()") == "t"
    denied(RULE_REJECTS, "ruple_admin", instance.secret("RUPLE_ADMIN_PASSWORD"), "postgres")


def verify_verified_tls(instance, runtime):
    certificate = instance.tool("certificate")
    assert "BEGIN CERTIFICATE" in certificate
    script = ('printf "%s" "$CERTIFICATE" > /tmp/ca.crt; '
              'PGSSLMODE=verify-full PGSSLROOTCERT=/tmp/ca.crt PGPASSWORD="$SECRET" '
              'psql -X -qAt -h "$TARGET" -U ruple_context_runtime -d ruple_context -c "SELECT 1"')
    def attempt(target, *extra):
        return subprocess.run(["docker", "run", "--rm", "--network", NETWORK, *extra, "-e", f"CERTIFICATE={certificate}",
                               "-e", f"SECRET={runtime}", "-e", f"TARGET={target}", "--entrypoint", "sh", IMAGE, "-c", script],
                              capture_output=True, text=True)
    good = attempt("postgres")
    assert good.returncode == 0 and good.stdout.strip() == "1", good.stderr
    bad = attempt(CONTAINER)
    assert bad.returncode != 0 and "does not match host name" in bad.stderr, bad.stderr


def main():
    results = {}
    with tempfile.TemporaryDirectory() as home:
        instance = Instance(home)
        try:
            bad_input_stops_before_anything_starts(instance)
            results["badInputStopsBeforeStart"] = True

            instance.tool("init", "0.0.0.0/0", "DNS:postgres")
            mode = stat.S_IMODE((Path(home) / ".env").stat().st_mode)
            assert mode == 0o600, oct(mode)

            migrator = instance.secret("RUPLE_CONTEXT_MIGRATOR_PASSWORD")
            runtime = instance.secret("RUPLE_CONTEXT_RUNTIME_PASSWORD")
            verify_access_rules(instance, runtime)
            verify_verified_tls(instance, runtime)
            assert instance.compose("restart").returncode == 0
            assert instance.compose("up", "-d", "--wait").returncode == 0
            verify_access_rules(instance, runtime)
            results["tlsRequiredAcrossRestart"] = True

            allowed("ruple_context_migrator", migrator, "ruple_context",
                    "CREATE TABLE app.sample (id serial PRIMARY KEY, value text)")
            allowed("ruple_context_runtime", runtime, "ruple_context", "INSERT INTO app.sample (value) VALUES ('a')")
            denied(NO_PERMISSION, "ruple_context_runtime", runtime, "ruple_context", "CREATE TABLE app.nope (id int)")
            denied("must be owner", "ruple_context_runtime", runtime, "ruple_context", "DROP TABLE app.sample")
            denied(NO_PERMISSION, "ruple_context_runtime", runtime, "ruple_automation")
            denied(NO_PERMISSION, "ruple_context_migrator", migrator, "ruple_automation")
            denied(NO_PERMISSION, "ruple_context_runtime", runtime, "postgres")
            automation = instance.secret("RUPLE_AUTOMATION_RUNTIME_PASSWORD")
            interaction = instance.secret("RUPLE_INTERACTION_RUNTIME_PASSWORD")
            allowed("ruple_automation_runtime", automation, "ruple_automation")
            denied(NO_PERMISSION, "ruple_automation_runtime", automation, "ruple_interaction")
            denied(NO_PERMISSION, "ruple_interaction_runtime", interaction, "ruple_context")
            results["serviceRolesStayInOwnDatabase"] = True

            first_a = developer(instance, "track_a_dev", "a")
            first_b = developer(instance, "track_b_dev", "b")
            allowed("dev_track_a_dev", first_a, "ruple_context", "INSERT INTO app.sample (value) VALUES ('dev')")
            denied(NO_PERMISSION, "dev_track_a_dev", first_a, "ruple_context", "CREATE TABLE app.nope (id int)")
            denied(NO_PERMISSION, "dev_track_a_dev", first_a, "ruple_context", "SELECT lo_from_bytea(0, 'x')")
            denied(NO_PERMISSION, "dev_track_a_dev", first_a, "ruple_automation")
            denied(NO_PERMISSION, "dev_track_a_dev", first_a, "ruple_interaction")
            allowed("dev_track_b_dev", first_b, "ruple_automation")
            allowed("dev_track_b_dev", first_b, "ruple_interaction")
            denied(NO_PERMISSION, "dev_track_b_dev", first_b, "ruple_context")
            assert allowed("dev_track_a_dev", first_a, "ruple_context", "SHOW statement_timeout") == "1min"
            results["developersFollowTheirTrack"] = True

            assert instance.admin("SHOW temp_file_limit") == "2GB"
            assert allowed("ruple_context_runtime", runtime, "ruple_context", "SELECT '[1,2]'::app.vector") == "[1,2]"
            results["limitsAndVectorApplied"] = True

            instance.tool("apply")
            assert allowed("ruple_context_runtime", runtime, "ruple_context", "SELECT count(*) FROM app.sample") == "2"
            allowed("dev_track_a_dev", first_a, "ruple_context")
            results["applyIsRepeatable"] = True

            for name in ["ab\nSELECT 1;", "x\n\\! id", "Upper", "1start", "a" * 31, ""]:
                instance.refused("add-developer", name, "a")
                instance.refused("remove-developer", name)
            results["developerNamesCannotCarrySql"] = True

            rotated = {}
            assert session_is_ended("dev_track_a_dev", first_a, "ruple_context",
                                    lambda: rotated.update(password=developer(instance, "track_a_dev", "b")))
            second_a = rotated["password"]
            denied(BAD_PASSWORD, "dev_track_a_dev", first_a, "ruple_automation")
            allowed("dev_track_a_dev", second_a, "ruple_automation")
            denied(NO_PERMISSION, "dev_track_a_dev", second_a, "ruple_context")
            results["rotationReplacesPasswordTrackAndSessions"] = True

            allowed("dev_track_b_dev", first_b, "ruple_automation", "ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO PUBLIC")
            assert "dev_track_b_dev ruple_track_b" in instance.tool("list")
            assert session_is_ended("dev_track_b_dev", first_b, "ruple_automation",
                                    lambda: instance.tool("remove-developer", "track_b_dev"))
            denied(BAD_PASSWORD, "dev_track_b_dev", first_b, "ruple_automation")
            assert "dev_track_b_dev" not in instance.tool("list")
            assert not (instance.home / "developers" / "dev_track_b_dev.password").exists()
            assert "No such developer" in instance.tool("remove-developer", "track_b_dev")
            results["removalEndsAccessEvenWithLeftovers"] = True

            instance.rewrite("RUPLE_ALLOWED_CIDRS", "10.255.0.0/16")
            assert session_is_ended("ruple_context_runtime", runtime, "ruple_context", lambda: instance.tool("apply"))
            denied(NOT_LISTED, "ruple_context_runtime", runtime, "ruple_context")
            instance.rewrite("RUPLE_ALLOWED_CIDRS", "0.0.0.0/0")
            instance.tool("apply")
            allowed("ruple_context_runtime", runtime, "ruple_context")
            for network in ["everyone", "10.255.0.0/33", "192.168.50.256/32"]:
                instance.rewrite("RUPLE_ALLOWED_CIDRS", network)
                instance.refused("apply")
                allowed("ruple_context_runtime", runtime, "ruple_context")
            instance.rewrite("RUPLE_ALLOWED_CIDRS", "0.0.0.0/0")
            results["networkListIsEnforced"] = True

            instance.rewrite("RUPLE_CONTEXT_RUNTIME_PASSWORD", "")
            instance.refused("apply")
            instance.rewrite("RUPLE_CONTEXT_RUNTIME_PASSWORD", "x' \\\\ SELECT 1")
            instance.refused("apply")
            instance.rewrite("RUPLE_CONTEXT_RUNTIME_PASSWORD", runtime)
            allowed("ruple_context_runtime", runtime, "ruple_context")
            instance.rewrite("RUPLE_TLS_SAN", "DNS:elsewhere")
            assert "issued for" in instance.refused("apply")
            instance.rewrite("RUPLE_TLS_SAN", "DNS:postgres")
            results["brokenSettingsStopApply"] = True

            instance.admin("ALTER SYSTEM SET log_min_duration_statement = 0")
            instance.admin("SELECT pg_reload_conf()")
            time.sleep(0.5)
            third_a = developer(instance, "track_a_dev", "a")
            instance.tool("apply")
            logs = subprocess.run(["docker", "logs", CONTAINER], capture_output=True, text=True)
            for value in [instance.secret("RUPLE_ADMIN_PASSWORD"), runtime, second_a, third_a]:
                assert value not in logs.stdout + logs.stderr
            results["passwordsStayOutOfVerboseLogs"] = True

            assert instance.compose("down", "--volumes").returncode == 0
            assert instance.compose("up", "-d", "--wait").returncode == 0
            denied(NOT_LISTED, "ruple_admin", instance.secret("RUPLE_ADMIN_PASSWORD"), "postgres", sslmode="disable")
            assert instance.admin("SHOW ssl") == "off"
            results["freshServerAcceptsNobodyBeforeApply"] = True

            print(json.dumps(results, indent=2))
        finally:
            instance.compose("down", "--volumes")


if __name__ == "__main__":
    main()
