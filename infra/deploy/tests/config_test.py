"""Checks of the rendered compose configuration (infra/deploy/tests/run.sh, CI job "Deployment config").

The files are rendered with `docker compose config`, so the checks see what Docker would run. The
development render inlines the developer's ../.env into the environment of the services: the checks
never print environment values.
"""
import ipaddress
import json
import os
import pathlib
import re
import subprocess
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[3]
DEV = ["infra/docker-compose.yml"]
PROD = DEV + ["infra/deploy/compose.prod.yml"]
PROD_ENV = "infra/deploy/.env.example"
# variables of the developer's shell that would change the render
OVERRIDES = ("WEB_BIND_ADDRESS", "DOMAIN", "IMAGE_PREFIX", "IMAGE_TAG", "ROZKLAD_LAN_IP")
SECRET_NAME = re.compile(r"PASSWORD|SECRET|TOKEN|KEY|PASS$")


def render(files, env_file=None, **env):
    cmd = ["docker", "compose"]
    for file in files:
        cmd += ["-f", str(ROOT / file)]
    if env_file:
        cmd += ["--env-file", str(ROOT / env_file)]
    cmd += ["--profile", "app", "config", "--format", "json"]
    # nothing secret from the developer's shell may reach the render (or a failure message)
    process_env = {k: v for k, v in os.environ.items()
                   if k not in OVERRIDES and not SECRET_NAME.search(k.upper())}
    process_env.update(env)
    out = subprocess.run(cmd, check=True, capture_output=True, text=True, encoding="utf-8", env=process_env)
    return json.loads(out.stdout)


def published(config):
    """{service: [(host_ip, published, target)]} of every service that publishes ports."""
    return {
        name: [(p.get("host_ip", ""), p.get("published"), p.get("target")) for p in service["ports"]]
        for name, service in config["services"].items()
        if service.get("ports")
    }


class DevelopmentStack(unittest.TestCase):
    """The laptop stack holds the real bot token and public demo credentials: nothing may listen on
    the LAN (college or café Wi-Fi)."""

    def assert_loopback_only(self, config):
        ports = published(config)
        self.assertTrue(ports)
        exposed = {name: p for name, p in ports.items() if any(host_ip != "127.0.0.1" for host_ip, _, _ in p)}
        self.assertEqual({}, exposed, "ports published on every interface")

    def test_every_port_is_published_on_loopback_only(self):
        self.assert_loopback_only(render(DEV))

    def test_the_google_mock_too(self):
        self.assert_loopback_only(render(DEV + ["infra/docker-compose.google-mock.yml"]))

    def test_the_site_can_be_opened_to_the_lan_on_purpose(self):
        ports = published(render(DEV, WEB_BIND_ADDRESS="0.0.0.0"))
        self.assertEqual([("0.0.0.0", "8088", 8080)], ports["web"])
        others = {name for name, p in ports.items() if name != "web" and any(h != "127.0.0.1" for h, _, _ in p)}
        self.assertEqual(set(), others)


