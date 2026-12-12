# Service `auth` (sign-in)

The college's own OIDC provider: Spring Authorization Server (Spring Security 7) in `services/auth`, with a
Ukrainian sign-in page on the site's own origin. It owns accounts, passwords, Google bindings, sign-in
sessions, OAuth clients, the token signing key and lockout. `core.identity` keeps invites, password links,
the teacher ↔ account link and the rules of access grants («Доступи»), and calls `auth` through its internal
API (`docs/modules/identity.md`).

## Where it runs

| | Development | Server |
|---|---|---|
| Issuer (`AUTH_ISSUER`) | `http://localhost:8088/auth` (nginx of the `web` container) | `https://<DOMAIN>/auth` (Caddy) |
| Process | port 8085, context path `/auth`; actuator on 8086 (health only, never proxied) | same, not published |
| Database | `auth` in the shared PostgreSQL (Flyway `V1_0xx` accounts, `V1_1xx` OAuth, sessions and later changes) | same |
| JWKS / token URI for the services | `http://auth:8085/auth/oauth2/jwks`, `…/oauth2/token` | same |

The proxies pass `/auth/**` unchanged and close `/auth/internal/**` (404). `auth` builds its redirects from
`X-Forwarded-*` (`server.forward-headers-strategy=native`). Discovery:
`<issuer>/.well-known/openid-configuration`.

## Clients

| Client | Type | Use |
|---|---|---|
| `rozklad-web` | public, code + PKCE S256 | the SPA; redirect URIs `<origin>/login/callback` and `<origin>/login/silent.html`, post-logout `<origin>/` for every origin of `AUTH_WEB_ORIGINS` |
| `rozklad-cli` | public, code + PKCE, loopback redirect `http://127.0.0.1:<port>/cli-callback` | `scripts/rozklad_auth.py` and `web/e2e-real`; exists only with `AUTH_CLI_ENABLED=true` (development; with an https issuer also `AUTH_CLI_ALLOW_PROD=true`, see the guards) |
| `rozklad-notification`, `rozklad-importer` | `client_credentials` | service tokens with the roles `SERVICE` + `SERVICE_NOTIFICATION` / `SERVICE_IMPORTER` (core checks the own one) |
| `rozklad-core` | `client_credentials`, scope `accounts.manage` | the internal accounts API |

Clients are written to the database at every start from `app.auth.*` (`RegisteredClientSynchronizer`); a
service client with an empty secret is not registered, and a client that left the configuration is removed.
There is no password grant and no refresh token for the SPA.

Service clients authenticate only with `client_secret_basic`: a secret in the body is refused before any hash
is checked. Their secrets are stored with BCrypt cost 4 (`ClientSecrets`), not the cost 12 of passwords: the
token, introspection and revocation endpoints are public and check a presented secret first, so a wrong
secret must cost about a millisecond of CPU, not a quarter of a second. That is safe because the secrets are
random and at least 32 characters long in production (`gen-secrets.sh`, `ProdGuard`); the provider never
re-encodes a stored hash, and the synchroniser rewrites older cost-12 rows at the next start.

## Tokens

- **Access token** (JWT, RS256, `kid` of the signing key): `iss`, `sub` = account id (UUID; for services the
  client id), `aud` = `[<client>, rozklad-api]`, `roles` (flat list: `ADMIN`, `TEACHER`, `SERVICE`, `SERVICE_NOTIFICATION`, `SERVICE_IMPORTER`),
  `preferred_username` (username, else e-mail; services: `service-account-<client>`), `scope`. Lifetimes:
  SPA 15 min in development, 5 min on the server (`AUTH_ACCESS_TOKEN_TTL`); services 5 min.
- **ID token:** `sub`, `preferred_username`, `name`, `email`, `sid`; no roles.
- Roles are read from the database at every issuance, so a role change or a revocation applies within one
  access-token lifetime; a disabled account gets `invalid_grant`.
- Resource servers (core, importer, notification, scheduler) check `exp`/`nbf`, `iss` = `AUTH_ISSUER` and
  `aud` ∋ `AUTH_AUDIENCE` (`rozklad-api`), and map `roles` to `ROLE_<NAME>` (`TokenRoles`). They cache the
  JWKS for 5 minutes and fetch it again when a token carries an unknown `kid`, at most twice per 30 s
  (`JwksDecoder`, Nimbus rate limit); a token refused by the limit is a 401, so forged tokens with random
  `kid`s cannot flood `auth`.
