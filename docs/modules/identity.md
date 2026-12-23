# Module `identity` (core)

Current user, teacher ↔ account link, registration by invite, internal teacher lookup. Accounts live in the
sign-in service `services/auth`; core manages them through its internal accounts API.

## API for other modules (base package `ua.vtc.rozklad.core.identity`)

`CurrentUserService`: `require()` (401 when anonymous), `find()`, `profile()` (`UserProfile {userId,
username, roles, teacher?}`), `currentTeacher()`, `requireTeacherId()` (403 «Ваш обліковий запис не
прив'язано до викладача» when the account has no teacher) — use it for ownership checks.

## Endpoints

**Every change of access asks `auth` about the caller first** (`ActingAdmin`): the changes of `/api/admin/access`,
`POST /api/admin/invites`, `PUT` and `DELETE /api/admin/teachers/{id}/account`. An access token outlives a revocation or
a lost role by some minutes, and with it an admin could restore himself or make another admin. The caller's account is
read by its id (one call); gone, disabled or no longer ADMIN → 403 `forbidden` «Ваш доступ змінено, тому виконати цю дію
не можна. Увійдіть ще раз.», `auth` down → 503. Reads are not checked.

| Endpoint | Notes |
|---|---|
| `GET /api/me` (TEACHER, ADMIN, DISPATCHER) | `{userId, username, roles, teacher:{id, shortName, displayName}?}` |
| `POST /api/admin/invites {teacherId, email?}` | 201 `{id, token, url, expiresAt, teacher, email}` — the token is shown once. `email` (optional, ≤ 254, an address): the teacher's address for letters, set at once (see «E-mail of an account» below); `email` in the answer is the address his account has now, `null` when none was given. Errors besides the old ones: 400 `errors[email]`, 409 `EMAIL_TAKEN` / `EMAIL_FROM_GOOGLE`, 422 `INVITE_NOT_FOR_ADMIN` (the teacher's account has the role ADMIN or DISPATCHER), 503 sign-in service down |
| `/api/admin/access` | «Доступи» (`GET` for ADMIN and DISPATCHER, every change ADMIN only): `GET ?q&role&status`, `POST` (grant), `PATCH /{id}`, `POST /{id}/revoke`, `/{id}/restore`, `/{id}/password-link`, `DELETE /{id}/google`; shapes in CONTRACTS. Revoking the account of a teacher also publishes `teacher.access-revoked`: notification unlinks his Telegram chat |
| `PATCH /api/admin/access/{accountId} {roles?, displayName?, teacherId?, email?}` | «Доступи»; `email` (optional) sets the address (it cannot be cleared: blank → 400 `errors[email]`); 409 `EMAIL_TAKEN` / `EMAIL_FROM_GOOGLE` as below. The address is checked before anything else changes |
| `GET /api/admin/invites?teacherId=` | `[{id, teacher, status: ACTIVE\|USED\|EXPIRED\|REVOKED, expiresAt, usedAt, revokedAt, createdAt, createdBy}]` |
| `GET /api/public/invites/{token}` | `{valid, status, teacherName, expiresAt, kind: INVITE\|PASSWORD, username?, email?}`; also used by password links (`/password/{token}`); 404 for an unknown token |
| `POST /api/public/invites/{token}/accept {username?, password}` | 201 `{username}`; `username` is optional for an account with an e-mail; 400 validation (password 8–64 characters; `auth` may refuse it with a reason, shown in Ukrainian); 404; 409 username taken; 410 used/expired/revoked invite, or a revoked account («Доступ відкликано…», `inviteStatus: REVOKED`); 422 `TEACHER_HAS_ACCOUNT` (an invite for an account that already signs in), `INVITE_NOT_FOR_DEMO`, `INVITE_NOT_FOR_ADMIN` (a teacher invite never changes an account with the role ADMIN or DISPATCHER) or `TEACHER_INACTIVE` (the teacher was marked inactive after the invite was sent); 503 sign-in service unavailable |
| `GET /api/internal/teachers/{id}` (SERVICE) | teacher with `accountId`, `linked`, cycle commission |
| `GET /api/internal/mail-recipients?teacherId\|accountId\|role=ADMIN\|DISPATCHER` (SERVICE_NOTIFICATION) | e-mail recipients for notification's mail channel (`MailRecipientService`): `[{accountId, teacherId?, displayName, username?, email?, googleLinked, roles, enabled, revoked, demo}]` read from `auth` through `IdentityProvider` (`findUser`, `listUsers` filtered by the role, `withRole`) plus `teacher.account_id`. Exactly one parameter (400 otherwise; only the office roles `role=ADMIN` and `role=DISPATCHER`, so all teachers' addresses are never listed at once). Facts only, no filtering: the channel decides which addresses are verified. Nobody to write to → `[]`; 503 sign-in service down. Nothing is cached in core (notification caches only the office lists, for 5 minutes) |
| `GET /api/admin/teachers/{id}/account` | `{teacherId, teacherName, linked, userId, username, enabled}` (`username` is the username or, for an access grant by e-mail, the e-mail; null when `auth` lost the account) |
| `PUT /api/admin/teachers/{id}/account {username}` | links an **existing** account by username or e-mail (`TeacherAccountService`): grants TEACHER, revokes open invites; 404 teacher, 422 `ACCOUNT_NOT_FOUND`/`ACCOUNT_DISABLED`, 409 account of another teacher or the teacher already has a live account, 503 sign-in service down. `scripts/seed_demo.py` links `krentsin`/`nepyivoda` this way |
| `DELETE /api/admin/teachers/{id}/account` | 204, idempotent; the account in `auth` stays |