class PhoneStand(unittest.TestCase):
    """dev-stack.sh up --lan: phones reach the stand through Caddy's https and nothing else."""

    LAN_IP = "192.168.31.112"
    LAN_KEY = "test-gate-key0"

    @classmethod
    def setUpClass(cls):
        cls.config = render(DEV + ["infra/docker-compose.lan.yml"], ROZKLAD_LAN_IP=cls.LAN_IP,
                            ROZKLAD_LAN_KEY=cls.LAN_KEY)

    def test_only_the_https_edge_is_on_the_lan(self):
        # on the LAN address only: on another network the address is gone and the edge cannot start
        exposed = {name: p for name, p in published(self.config).items() if any(h != "127.0.0.1" for h, _, _ in p)}
        self.assertEqual({"lan-edge": [(self.LAN_IP, "443", 443)]}, exposed)

    def test_the_edge_never_comes_back_by_itself(self):
        # after a reboot (maybe on a college Wi-Fi) the stand stays closed until the next `up --lan`
        self.assertEqual("no", self.config["services"]["lan-edge"]["restart"])

    def test_the_edge_needs_the_gate_key(self):
        self.assertEqual(self.LAN_KEY, self.config["services"]["lan-edge"]["environment"]["LAN_KEY"])
        with self.assertRaises(subprocess.CalledProcessError):
            render(DEV + ["infra/docker-compose.lan.yml"], ROZKLAD_LAN_IP=self.LAN_IP)

    def test_the_gate_stands_before_the_proxy(self):
        # Docker Desktop lets its ports through Windows Firewall on every profile, and the demo passwords and dev
        # client secrets are public: without the key cookie Caddy answers 403 to everything but static SPA files
        caddyfile = (ROOT / "infra/dev/lan/Caddyfile").read_text(encoding="utf-8")
        code = "\n".join(line for line in caddyfile.splitlines() if not line.lstrip().startswith("#"))
        self.assertIn("not header Cookie *rozklad_lan={$LAN_KEY}*", code)
        self.assertRegex(code, r"@unlock query lan_key=\{\$LAN_KEY\}")
        self.assertRegex(code, r"Set-Cookie \"rozklad_lan=\{\$LAN_KEY\};[^\"]*Secure; HttpOnly")
        locked = code[code.index("@locked {"):code.index("handle @locked")]
        self.assertNotRegex(locked, r"/auth|/api|/login|index\.html")
        self.assertLess(code.index("handle @locked"), code.index("reverse_proxy web:8080"))
        self.assertEqual(1, code.count("reverse_proxy"))

    def test_every_token_issuer_and_validator_uses_the_lan_address(self):
        for name in ("auth", "core", "scheduler", "importer", "notification"):
            with self.subTest(service=name):
                environment = self.config["services"][name]["environment"]
                self.assertEqual(f"https://{self.LAN_IP}/auth", environment["AUTH_ISSUER"])
                self.assertEqual("true", environment["ROZKLAD_LAN_DEV"])

    def test_google_sign_in_is_off(self):
        # Google refuses redirect URIs on private addresses
        self.assertEqual("", self.config["services"]["auth"]["environment"]["AUTH_GOOGLE_CLIENT_ID"])

    def test_production_never_gets_the_lan_switch(self):
        for name, service in render(PROD, PROD_ENV)["services"].items():
            with self.subTest(service=name):
                self.assertNotIn("ROZKLAD_LAN_DEV", service.get("environment") or {})