- **Renewal.** The SPA renews in a hidden iframe (`/login/silent.html`, `prompt=none`) while the sign-in
  session lives; without it `auth` answers `login_required` and the SPA goes to the sign-in page.

## Sign-in

- **Password.** `/auth/login` (Thymeleaf, `lang="uk"`, no inline scripts, CSP with `form-action` limited to
  the redirect origins). Its scripts (`static/ui`) are linked by a content hash (`/auth/ui/theme-<md5>.js`) and
  cached for a year; the page itself is `no-store`. BCrypt cost 12; one generic error for every failure; the account state is checked
  after the password, so a disabled account is revealed only to someone who knows its password.
- **Policy** (`PasswordPolicy`): at least `AUTH_PASSWORD_MIN_LENGTH` (8) characters, at most 64 characters
  and 72 UTF-8 bytes; at least one letter (any script, Cyrillic too), one digit and one symbol (a character that
  is neither a letter, a digit, a space nor a control character: `-`, `!`, `_`, `№`, an emoji); it must not contain the username or the local part of the e-mail (names of 4 or more
  characters; a shorter one only as the whole password), must not be in the bundled list of common passwords, and
  its letters must not spell only a word of the college or the site (rozklad, vtfk, коледж, Вінниця, пароль…)
  or the letters of a common password of 4+ letters (`Qwerty2026!`, `Sunshine-1`, `Йцукен_7` are `too-common`).
  Refusal reasons: `too-short`, `too-long`, `missing-letter`, `missing-digit`, `missing-symbol`,
  `same-as-username`, `same-as-email`, `too-common` (checked in this order). The policy applies only when a
  password is set (internal API, self-service, the bootstrap admin when it is applied, a demo teacher created or
  given a new value): stored passwords keep working at sign-in, and an `.env` value the account already has (a
  demo teacher) or that is not applied (the bootstrap with a usable admin and no force) does not stop the start.
- **Lockout** (`LoginThrottleFilter`, `LockoutPolicy`): per identifier and network (default 10 failures in
  12 h, 5 on the server); a throttle for a network that tries many identifiers (20 in 15 min); after 50
  failures of one identifier in 24 h from all networks a global gate (`login_gate`) lets one password check
  through per 2 s (longer as failures grow, at most 15 min) and refuses the rest without BCrypt, parallel
  requests included. A browser that already signed in as the identifier carries a device cookie
  (`RZ_DEVICE`, on the server `__Secure-RZ_DEVICE`; `HttpOnly`, `SameSite=Strict`, path `/auth/login`,
  90 days from the last sign-in with it, table `login_device`): its attempts have their own lockout key and skip the network throttle and
  the gate, so a student spraying from the college NAT cannot lock teachers out. Every attempt is in
  `login_attempt`. The identifier is normalised once (`SignInIdentifier`: trimmed like the form login, so every
  character up to U+0020 goes, then lower case) for the account lookup and for every lockout key, so no spelling
  reaches an account with fresh counters; an identifier no account can have (blank, longer than 254
  characters, a control character inside) fails as `BAD_CREDENTIALS` without BCrypt, and e-mails with control
  characters are refused when an account is saved. The client IP comes from `X-Forwarded-For` only from
  `AUTH_TRUSTED_PROXIES` (loopback by default; in compose the fixed address 172.29.2.2 of the web container, whose nginx is the only proxy in front of auth).
  The username and the e-mail of one account share one budget (the per-identifier counts and the gate are
  per account once the identifier names one). On a network of `AUTH_LOCKOUT_SHARED_NETWORKS` (the college NAT)
  the key is the pre-login browser session instead of the network (column `browser_hash`), and the
  per-network throttle does not count there. Refusals (LOCKED, THROTTLED) of one key are journalled at most once
  a minute, and the statistics read partial indexes of failures and successes only (V1_105), so a flood of
  refusals costs neither rows nor slower checks. At most `AUTH_PASSWORD_CHECK_CONCURRENCY` (4) BCrypt checks run
  at once (`BoundedPasswordEncoder`); a request that waits more than 5 s is sent back to the form with
  «спробуйте пізніше» and is not counted as a failure. Every SQL statement of auth stops after
  `AUTH_DB_STATEMENT_TIMEOUT` (5 s).
