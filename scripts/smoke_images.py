#!/usr/bin/env python3
"""Run the built images under the cluster's restrictions and report what they use."""
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "local-artifacts" / "deployment" / "image-report.json"
NETWORK = "ruple-image-smoke"
WEB_PORT = 18080
APIS = {"context-api": ("context", 3001), "automation-api": ("automation", 3002),
        "interaction-api": ("interaction", 3003)}
# Same limits as infra/k8s/base: only web gets a writable /tmp.
RESTRICTIONS = ["--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges"]


def docker(*args, check=True):
    return subprocess.run(["docker", *args], check=check, capture_output=True, text=True).stdout.strip()


def fetch(path):
    request = urllib.request.Request(f"http://127.0.0.1:{WEB_PORT}{path}")
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, response.read().decode(), response.headers
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode(), error.headers


def wait_for_web():
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            if all(fetch(f"/services/{route}/health")[0] == 200 for route, _ in APIS.values()):
                return
        except OSError:
            pass
        time.sleep(0.3)
    logs = {name: docker("logs", "--tail", "20", name, check=False) for name in [*APIS, "web"]}
    raise SystemExit(f"Containers did not become reachable: {logs}")


def verify_routes():
    status, body, headers = fetch("/")
    assert status == 200 and "<title>루플레" in body, status
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert "frame-ancestors 'none'" in headers["Content-Security-Policy"]
    assert "nginx/" not in (headers["Server"] or "")
    assert "https://tiles.openfreemap.org" in headers["Content-Security-Policy"]
    entry = re.search(r"/assets/index-[\w-]+\.js", body).group()
    worker = re.search(r"assets/maplibre-gl-worker-[\w-]+\.mjs", fetch(entry)[1]).group()
    status, _, worker_headers = fetch(f"/{worker}")
    assert status == 200 and worker_headers["Content-Type"] == "text/javascript", worker_headers["Content-Type"]
    assert fetch("/nginx-health")[0] == 200
    assert fetch("/some/unknown/page")[0] == 200
    assert fetch("/services/ai/health")[0] == 404
    assert "immutable" not in (fetch("/assets/missing.js")[2]["Cache-Control"] or "")
    for name, (route, _) in APIS.items():
        status, body, _ = fetch(f"/services/{route}/health")
        assert status == 200 and json.loads(body) == {"status": "ok", "service": name}, body
        # Production keeps auth closed until a verifier exists, so these refusals are the expected result.
        assert fetch(f"/services/{route}/ready")[0] == 503, name
        assert fetch(f"/services/{route}/api/v1/runtime/context")[0] == 401, name
        assert fetch(f"/services/{route}/docs")[0] == 404, name
        assert fetch(f"/services/{route}/openapi.json")[0] == 404, name


def verify_contents(name):
    image = f"ruple-{name}:local"
    user = docker("image", "inspect", image, "--format", "{{.Config.User}}")
    assert user.split(":")[0].isdigit() and not user.startswith("0"), f"{name} runs as {user!r}"
    found = docker("run", "--rm", "--entrypoint", "sh", image, "-c",
                   "find / -xdev \\( -name '.env' -o -name '.env.*' -o -name '*.pem' -o -name '*.key' \\) "
                   "-not -path '/proc/*' -not -path '/etc/ssl*' -not -path '/usr/*' 2>/dev/null; "
                   "[ -d /app/node_modules/typescript ] && echo dev-dependency; "
                   "[ -d /app/src ] && echo source; "
                   "find -L /app/node_modules/@ruple -maxdepth 2 -name src 2>/dev/null; true")
    assert not found, f"{name} contains {found}"


def measure():
    usage = {}
    for name in [*APIS, "web"]:
        stats = json.loads(docker("stats", "--no-stream", "--format", "{{json .}}", name))
        usage[name] = stats["MemUsage"].split(" / ")[0]
    return usage


def stop(name):
    started = time.monotonic()
    docker("stop", "--time", "10", name)
    return {"seconds": round(time.monotonic() - started, 1),
            "exitCode": int(docker("inspect", name, "--format", "{{.State.ExitCode}}"))}


def main():
    names = [*APIS, "web"]
    docker("network", "create", NETWORK)
    try:
        for name, (_, port) in APIS.items():
            docker("run", "-d", "--name", name, "--network", NETWORK, *RESTRICTIONS, "--memory", "192m",
                   "-e", "APP_ENV=production", "-e", "AUTH_MODE=deny", "-e", f"PORT={port}",
                   f"ruple-{name}:local")
        docker("run", "-d", "--name", "web", "--network", NETWORK, *RESTRICTIONS, "--memory", "64m",
               "--tmpfs", "/tmp", "-p", f"127.0.0.1:{WEB_PORT}:8080", "ruple-web:local")
        wait_for_web()
        verify_routes()
        for name in names:
            verify_contents(name)
        for _ in range(50):
            fetch("/services/context/health")
        report = {
            "platform": docker("image", "inspect", "ruple-web:local", "--format", "{{.Architecture}}"),
            "memoryAfterTraffic": measure(),
            "imageBytes": {name: int(docker("image", "inspect", f"ruple-{name}:local", "--format", "{{.Size}}"))
                           for name in names},
            "shutdown": {name: stop(name) for name in names},
        }
        for name, result in report["shutdown"].items():
            assert result["seconds"] < 9, f"{name} ignored SIGTERM: {result}"
        REPORT.parent.mkdir(parents=True, exist_ok=True)
        REPORT.write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report, indent=2))
    finally:
        for name in names:
            docker("rm", "-f", name, check=False)
        docker("network", "rm", NETWORK, check=False)


if __name__ == "__main__":
    if os.environ.get("APP_ENV") == "production":
        raise SystemExit("Local image smoke test must not run in production")
    main()