class ProductionEdge(unittest.TestCase):
    def test_only_caddy_publishes_and_only_on_ipv4(self):
        # The compose network is IPv4-only: an IPv6 client would reach Caddy through docker-proxy as the
        # network gateway, and every IPv6 visitor would share one rate-limit bucket and one sign-in
        # throttle. Publishing on 0.0.0.0 keeps IPv6 out (and DEPLOY.md says: no AAAA record).
        ports = published(render(PROD, PROD_ENV))
        self.assertEqual({"caddy"}, set(ports))
        self.assertEqual({("0.0.0.0", "80", 80), ("0.0.0.0", "443", 443)}, {p for p in ports["caddy"]})
        self.assertEqual(3, len(ports["caddy"]))  # 443/tcp and 443/udp

    def test_sign_in_goes_through_the_limited_nginx_location(self):
        # Every anonymous GET of /auth/login or /auth/oauth2/authorize creates a session row in auth's
        # database. Caddy has no rate limiting, so /auth/* goes through the web nginx, whose location /auth/
        # limits requests per client address (auth-edge-limit.docker.test.sh checks the behaviour).
        caddyfile = (ROOT / "infra/deploy/caddy/Caddyfile").read_text(encoding="utf-8")
        code = "\n".join(line for line in caddyfile.splitlines() if not line.lstrip().startswith("#"))
        auth_routes = code[code.index("(auth_routes) {"):code.index("{$DOMAIN} {")]
        self.assertRegex(auth_routes, r"handle /auth/\* \{\s*import compress\s*reverse_proxy \{\$WEB_UPSTREAM:web:8080\}")
        self.assertNotIn("auth:8085", code)
        nginx = (ROOT / "web/nginx.conf").read_text(encoding="utf-8")
        location = nginx[nginx.index("location /auth/ {"):]
        location = location[:location.index("\n  }")]
        self.assertRegex(location, r"limit_req zone=rozklad_auth ")
        self.assertRegex(location, r"limit_req zone=rozklad_auth_any ")
        self.assertRegex(nginx, r"limit_req_zone \$rozklad_auth_session_key zone=rozklad_auth:\S+ rate=\d+r/s;")
        self.assertRegex(nginx, r"limit_req_zone \$rozklad_auth_limit_key zone=rozklad_auth_any:\S+ rate=\d+r/s;")
        # the strict (session) bucket spares only paths that never create a session; the sign-in pages stay in it
        sessionless = re.search(r'"~\^1:/auth/\(([^"]+)\)" "";', nginx).group(1)
        for path in ("login", "oauth2/authorize", "oauth2/authorization/", "logout", "connect/logout"):
            with self.subTest(path=path):
                self.assertIsNone(re.match("(?:" + sessionless + ")", path))

    def test_hsts_covers_subdomains_without_preload(self):
        caddyfile = (ROOT / "infra/deploy/caddy/Caddyfile").read_text(encoding="utf-8")
        hsts = re.findall(r'^\s*>Strict-Transport-Security "([^"]+)"$', caddyfile, re.MULTILINE)
        self.assertEqual(["max-age=31536000; includeSubDomains"], hsts)

    def test_nginx_trusts_forwarding_headers_from_the_containers_only(self):
        # Caddy is a container of the compose network; the network gateway, through which published
        # ports are reached in development, must not be trusted (a browser would pick its own address)
        ipam = render(DEV)["networks"]["default"]["ipam"]["config"][0]
        nginx = (ROOT / "web/nginx.conf").read_text(encoding="utf-8")
        self.assertEqual([ipam["ip_range"]], re.findall(r"^set_real_ip_from (\S+);$", nginx, re.MULTILINE))
        geo = nginx[nginx.index("geo $realip_remote_addr $rozklad_via_edge {"):]
        self.assertEqual({ipam["ip_range"]}, set(re.findall(r"^\s+([0-9./]+) 1;$", geo[:geo.index("}")], re.MULTILINE)))


    def test_auth_trusts_forwarding_headers_from_the_web_container_only(self):
        # The web nginx is the only proxy in front of auth (Caddy sends /auth/* to it). Its fixed address lies
        # outside the ip_range the other containers get, so none of them (nor the network gateway) can pick
        # the client IP of auth's sign-in lockout with a forged X-Forwarded-For.
        for files, env_file in ((DEV, None), (PROD, PROD_ENV)):
            with self.subTest(files=files):
                config = render(files, env_file)
                ipam = config["networks"]["default"]["ipam"]["config"][0]
                web = ipaddress.ip_address(config["services"]["web"]["networks"]["default"]["ipv4_address"])
                self.assertIn(web, ipaddress.ip_network(ipam["subnet"]))
                self.assertNotIn(web, ipaddress.ip_network(ipam["ip_range"]))
                self.assertNotEqual(ipaddress.ip_address(ipam["gateway"]), web)
                self.assertEqual(f"{web}/32", config["services"]["auth"]["environment"]["AUTH_TRUSTED_PROXIES"])