- **Google** (`docs/GOOGLE_SIGNIN.md`): only verified addresses that have access in «Доступи»; an address on
  the college domain must come with the matching `hd`; a binding is kept by Google's `sub`. A refusal shows
  «Цієї адреси немає у списку доступу. Зверніться до навчальної частини.» Development uses a mock provider
  (`scripts/dev-stack.sh up --google-mock`). **Students** (diploma): with a configured domain a STUDENT account signs
  in only with an address on it **and** a matching `hd`; consumer accounts never (whatever
  `AUTH_GOOGLE_ALLOW_CONSUMER_ACCOUNTS` says), also for an existing binding (`GoogleAllowlist.studentAllowed`, outcome
  `DOMAIN_MISMATCH`, the same message). Without a configured domain (the local mock) there is no extra rule.
- **Sessions** are Spring Session JDBC (cookie `RZ_AUTH`, on the server `__Secure-RZ_AUTH`, path `/auth`,
  `HttpOnly`, `SameSite=Lax`): idle 8 h / absolute 24 h in development, 1 h / 10 h on the server. A deploy
  does not sign anybody out. Logout (`/auth/connect/logout`) ends the session and deletes the authorization
  of the presented ID token.

## Accounts

- `account` (id = `sub`, username and e-mail unique in lower case, display name, BCrypt hash or none,
  `enabled`, `disabled_reason` `REVOKED`/`DEMO_OFF`, `demo`), `account_role`, `federated_identity`.
- **Roles** (`Roles`): `ADMIN`, `TEACHER`, `STUDENT` (diploma, `V1_200__account_role_student`); `STAFF` = ADMIN +
  TEACHER, `ALL` = the three. STUDENT never sits next to a staff role: `AccountAdministration` answers 409
  `role-combination-forbidden` (a patch locks the account row first), and the trigger `trg_account_role_combination`
  (`ck_account_role_combination` in the message) refuses it on INSERT and UPDATE of `account_role`; a refusal of a
  parallel change maps to the same 409. A student has no password (DEC-07): a password on create, a password link, or
  turning a staff account that has a password into a student → 422 `student-google-only`. `BootstrapAdmin` refuses to
  repair a STUDENT account as the admin.
- **Revocation is sticky:** a revoked account comes back only through «Повернути доступ»
  (`POST …/enable` with `clearRevocation=true`); invites and password links never enable it. Revoke deletes
  the account's sessions and authorizations; so does a new password (`PUT …/password`, the bootstrap repair).
- **Usable admin:** an enabled ADMIN with a password or a Google binding. A change that would leave no usable
  admin is refused (`last-admin`).
- **Internal API** (`/auth/internal/accounts`, only a token with `sub=rozklad-core` and scope
  `accounts.manage`): `GET /{id}`, `GET ?username=|email=|ids=|q=&role=&excludeRole=&enabled=` (search, pages; `ids`
  combines with `role`/`excludeRole`; an unknown role → 400 `validation`), `PUT /{id}` (idempotent create with the id core
  chose), `POST /batch` (diploma: 1..200 items `{id, username?, email?, displayName, roles, password?, enabled?}`, each in
  its own transaction, `200 {results:[{id, outcome: CREATED|EXISTING|REFUSED, account?, problem?}]}` in request order;
  `EXISTING` changes nothing; empty, over 200, an item without `id` or a repeated id → 400 for the whole batch, nothing
  written; about 5 statements per item), `PATCH /{id}`, `PUT /{id}/password`, `POST /{id}/revoke`, `POST /{id}/enable`,
  `DELETE /{id}/federated/google`, `DELETE /{id}`. Errors are RFC 9457 problems with stable types
  (`username-taken`, `email-taken`, `last-admin`, `account-revoked`, `password-rejected` with `reason`,
  `role-combination-forbidden` 409, `student-google-only` 422) and the same `code` as a property.
  `X-Actor` names the admin for the audit columns.
- **Own password** (`selfservice`, CONTRACTS §0.1): `GET/POST /auth/api/account/password`, filter chain 2 beside the
  internal API (stateless bearer of this service, only people with `ADMIN`/`TEACHER`, no CSRF; CORS with credentials
  for `AUTH_CORS_ORIGINS` only). A token with only STUDENT gets `403 application/problem+json` `student-google-only`
  with a Ukrainian detail; service tokens keep the plain 403. The SPA calls it from «Змінити пароль» in the account menu. The current password is
  checked like a sign-in: recorded in `login_attempt` as `PASSWORD_CHANGE` under the account's identifier and network,
  counted in the per-identifier lockout and the global gate (not the network throttle). The new one passes
  `PasswordPolicy` and must differ from the current one. Afterwards the account's other sessions end; the session of
  the request (its cookie comes along) stays (the chain turns session-fixation rotation off: a bearer request never
  authenticates the sign-in session, and a rotated id would not match the stored one, so this session would end too), and OAuth2 authorizations are kept (no refresh tokens; logout keeps
  working everywhere). Shared demo accounts get `demo-account`.