## E-mail of an account (01.12.2026)

Letters (notification, the only push channel of the coursework) go to the account's own address, and only when it
is verified: Google sign-in, or a domain of `MAIL_TRUSTED_DOMAINS` (`vtc.vn.ua`). Accounts created by an invite had no
address, so the admin now types it (`AccountEmails`), never the person: the address also decides which Google account
the first Google sign-in binds.
- **In the invite** (`POST /api/admin/invites {teacherId, email}`): the teacher has an account → its address is set;
  he has none → an account with the address, the role TEACHER and no password is created and linked right away (as a
  grant by e-mail in «Доступи», rolled back with the transaction), and accepting the invite then gives it the chosen
  username and password (step 4 below). So letters reach him even before he accepts. Teacher's account with the role
  ADMIN or DISPATCHER → 422 `INVITE_NOT_FOR_ADMIN`.
- **In «Доступи»** (`PATCH /api/admin/access/{accountId} {email}`), e.g. for teachers invited earlier.
- Rules: trimmed, lower case; the same address changes nothing; another account has it → 409 `EMAIL_TAKEN`
  («Ця адреса вже має доступ.»); the account signs in with Google and already has an address → 409
  `EMAIL_FROM_GOOGLE` («…спершу відв'яжіть Google.»); `auth` down → 503.
- A changed address closes the links that may have gone to the old one: open password links of the account and, for a
  change in «Доступи», open invites of its teacher (a new invite revokes the older ones anyway). Create a new link
  for the new address. An edit without a new address keeps them.
- `auth` saved the address but its answer was lost: the account is read once more and the change is finished as usual
  (see «Lost answers of `auth`»); otherwise a retry would see «the same address» and never close the links.
- In the SPA: «Надати доступ» (`GrantAccessDialog`, e-mail required) and the «Доступи» editor (`EditAccessDialog`:
  the address can be changed, not cleared). The invite endpoint stays for scripts.

## Invite flow

1. Admin creates an invite: 32 random bytes → URL-safe Base64 token (43 chars); only its SHA-256 hex is
   stored; expiry `app.identity.invite-ttl` (default 7 days); older open invites of the teacher are
   revoked (column `revoked_at`, migration `V1_801`), so only the newest link works. Inactive teacher → 422.
2. The SPA page `/invite/{token}` shows `teacherName` (full name when known).
   For a teacher who is inactive now the page gets `valid: false`, `status: REVOKED`.
3. Accept locks the invite row (`SELECT … FOR UPDATE`), checks the status (410 otherwise) and that the teacher is still
   active (422 `TEACHER_INACTIVE`; the invite is not used up and works again once he is active), lower-cases
   the username (3–50 Latin letters, digits, `.`, `_`, `-`, starting with a letter), requires a password
   of 8–64 characters that is not the username. `auth` applies its full policy (at most 72 UTF-8 bytes,
   not the username or e-mail, not a common password) and core shows the reason in Ukrainian.
   - Teacher without an account → core picks the account id and creates the account (`PUT`, idempotent)
     with the role TEACHER, the password and the teacher's full name, then links `teacher.account_id`.
     The compensation (delete the account if the transaction does not commit) is registered **before**
     the call, so an account `auth` created while the answer was lost is removed too.
   - Teacher linked to an account without a username (access granted by e-mail) → the chosen username
     is set, then password + enable + TEACHER.
   - Teacher already linked → the same username restores access (new password + enable + TEACHER);
     another username → 409 that does not name the account's username: the holder of the link must not learn it.
     A link to an account deleted in `auth` creates a new account.
   - Linked account that is already in use (enabled, with a password or Google) → 422 `TEACHER_HAS_ACCOUNT`: an
     invite is not a password reset. A demo account → 422 `INVITE_NOT_FOR_DEMO`. Both are also refused when the
     invite is created.
   - Linked account with the role **ADMIN** or **DISPATCHER** (an office account) → 422 `INVITE_NOT_FOR_ADMIN`,
     checked first, so neither the password nor the username changes and the answer does not name the account. An
     invite lives a week and is easy to forward; an office account's password is set only by a password link (below).
   - Linked account **revoked** (DESIGN D11) → 410 «Доступ відкликано. Зверніться до навчальної частини.»
     with `inviteStatus: REVOKED`; the invite is revoked and that is committed. `auth` refuses to enable a
     revoked account without an explicit restore, so a revocation racing the accept still wins.
   - Success marks the invite used and revokes the teacher's other open invites.
4. Calls to `auth` go through `IdentityProvider` (`AuthServiceIdentityProvider`: `RestClient` on
   `app.identity.accounts-api.url` = `AUTH_INTERNAL_URL`, 5 s connect / 15 s read timeouts, header
   `X-Actor` with the admin's `preferred_username` or `rozklad-core`). The token comes from the
   registration `rozklad-auth-admin` (client `rozklad-core`, `client_credentials`, scope `accounts.manage`,
   `AUTH_TOKEN_URI`, secret `CORE_AUTH_CLIENT_SECRET`) on the first call, so core starts while `auth` is
   down. Problems of `auth` map to the port: 409 `username-taken`/`email-taken`/`last-admin`/
   `account-revoked`, 400 `password-rejected` with `reason`, 404; anything else, timeouts and token
   failures are `IdentityProviderException` (503). A timed-out create is retried once with the same id.

## Lost answers of `auth`

`auth` commits on its own, so a change it made may come back to core as a timeout. `AccessService.revoke` and `update`,
and the address of an invite (`AccountEmails.set`), then read the account once more (`findUserIfReachable`): the change
is there → core finishes its half (closes the links, sends `teacher.access-revoked`, links the teacher) and answers 200
/ 201; it is not, or `auth` cannot be read → 503 and core rolls back. After an answered change a failed read of the account
rolls nothing back: the answer is built from the account read before the change. Left: `auth` unreachable for the second
read as well, or committing after it. A repeated revoke closes the links and sends the event (from a list that is still
old, or restore and revoke again). Restore and «unbind Google» change nothing in core, so they need none of this.

## Password links

«Створити посилання для пароля» in «Доступи» (`AccessService.passwordLink` → `InviteService.createPasswordLink`) uses
the same table and token rules, bound to an account instead of a teacher, and opens `/password/{token}`. It
sets the password of any account, an admin's too, so it lives `app.identity.password-link-ttl`
(`PASSWORD_LINK_TTL`, default 24 hours), shorter than an invite. A newer link revokes the older ones, and so does
a changed e-mail; a revoked account gets none.

The web creates one right after «Надати доступ» and shows it with a copy button; from the row menu it warns that
an earlier link stops working and creates the new one only after «Створити посилання». No service e-mails the
link: the letter would keep a live bearer token in `email_notice.model` and in the rendered body stored in
`email_message`, and the event outbox would carry it too. «Написати листа» opens the admin's own mail client (`mailto:`) with the link
instead, so the token passes only through the admin's mailbox.

## Logs

The tokens are bearer credentials. `ApiExceptionHandler` writes `/api/public/invites/***/…` instead of the
token when it logs a request path, and so does the gateway's `GatewayErrorHandler` when core is down or
slow; nginx masks the SPA pages `/invite/` and `/password/` in its access log.

## Demo seed (profile `demo`)

`DemoAccountLinks` links the demo accounts `krentsin` / `nepyivoda` (fixed ids `…0002` / `…0003`, the same
in the dev seed of `auth`) to
the imported teachers «Кренцін» / «Непийвода» at startup and after each catalog import — only when
exactly one unlinked teacher has the surname and the account is not linked yet.

## How to test

`InviteTokensTest`, `InviteServiceTest` (all branches with `FakeIdentityProvider`, which keeps the
revocation rule of `auth`), `AuthServiceIdentityProviderTest` (the HTTP contract with `MockRestServiceServer`:
201/200, 409s, 400 reasons, 404, 5xx, 403, timeout and retry, `X-Actor`), `DemoAccountLinksTest`,
`PublicInviteControllerTest`, `MeControllerTest`, `AdminAccessControllerTest`, `AdminInviteControllerTest`,
`AdminTeacherAccountControllerTest`, `ActingAdminTest`, `StaleAdminTokenTest` (a revoked or demoted admin with a live
token, over the real controllers and services), `InternalMailRecipientControllerTest`, `MailRecipientServiceTest`,
`TeacherAccountServiceTest`, `TokenCurrentUserServiceTest`, `AccountLinkIT`, `InviteFlowIT` (PostgreSQL; account creation with
the fake provider inside a real transaction, HTTP for 404/410/revocation/`/api/me`), `AccessServiceIT` (the e-mail
of an invite and of «Доступи»: a new account before the invite is used, an existing one, taken and Google-bound
addresses; lost answers of `auth`).

The other side of the contract is tested in `auth`: `InternalAccountsApiIT` (only `rozklad-core` with
`accounts.manage` may call; idempotent `PUT`; the 409s and password reasons; revoke ends sessions and
authorizations; `account-revoked`) and `LastAdminIT` (the usable-admin rule).

## Known gaps

- No end-to-end test runs core against a live `auth`; the contract is covered from both sides (see above).
- No endpoint to delete invites; old invites stay as history.