class ProductionSecrets(unittest.TestCase):
    """Each container gets only the credentials it uses (rendered with .env.example, where every
    secret is the placeholder "change-me")."""

    @classmethod
    def setUpClass(cls):
        cls.services = render(PROD, PROD_ENV)["services"]

    def env(self, service):
        return self.services[service].get("environment") or {}

    def holders(self, key):
        return {name for name in self.services if self.env(name).get(key) == "change-me"}

    def test_broker_password_only_for_services_with_amqp(self):
        # importer has no AMQP client: a parser exploit there must not be able to publish bot events
        self.assertEqual({"core", "scheduler", "notification"}, self.holders("RABBIT_PASSWORD"))
        self.assertEqual("change-me", self.env("rabbitmq").get("RABBITMQ_DEFAULT_PASS"))

    def test_importer_has_no_broker_account_at_all(self):
        keys = set(self.env("importer"))
        self.assertNotIn("RABBIT_USER", keys)
        self.assertNotIn("RABBIT_PASSWORD", keys)

    def test_redis_password_only_for_services_with_a_redis_client(self):
        # scheduler, core and importer have no Redis client (the gateway's rate-limit buckets live there)
        self.assertEqual({"notification", "gateway"},
                         self.holders("SPRING_DATA_REDIS_PASSWORD"))

    def test_the_development_cli_client_is_off_and_needs_two_switches(self):
        # auth's ProdGuard refuses rozklad-cli on an https issuer unless AUTH_CLI_ALLOW_PROD is set too;
        # both must reach the container for the documented one-off run, and both default to off
        env = self.env("auth")
        self.assertEqual("false", env.get("AUTH_CLI_ENABLED"))
        self.assertEqual("false", env.get("AUTH_CLI_ALLOW_PROD"))

    def test_auth_runs_in_production_mode(self):
        # with AUTH_PRODUCTION an issuer that is not https stops auth at startup instead of skipping ProdGuard
        self.assertEqual("true", self.env("auth").get("AUTH_PRODUCTION"))
        self.assertTrue(self.env("auth").get("AUTH_ISSUER", "").startswith("https://"))
        self.assertNotIn("AUTH_PRODUCTION", render(DEV)["services"]["auth"].get("environment") or {})

    def test_google_classroom_settings_reach_auth_and_core(self):
        # the production file lists every variable: a value set only in deploy/.env must still reach the container
        services = render(PROD, PROD_ENV, GOOGLE_CLASSROOM_TOKEN_KEY="probe-key",
                          GOOGLE_CLASSROOM_TOKEN_KEY_PREVIOUS="probe-old", CLASSROOM_PROVIDER="domain",
                          CLASSROOM_DOMAIN="college.test", CLASSROOM_SA_KEY_FILE="/run/secrets/classroom-sa.json",
                          CLASSROOM_ADMIN_EMAIL="admin@college.test")["services"]
        auth = services["auth"].get("environment") or {}
        core = services["core"].get("environment") or {}
        self.assertEqual("probe-key", auth.get("GOOGLE_CLASSROOM_TOKEN_KEY"))
        self.assertEqual("probe-old", auth.get("GOOGLE_CLASSROOM_TOKEN_KEY_PREVIOUS"))
        self.assertEqual(("domain", "college.test", "/run/secrets/classroom-sa.json", "admin@college.test"),
                         tuple(core.get(k) for k in ("CLASSROOM_PROVIDER", "CLASSROOM_DOMAIN",
                                                     "CLASSROOM_SA_KEY_FILE", "CLASSROOM_ADMIN_EMAIL")))
        self.assertEqual("fake", self.env("core").get("CLASSROOM_PROVIDER"))
        self.assertNotIn("GOOGLE_CLASSROOM_TOKEN_KEY", self.env("core"))

    def test_edge_containers_hold_no_secrets(self):
        for name in ("caddy", "web"):
            self.assertNotIn("change-me", (self.env(name) or {}).values(), name)

    def test_broker_user_is_not_an_administrator(self):
        mounts = {v.get("target"): v.get("source", "") for v in self.services["rabbitmq"].get("volumes", [])}
        source = mounts.get("/etc/rabbitmq/conf.d/20-rozklad.conf", "")
        self.assertTrue(source.replace("\\", "/").endswith("infra/deploy/rabbitmq/20-rozklad.conf"), mounts)
        conf = (ROOT / "infra/deploy/rabbitmq/20-rozklad.conf").read_text(encoding="utf-8")
        self.assertIn("default_user_tags.administrator = false", conf)

    def test_broker_throttles_publishers_below_its_container_cap(self):
        # a relative watermark may be taken from the host's RAM: the broker would be OOM-killed first
        conf = (ROOT / "infra/deploy/rabbitmq/20-rozklad.conf").read_text(encoding="utf-8")
        match = re.search(r"(?m)^vm_memory_high_watermark\.absolute = (\d+)MiB$", conf)
        self.assertIsNotNone(match)
        self.assertEqual(512 * 1024 * 1024, int(self.services["rabbitmq"]["mem_limit"]))
        self.assertLessEqual(int(match.group(1)), 512 * 0.65)