- **First own password** of a Google-only account (`POST /auth/api/account/initial-password`, «Встановити пароль» in
  the menu): a token alone is never enough. The request's sign-in session must still be signed in as the token's
  account and have finished a Google sign-in of that account at most 10 minutes ago (`session.GoogleSignInMark`: the
  attributes `auth.googleAuthenticatedAt` / `auth.googleAccountId` that `GoogleLoginHandlers` writes, a password
  sign-in clears and a success uses up); otherwise 403 `reauth-required`. The SPA gets such a session with
  `/auth/oauth2/authorization/google?reauth_return=<its page>?password=set` (`google.GoogleReauth`: `prompt=select_account`,
  `max_age=0`, the return address kept in the stored authorization request and honoured only by its own callback,
  SPA origins only; the callback rotates the session id, so the SPA renews its tokens silently on return, otherwise
  its old ID token's `sid` would not match and logout would be refused). Attempts are `PASSWORD_SET` in `login_attempt` and count in the lockout; `PasswordPolicy`
  applies; other sessions end as for a change. The old endpoint still answers `password-not-set` for such accounts.
- **Request id.** `config.RequestIdFilter` (before Spring Security) keeps a safe `X-Request-Id` (core
  forwards the one of the admin's request), otherwise generates one, puts it into the MDC as `requestId`
  (console pattern `[%X{requestId:-}]`) and echoes it in the response.

## Seeds and the first admin

| What | When | Accounts |
|---|---|---|
| `DemoSeed` | development only (`AUTH_DEMO_SEED=true`, http issuer) | `admin`, `krentsin`, `nepyivoda` with the fixed ids `a0000000-0000-4000-8000-000000000001/2/3`, and the students `student1..3` (STUDENT, ids `a0000000-0000-4000-8000-000000000101/102/103`, e-mails `student{n}@demo.rozklad.local`, «Демо-студент N»), with the passwords of `infra/dev/demo-users.env` (which also lists `STUDENT{n}_ID`/`_USERNAME` for `seed-diploma`); missing rows are added, existing rows are not touched |
| `ServerDemoAccounts` | https issuer, every start | `krentsin`, `nepyivoda` (TEACHER, `demo=true`; never the students) with `DEMO_TEACHER_PASSWORD`; empty password = they are disabled with `DEMO_OFF` and signed out; a revoked or non-demo account is left alone |
| `BootstrapAdmin` | every start, only while no usable admin exists | `AUTH_BOOTSTRAP_ADMIN_USERNAME`/`_EMAIL` + `AUTH_BOOTSTRAP_ADMIN_PASSWORD`: creates the admin or repairs the matching account; `AUTH_BOOTSTRAP_FORCE=true` repairs it even when other admins exist |

The readiness group includes `adminCredential`: `auth` is not ready until a usable admin exists.

## Signing key

`AUTH_SIGNING_KEY_FILE` (PKCS#8 PEM, RSA 2048) with `AUTH_SIGNING_KEY_ID` as `kid`. Without a file and with an
http issuer, a key is generated in memory at every start (development; the services refetch the JWKS by the
new `kid`). An optional previous public key (`AUTH_PREVIOUS_PUBLIC_KEY_FILE`, `AUTH_PREVIOUS_KEY_ID`) is
published during a rotation. Server runbook: `docs/DEPLOY.md`.

## Production guards (`ProdGuard`)

With an https issuer `auth` refuses to start when: there is no signing key file; the session cookie is not
`Secure`; `PUBLIC_WEB_URL`, a web origin or a CORS origin is http or localhost; the development demo seed or
the Google mock is on; Google endpoints are overridden; Google is on without a hosted domain; a client secret
is a known development value; a service client secret is shorter than 32 characters; `rozklad-cli` is on
(`AUTH_CLI_ENABLED=true`) without the explicit `AUTH_CLI_ALLOW_PROD=true`. With both set, `auth` starts and
logs a warning at every start: it is for a one-off run only, and both go back to `false` afterwards.

The guards key on the issuer, so an http issuer would switch them all off. The production compose file
therefore also sets `AUTH_PRODUCTION=true` (`app.auth.production`): with it, an issuer that is not a public
https address (http, or the development LAN mode) stops the start. Development and the tests leave it unset.

## Tests

Unit: `PasswordPolicyTest`, `LockoutPolicyTest`, `BoundedPasswordEncoderTest`, `LoginOutcomeHandlersTest`, `TokenClaimsCustomizerTest`, `SigningKeyLoaderTest`,
`CspHeaderTest`, `ProdGuardTest`, `ClientRegistrationsTest`, `ClientSecretsTest`, `SilentAuthorizeRequestTest`,
`GoogleUnitsTest`, `LoginUnitsTest`, `LoginThrottleFilterTest`, `OwnPasswordServiceTest`, `OwnAccountControllerTest` (web slice), `RequestIdFilterTest`, `ArchitectureTest`.
ITs (Testcontainers PostgreSQL, real HTTP): `DiscoveryIT`, `AuthorizationCodeFlowIT`, `PasswordLoginIT`,
`LockoutIT`, `LoginAttemptsIT` (query plans, refusal journal, statement timeout), `ClientCredentialsIT`, `JdbcAuthorizationRoundTripIT`, `LogoutIT`, `SessionIT`, `LoginPageIT`,
`GoogleLoginIT` (in-process mock provider), `InternalAccountsApiIT`, `LastAdminIT`, `AccountSchemaIT`,
`ServerDemoAccountsIT`, `BootstrapAdminIT`, `ForwardedForIT`, `OwnPasswordIT`, `OwnInitialPasswordIT` (Google mock: fresh, stale and foreign sessions). The resource servers have `TokenIssuerTest` (unknown `kid`, wrong issuer, missing
audience). `web/e2e-real/auth.spec.ts` and `google.spec.ts` drive the real page.

## Wave 1: first sign-in by claim code

`V1_203__claim_ticket` adds `claim_ticket` (code hash, prepared account, student hint, group code, optional e-mail
domain, expiry, state) and widens `login_attempt` with method `CLAIM` and outcomes `CLAIM_STARTED`, `CLAIM_INVALID`,
`CLAIM_CONFLICT`. Core opens tickets through `/auth/internal/accounts/claim-tickets` (`rozklad-core`, scope
`accounts.manage`; idempotent by id and hash; opening one revokes the account's other open tickets). The browser API
`/auth/claim/**` has its own anonymous filter chain: `POST /auth/claim/start {code}` checks the `Origin`, throttles per
network prefix and globally (`app.auth.claims.*`), and keeps the ticket in the sign-in session for 30 min; `GET
/auth/login` then goes straight to Google. The Google allowlist has a claim branch: the e-mail must be verified and in
the student domain; a free Google `sub` is bound to the prepared account (created as a STUDENT without a password if it
does not exist yet) and the ticket is used in the same transaction. Refusals land on `/login?error=claim_invalid|
claim_conflict|claim_domain`. The code is never logged (`ClaimFlowIT` captures the log). Inside Telegram, Instagram or
Facebook the web `/login` and `/claim` pages first offer to open the system browser, because Google refuses embedded
views.

## Wave 2: account photos and own sessions (P-02, P-05)

**Photos.** After a successful Google sign-in `AvatarService.refreshFromGoogle` takes the ID token `picture` claim and
fetches it best effort (it never fails a sign-in): `AvatarFetcher` goes anonymously over https to
`googleusercontent.com` and its subdomains only, without redirects, with one 2 s deadline and a 512 KB limit checked on
`Content-Length` and on the bytes received; it asks for the 256 px size, and Google's default silhouette counts as no
photo. `AvatarImages` re-draws the picture as a centred square JPEG of at most 256 px (never upscaled), so EXIF, ICC,
comments and appended bytes are gone; images over 4096 px are refused before decoding. Stored in `account_avatar`
(`V1_201`: image, source hash, hidden, version); the same picture URL is not fetched twice.

The photo is served at `GET /auth/avatars/{accountId}?v=<version>&sig=<HMAC-SHA256 of "id:version">` by its own
stateless permitAll chain, `private, max-age=86400`; every refusal (bad signature, hidden, no photo) is the same empty
404. `AvatarSigner` accepts `AVATAR_URL_KEY` and `AVATAR_URL_KEY_PREVIOUS`. Without a key an http issuer (dev, stand)
signs with the shared dev key that core also uses, and an https issuer has no photos; `AvatarGuard` refuses the dev key
or a key shorter than 32 characters with an https issuer. Core signs the same URLs through `identity.AvatarUrls`
(versions from `/internal/accounts`, which now returns `avatarVersion` and `avatarHidden`).

Own endpoints: `GET /api/account/avatar`, `PUT /api/account/avatar/visibility {hidden, version}` (locks on the avatar
version, not `account.version`, so an admin's edit of the account cannot make the switch fail with 409),
`DELETE /api/account/avatar`.

**Sessions.** The sessions are the Spring Session browser sessions. `V1_202__authorization_meta` keeps per session a
random public id, the sign-in method, browser, OS and the network (/24 or /64), never the raw User-Agent or the full
address; `SignInSessionCleanup` removes old rows hourly. `GET /api/account/sessions` (current first, plus
`accessTokenTtlSeconds`), `DELETE /api/account/sessions/{id}` (404 for an unknown or foreign id, 409 for the current
one), `POST /api/account/sessions/revoke-others` (keeps the caller), `GET /api/account/sign-ins` (30 days, failures
included). Ending a session stops its silent renewal; an access token it already has works until it expires
(15 min). The current session is recognised by the `/auth` cookie, so the web sends `credentials: 'include'`.

**Access split of `/api/**`.** The password endpoints stay staff-only (a student gets 403 `student-google-only`);
photos, sessions and sign-ins are open to every person (ADMIN, TEACHER, STUDENT); service tokens get 403.

`DemoAvatars` gives `krentsin`, `nepyivoda`, `student1` and `student2` generated synthetic photos when the demo seed is
on and the issuer is http (only if the account never had a photo row). Tests: `AvatarFetcherTest`, `AvatarImagesTest`,
`AvatarSignerTest`, `AvatarGuardTest`, `AvatarFlowIT` (mock Google plus a local picture server), `OwnSessionsIT`.

## Wave 3: Google Classroom grant (I-02)

`google/classroom/` keeps one grant per staff account (`V1_204__google_classroom_grant`: Google `sub`, e-mail,
hosted domain, scopes, key id, sealed refresh token, `broken_at`, `version`). `GrantCipher` seals the refresh token with
AES-256-GCM, a random nonce and the account id as associated data (a token copied to another row does not open); key
`app.auth.google.classroom.token-key` (`GOOGLE_CLASSROOM_TOKEN_KEY`, base64 of 32 bytes) with a previous key for
rotation. With no key a development key is used under an http issuer, and the feature is off under an https issuer;
the development key or a malformed key with https stops the start.

`ClassroomGrants` asks an incremental consent for `openid email classroom.courses classroom.rosters` (offline,
`include_granted_scopes`, `prompt=consent`, PKCE S256, nonce, `hd` = the college domain, `login_hint`). The callback
`GET /auth/google/classroom/callback` checks the state bound to the browser's own sign-in session (one use, 10 min), the
ID token (signature, issuer, audience, expiry, nonce), a hosted domain equal to the configured one (personal Gmail →
`consumer`), a verified e-mail, both Classroom scopes and a refresh token, then redirects to the SPA with
`?classroom=connected|denied|consumer|domain|scopes|expired|unavailable|failed`. Refused tokens are revoked unless the
same Google account already holds a working grant. `GoogleOAuthClient` is plain REST (exchange, refresh, revocation);
`invalid_grant` marks the grant broken (`RECONNECT`). Tokens never reach logs, messages or `toString()`.

Own endpoints (TEACHER, ADMIN): `GET|DELETE /api/account/google-classroom`, `POST /api/account/google-classroom/start`.
For core only: `POST /internal/google/classroom-token {accountId}` → `{accessToken, expiresAt}` (own chain: `sub =
rozklad-core` and `SERVICE_CORE`; shared fixtures `testdata/contracts/auth/classroom-token*.json`). Access tokens are
cached per account until 60 s before expiry. `SignInSessions.revokeOthers` publishes `OtherSessionsRevoked`, and
`ClassroomGrants` then deletes and revokes the caller's grant (a failure is logged, the sign-out answer stays). The mock OIDC server answers the consent with its login page
and always issues refresh tokens. Setup of the real Google: `docs/GOOGLE_SIGNIN.md` «Google Classroom». Tests:
`GrantCipherTest`, `ClassroomGrantIT`.