class ProductionHardening(unittest.TestCase):
    """After code execution in one container the attacker keeps as little as possible: no new
    privileges through setuid binaries, no capabilities where none are needed, a bounded number of
    processes, and the edge containers cannot write their own filesystem."""

    JAVA = {"auth", "core", "scheduler", "importer", "notification", "gateway"}

    @classmethod
    def setUpClass(cls):
        cls.services = render(PROD, PROD_ENV)["services"]

    def test_no_new_privileges_and_a_process_limit_everywhere(self):
        for name, service in self.services.items():
            with self.subTest(service=name):
                self.assertIn("no-new-privileges:true", service.get("security_opt", []))
                self.assertTrue(0 < service.get("pids_limit", 0) <= 1024)

    def test_no_capabilities_for_the_java_services(self):
        # they run as the non-root user app on ports above 1024
        for name in self.JAVA:
            with self.subTest(service=name):
                self.assertEqual(["ALL"], self.services[name].get("cap_drop"))
                self.assertFalse(self.services[name].get("cap_add"))

    def test_edge_containers_keep_only_what_they_need_and_are_read_only(self):
        self.assertEqual(["ALL"], self.services["caddy"].get("cap_drop"))
        self.assertEqual(["NET_BIND_SERVICE"], self.services["caddy"].get("cap_add"))
        self.assertEqual(["ALL"], self.services["web"].get("cap_drop"))
        # nginx-unprivileged runs as the user nginx on :8080 and needs no capability
        self.assertFalse(self.services["web"].get("cap_add"))
        for name in ("caddy", "web"):
            with self.subTest(service=name):
                self.assertTrue(self.services[name].get("read_only"))

    def test_background_work_cannot_starve_the_database_and_the_entry_points(self):
        def weight(name):
            return self.services[name].get("cpu_shares", 1024)
        for heavy in ("scheduler", "importer", "notification"):
            for vital in ("postgres", "gateway", "auth", "caddy"):
                with self.subTest(heavy=heavy, vital=vital):
                    self.assertLess(weight(heavy), weight(vital))

    def test_a_flood_of_sign_ins_takes_at_most_one_cpu(self):
        # BCrypt checks and new sessions of anonymous clients; Docker refuses more CPUs than the host has,
        # so the default must fit a one-CPU VPS too
        self.assertTrue(0 < float(self.services["auth"].get("cpus", 0)) <= 1, self.services["auth"].get("cpus"))

    def test_java_services_get_minutes_to_become_ready(self):
        # six JVMs starting at once on a burstable 2-vCPU VM: `up --wait` must not give up on a slow start
        for name in self.JAVA:
            with self.subTest(service=name):
                healthcheck = self.services[name].get("healthcheck") or {}
                self.assertTrue(healthcheck.get("test"), "the check of the base file stays")
                self.assertEqual("5m0s", healthcheck.get("start_period"))

    def test_the_solver_heap_fits_real_size_solves(self):
        self.assertIn("-Xmx512m", self.services["scheduler"]["environment"]["JAVA_TOOL_OPTIONS"])

    def test_document_conversion_leaves_no_zombies(self):
        # LibreOffice forks helpers it never waits for; an init process reaps them before pids_limit is reached
        self.assertTrue(self.services["notification"].get("init"))


class Images(unittest.TestCase):
    """Base images that keep getting security fixes, and no tools an image does not use."""

    def dockerfile(self, path):
        return (ROOT / path).read_text(encoding="utf-8")

    def test_web_runs_on_a_stable_nginx_branch(self):
        # A mainline tag such as 1.29 is frozen once the next mainline starts; the stable branch
        # (even minor version) gets fixes for a year, and Dependabot proposes the next one.
        # nginx-unprivileged: the same nginx without root (master and workers as the user nginx, port 8080)
        match = re.search(r"^FROM nginxinc/nginx-unprivileged:1\.(\d+)-alpine\b", self.dockerfile("web/Dockerfile"),
                          re.MULTILINE)
        self.assertIsNotNone(match)
        self.assertEqual(0, int(match.group(1)) % 2, "nginx 1.%s is a mainline branch" % match.group(1))

    def test_importer_ships_no_libreoffice(self):
        # importer reads DOC with Apache POI and never starts soffice; notification still needs it
        importer = self.dockerfile("services/importer/Dockerfile")
        self.assertNotIn("libreoffice", importer)
        self.assertNotIn("SOFFICE_PATH", importer)
        self.assertIn("libreoffice", self.dockerfile("services/notification/Dockerfile"))

    def test_java_services_run_as_a_non_root_user(self):
        for service in ("auth", "core", "scheduler", "importer", "notification", "gateway"):
            with self.subTest(service=service):
                users = re.findall(r"^USER (\S+)", self.dockerfile(f"services/{service}/Dockerfile"), re.MULTILINE)
                self.assertEqual("app", users[-1] if users else None)


class Workflows(unittest.TestCase):
    """The repository is public and main deploys itself: third-party code in the pipeline is pinned,
    dependencies are watched, and images are rebuilt on fresh base images even without a push."""

    def text(self, path):
        return (ROOT / path).read_text(encoding="utf-8")

    def test_third_party_actions_are_pinned_to_a_commit(self):
        # a moved tag of an action with packages:write would run in the image build; GitHub's own
        # actions/* are trusted like the runner itself
        for workflow in sorted((ROOT / ".github/workflows").glob("*.yml")):
            for ref in re.findall(r"^\s*-?\s*uses:\s*([^\s#]+)", workflow.read_text(encoding="utf-8"), re.MULTILINE):
                if ref.startswith(("actions/", "./")):
                    continue
                with self.subTest(workflow=workflow.name, uses=ref):
                    self.assertRegex(ref, r"@[0-9a-f]{40}$")

    def test_dependabot_watches_every_ecosystem(self):
        config = self.text(".github/dependabot.yml")
        for ecosystem in ("github-actions", "maven", "npm", "docker", "docker-compose"):
            with self.subTest(ecosystem=ecosystem):
                self.assertRegex(config, r'package-ecosystem:\s*"%s"' % re.escape(ecosystem))
        # a PostgreSQL major version cannot read the data volume of the previous one
        self.assertRegex(config, r'dependency-name:\s*"postgres"[^-]*?update-types:\s*\["version-update:semver-major"\]')

    def test_deploy_secrets_are_read_only_by_the_production_environment_job(self):
        # Environment secrets of "production" (deployment branch main) are out of reach for a workflow
        # pushed to another branch; that works only if no other job needs them.
        text = self.text(".github/workflows/deploy.yml")
        jobs = re.split(r"(?m)^  (?=[a-z][a-z0-9_-]*:\s*$)", text.split("\njobs:\n", 1)[1])
        readers = {job.split(":", 1)[0]: job for job in jobs if "secrets.VPS_" in job}
        self.assertEqual({"deploy"}, set(readers))
        self.assertRegex(readers["deploy"], r"(?m)^    environment:\s*\n\s+name: production$")

    def test_images_are_rebuilt_on_a_schedule(self):
        self.assertRegex(self.text(".github/workflows/deploy.yml"), r"(?m)^\s+schedule:\s*\n\s+- cron:")

    def test_the_scheduled_run_starts_a_run_on_main(self):
        # GitHub runs a schedule on the default branch (develop), which is never deployed
        text = self.text(".github/workflows/deploy.yml")
        chunks = re.split(r"(?m)^  (?=[a-z][a-z0-9_-]*:\s*$)", text.split("\njobs:\n", 1)[1])
        jobs = {chunk.split(":", 1)[0]: chunk for chunk in chunks if ":" in chunk}
        weekly = [job for job in jobs.values() if "gh workflow run deploy.yml --ref main" in job]
        self.assertEqual(1, len(weekly))
        self.assertIn("if: github.event_name == 'schedule'", weekly[0])
        self.assertRegex(weekly[0], r"(?m)^      actions: write$")
        for name in ("ci", "config"):
            with self.subTest(job=name):
                self.assertIn("if: github.event_name != 'schedule'", jobs[name])


if __name__ == "__main__":
    unittest.main(verbosity=2)
