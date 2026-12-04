<div align="center">
  <a href="https://saudemais-api.plovatto.dev/docs/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="./.github/assets/hero-still-en.webp">
      <img alt="Saúde+ API: a scheduling API for patients, doctors, and administrators. Every slot booked exactly once, even at the same time. An animation shows Ana and Bruno requesting the same 9:30 AM cardiology slot in the same millisecond: the API log answers 201 for Ana and 409 SLOT_TAKEN for Bruno, and the bookings table, protected by an exclusion constraint, keeps only Ana's booking. Below are the Node.js 22, Express 5, PostgreSQL 18, Drizzle, Zod, and Docker tags" src="./.github/assets/hero-en.webp" width="100%">
    </picture>
  </a>

  <br>
  <br>

<a href="https://saudemais-api.plovatto.dev/docs/"><img alt="API docs" src="./.github/assets/btn-docs-en.webp" height="48"></a>
&nbsp;
<a href="https://saudemais.plovatto.dev/en/"><img alt="Open Saúde+" src="./.github/assets/btn-app-en.webp" height="48"></a>
&nbsp;
<a href="README.pt-BR.md"><img alt="Versão em português" src="./.github/assets/btn-lang-en.webp" height="48"></a>

  <br>
  <br>

<a href="https://github.com/Plovatto/API-SaudeMais/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Plovatto/API-SaudeMais/ci.yml?branch=main&style=flat-square&label=CI"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/Plovatto/API-SaudeMais"><img alt="OpenSSF Scorecard" src="https://img.shields.io/ossf-scorecard/github.com/Plovatto/API-SaudeMais?style=flat-square&label=OpenSSF%20Scorecard&color=brightgreen"></a>
<a href="https://saudemais-api.plovatto.dev/docs/openapi.json"><img alt="OpenAPI 3.1" src="https://img.shields.io/badge/OpenAPI-3.1-brightgreen?style=flat-square"></a>
<a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square"></a>
</div>

<br>

<p align="center">The Saúde+ API is the server behind <a href="https://saudemais.plovatto.dev/en/">Saúde+</a>, a system for booking medical appointments and exams with patient, doctor, and administrator profiles. It handles accounts, schedules, bookings, exam results from the lab, signed documents, notifications, and reports. This repository is the server. The web client lives in <a href="https://github.com/Plovatto/SaudeMais">SaudeMais</a>.</p>

<p align="center"><img alt="" src="./.github/assets/profile-stripe.svg" width="100%" height="8"></p>

<details>
<summary><strong>Table of contents</strong></summary>

- [Architecture](#architecture)
- [How a booking works](#how-a-booking-works)
- [Features](#features)
- [API at a glance](#api-at-a-glance)
- [Security and privacy](#security-and-privacy)
- [Quality](#quality)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Content translation](#content-translation)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [Reporting vulnerabilities](#reporting-vulnerabilities)
- [Changelog](#changelog)
- [Author](#author)
- [License](#license)

</details>

## Architecture

<img alt="How the pieces connect. The web app at saudemais.plovatto.dev talks to the API over HTTPS on /api with a session token, and the lab and signing integrations use their own API keys. The API runs Express 5 in Docker behind Caddy, validates every input with Zod, and has modules such as users, appointments, exam-bookings, exam-results, doctor-agenda, patient-chart, clinical-documents, notifications, admin-reports, and assistant, plus Bergamot translation in a worker and scheduled maintenance. It connects to PostgreSQL 18 on Neon with Drizzle, a private S3 bucket, SMTP, Web Push, and Google Gemini, which is optional" src="./.github/assets/arch-en.webp" width="100%">

## How a booking works

```mermaid
sequenceDiagram
    autonumber
    participant P as Patient
    participant API as Saúde+ API
    participant DB as PostgreSQL
    participant D as Doctor
    P->>API: GET /api/doctors/{id}/availability
    API->>DB: Read the schedule, unit hours, closures, and policy
    API-->>P: Free slots (São Paulo time)
    P->>API: POST /api/appointments { doctorId, startsAt }
    API->>API: Check the session, role, policy limits, and slot
    API->>DB: INSERT booking (exclusion constraint)
    alt The slot is still free
        DB-->>API: Stored as pending
        API-->>P: 201 Created
        API-->>D: Notification
    else Someone else got it first
        DB-->>API: Constraint violation
        API-->>P: 409 SLOT_TAKEN
    end
    D->>API: POST /api/appointments/{id}/confirm
```

The doctor then confirms, completes the visit with blood pressure and weight, or records a no-show. Maintenance expires unconfirmed requests, sends reminders, and completes visits automatically.

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <p><img alt="" src="./.github/assets/icons/booking.svg" width="40" height="40"><br><strong>Scheduling</strong><br>Slots built from the doctor's schedule, unit hours, closures, and an editable policy, with double bookings blocked in the database.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/signature.svg" width="40" height="40"><br><strong>Signed documents</strong><br>Prescriptions, certificates, and declarations signed with Ed25519 by a signing provider, with public verification by code.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/notifications.svg" width="40" height="40"><br><strong>Notifications</strong><br>Notices per profile, emails for confirmations and reminders, and priority Web Push for the installed app.</p>
    </td>
    <td width="50%" valign="top">
      <p><img alt="" src="./.github/assets/icons/results.svg" width="40" height="40"><br><strong>Lab integration</strong><br>Exam results received from the lab by API key in immutable versions, with images in a private bucket.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/translate.svg" width="40" height="40"><br><strong>Built-in translation</strong><br>Portuguese and English responses, plus a medical translation engine that runs on the server, with no external service.</p>
      <br>
      <p><img alt="" src="./.github/assets/icons/assistant.svg" width="40" height="40"><br><strong>Assistant</strong><br>An optional assistant powered by Google Gemini that helps each profile and prepares actions for people to confirm.</p>
    </td>
  </tr>
</table>

<details>
<summary>See every feature</summary>

<br>

- Sign-up only after email confirmation by link, without revealing which emails already have an account; unconfirmed requests expire after 24 hours and are deleted
- Login with an opaque token stored as a hash, revocable sessions, and password reset by email
- Patient, doctor, and administrator profiles, granted only by an administrator
- Slots generated from the doctor's schedule, the unit hours, and the policy, in the São Paulo time zone
- Double bookings blocked in the database itself by exclusion constraints, even with simultaneous requests
- Exams with capacity per slot and a public code to show at the unit
- Rescheduling and cancellation according to the policy, with late cancellation inside the window
- Booking policy editable by the administrator: windows, reschedules, horizon, lead time, and active booking limits per patient; security limits, such as login and password reset, stay fixed in the code
- Confirmation, completion with blood pressure and weight, and no-show recording by the doctor
- Patient chart with allergies, ICD-10 problems, medicines, and visit records
- Exam results received from a lab by API key, in immutable versions, with a simulator that publishes results every 2.5 hours
- Notifications per profile, administrator reports as PDF or spreadsheet, and an audit log
- Recorded consents, export of your own data, and account deletion
- Automatic maintenance that lets the Neon database sleep when there is no traffic
- Interactive documentation (Swagger UI) generated from the Zod schemas

</details>

## API at a glance

Every route is described with Zod, and the docs are generated from those schemas. The live docs are at [saudemais-api.plovatto.dev/docs](https://saudemais-api.plovatto.dev/docs/), and the spec is at [`/docs/openapi.json`](https://saudemais-api.plovatto.dev/docs/openapi.json).

<img alt="Documented from the code: the Swagger UI page of the Saúde+ API with the Accounts and Profile groups, next to the expanded POST /api/users/login route with its description, limits, Accept-Language header, and example body. 163 operations in 12 groups, in Portuguese and English" src="./.github/assets/docs-en.webp" width="100%">

| Group          | Operations | What it covers                                                            |
| :------------- | ---------: | :------------------------------------------------------------------------ |
| Administration |         47 | Users, roles, doctor profiles, catalog, hours, policy, reports, and audit |
| Doctor         |         41 | Agenda, routine, patient chart, visit records, documents, and insights    |
| Patient        |         17 | Home, bookings, care plan, and exam results                               |
| Profile        |         12 | Account data, password, sessions, consents, export, and deletion          |
| Scheduling     |         11 | Doctors, free slots, appointment requests, and exam bookings              |
| Notifications  |          9 | Notices per profile and Web Push subscriptions                            |
| Assistant      |          7 | Conversations, modes, and prepared actions                                |
| Accounts       |          6 | Sign-up, email confirmation, login, logout, and password reset            |
| Integrations   |          5 | Lab and signing provider routes, authenticated by `X-Api-Key`             |
| Attendance     |          4 | Attendance confirmation from the reminder email                           |
| Catalog        |          3 | Active specialties, units, and exam types                                 |
| Documents      |          1 | Public verification of signed documents                                   |

Try it from a terminal:

```bash
curl https://saudemais-api.plovatto.dev/health

curl -X POST https://saudemais-api.plovatto.dev/api/users/login \
  -H "Content-Type: application/json" -H "Accept-Language: en" \
  -d '{"email":"paciente@saudemais.test","password":"paciente-demo-123"}'
```

Every error has the same shape, with a stable `code` (such as `SLOT_TAKEN`) and a message in the request language from `Accept-Language`.

## Security and privacy

<img alt="Built for health data. Accounts: passwords hashed with scrypt (N = 2^15), opaque tokens stored only as a hash, revocable sessions of 12 hours or 7 days, and sign-up that never reveals existing emails. Data: double bookings blocked in the database, exam results in immutable versions, prescriptions and certificates signed with Ed25519, and an audit log of admin actions. Edge: Helmet, CORS for the app only, Zod on every request, limits per route, IP, and email, and errors with stable codes in Portuguese and English. Privacy: recorded consents, export of your own data, account deletion, and unconfirmed sign-ups deleted after 24 hours. Integrations: scoped keys shown only once, a private bucket for images, read URLs that last 5 minutes, and direct uploads in 10 minutes. Operations: a Docker image without root, automatic HTTPS with Caddy, SSH by key only with ufw and fail2ban, and automatic rollback if the health check fails" src="./.github/assets/security-en.webp" width="100%">

<details>
<summary>Where each protection lives</summary>

| Protection                                 | Code                                                                                                                               |
| :----------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| Password hashing with scrypt               | [`user.password.ts`](src/modules/users/user.password.ts)                                                                           |
| Sessions, roles, API keys, and rate limits | [`src/middleware`](src/middleware)                                                                                                 |
| Double booking constraints                 | [`drizzle/0012_bookings_no_overlap.sql`](drizzle/0012_bookings_no_overlap.sql)                                                     |
| Overlapping schedule constraint            | [`drizzle/0009_doctor_schedule_no_overlap.sql`](drizzle/0009_doctor_schedule_no_overlap.sql)                                       |
| Document signing and verification          | [`src/modules/document-signing`](src/modules/document-signing), [`src/modules/clinical-documents`](src/modules/clinical-documents) |
| Lab integration                            | [`src/modules/lab-integration`](src/modules/lab-integration)                                                                       |
| Consents, export, and deletion             | [`src/modules/privacy`](src/modules/privacy)                                                                                       |
| Audit log                                  | [`src/modules/admin-audit`](src/modules/admin-audit)                                                                               |
| Server hardening                           | [`deploy/setup.sh`](deploy/setup.sh), [`deploy/system`](deploy/system)                                                             |

</details>

## Quality

<img alt="Checked on every push, on Node 22, 24, and 26, against the real Express app: lint with ESLint, types with tsc, 1,674 tests on PGlite, 151 tests on PostgreSQL 18 with races, and a Docker image that starts and answers. Then npm audit on production dependencies, CodeQL code scanning, a weekly OpenSSF Scorecard, and the ARM image published to GHCR" src="./.github/assets/quality-en.webp" width="100%">

<details>
<summary>How each check works</summary>

- [`ci.yml`](.github/workflows/ci.yml) runs lint, the type check, the tests, the build, and `npm audit` on Node 22, 24, and 26.
- The tests in `test/` use [Vitest](https://vitest.dev/) and [Supertest](https://github.com/ladjs/supertest) against the real Express app, with an in-memory PostgreSQL ([PGlite](https://pglite.dev/)), a fixed clock, and in-memory email. Property-based tests use [fast-check](https://fast-check.dev/).
- The `test-pg/` suite (`npm run test:pg`) runs on a real PostgreSQL 18 and covers exclusion constraints, simultaneous requests, and locks. It wipes the database in `TEST_DATABASE_URL` (default `postgres://postgres:postgres@localhost:5432/saudemais_test`), so use a throwaway database.
- The Docker job builds the image, runs it against PostgreSQL, and stops it gracefully. After CI passes on `main`, the `publish` job pushes the ARM image to `ghcr.io/plovatto/api-saudemais`.
- [CodeQL](https://github.com/Plovatto/API-SaudeMais/security/code-scanning) scans the code, the [OpenSSF Scorecard](https://scorecard.dev/viewer/?uri=github.com/Plovatto/API-SaudeMais) runs every week, and Dependabot groups dependency updates.

</details>

## Getting started

Requires [Node.js](https://nodejs.org/) 22.22.2+, 24.15+, or 26+, npm, and [PostgreSQL](https://www.postgresql.org/) 18+ with the `citext`, `btree_gist`, and `unaccent` extensions, or [Docker](https://www.docker.com/).

1. Clone the repository and install the dependencies:

   ```bash
   git clone https://github.com/Plovatto/API-SaudeMais.git
   cd API-SaudeMais
   npm install
   ```

2. Copy the environment file and start a local database if you don't have one:

   ```bash
   cp .env.example .env
   docker run --rm -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=saudemais postgres:18-alpine
   ```

3. Start the server. Migrations run on startup, and the API listens on <http://localhost:3001>, with the docs at <http://localhost:3001/docs>:

   ```bash
   npm run dev
   ```

4. Optionally, create sample data (specialties, units, exams, doctors, and patients):

   ```bash
   npm run db:seed
   ```

> [!NOTE]
> The seed creates only what is missing, including the example accounts `paciente@saudemais.test` (password `paciente-demo-123`) and `medico@saudemais.test` (password `medico-demo-123`), and a demo clinic built through the API's own services. It refuses `NODE_ENV=production` without `SEED_ALLOW_PRODUCTION=1` and, outside production, refuses a remote database without `SEED_ALLOW_REMOTE=1`, so the accounts with public passwords never land in a cloud database by mistake.

<details>
<summary>What the seed creates</summary>

Along with the example patient, the seed builds a demo clinic through the same API services: doctors with two specialties and RQE, patients with allergies (severe, reported and not yet confirmed, denied, or not informed), ICD-10 problems (hypotheses, confirmed, and resolved), medicines in use and stopped, the example doctor's agenda for the day with a patient who arrived, a visit in progress, a completed visit, and a past visit without a record, clinical notes, and documents of each type of prescription and certificate. The documents stay pending signature for the simulator; to have part of them signed right away, run the seed with `SIGN_CA_PRIVATE_KEY` in the terminal (the same CA as `SIGNATURE_CA_PUBLIC_KEYS`). These are regular accounts: they are never restored and follow the same rules as any other account.

</details>

## Configuration

Variables are read from `.env`, which must not be committed, and validated with Zod. Use [`.env.example`](.env.example) as a reference.

| Variable                                                                            | Description                                                                     |
| :---------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                                      | PostgreSQL connection URL                                                       |
| `CORS_ORIGIN`                                                                       | Origin of the web client, the only one CORS allows                              |
| `APP_PUBLIC_URL`                                                                    | Address of the web client, used in email links                                  |
| `PORT`, `NODE_ENV`, `LOG_LEVEL`                                                     | Port (`3001`), environment, and Pino log level                                  |
| `TRUST_PROXY_HOPS`                                                                  | Number of reverse proxies in front of the API                                   |
| `SESSION_TTL_HOURS`, `SESSION_REMEMBER_DAYS`                                        | Session length without and with "Remember me" (12 hours and 7 days)             |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`                                                     | Create the first administrator on startup (password with 12 or more characters) |
| `MAIL_DRIVER`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`                                | `console` writes emails to the log; use `smtp` in production                    |
| `LAB_API_URL`, `LAB_API_KEY`                                                        | Used only by the lab simulator                                                  |
| `SIGNATURE_CA_PUBLIC_KEYS`                                                          | Ed25519 public keys of the demo signing CA                                      |
| `SIGN_API_URL`, `SIGN_API_KEY`                                                      | Used only by the signing provider simulator                                     |
| `TRANSLATION_PROVIDER`, `TRANSLATION_MODELS_DIR`, `TRANSLATION_IDLE_UNLOAD_MINUTES` | Translation engine settings                                                     |
| `ASSISTANT_ENABLED`, `GEMINI_API_KEY`                                               | Turn on the assistant (off by default)                                          |
| `OBJECT_STORAGE_*`                                                                  | S3-compatible private bucket for exam images                                    |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                            | Web Push notifications, set together                                            |

<details>
<summary>Email</summary>

`MAIL_DRIVER=console` writes emails to the log; in production, use `smtp` with `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM`. Port 465 uses implicit TLS; other ports require STARTTLS (TLS 1.2 or higher), and the connection fails if the server doesn't offer it. The `console` driver only logs the recipient and body with `NODE_ENV=development`. The maintenance job uses the same configured driver. `SMTP_HOST` and `SMTP_PORT` default to `smtp.gmail.com` and `465`.

</details>

<details>
<summary>Lab and signing simulators</summary>

`LAB_API_URL` and `LAB_API_KEY` are used only by the lab simulator. The key is created in Settings → Integrations, in the administrator area, and is shown only once.

`SIGNATURE_CA_PUBLIC_KEYS` pins in the API the Ed25519 public keys (base64, comma separated, up to 5, so the CA can be rotated without invalidating old signatures) of the Saúde+ demo CA. Without it, prescriptions and certificates stay pending signature, and verification answers that it can't check them. `SIGN_API_URL`, `SIGN_API_KEY` (a signing scope key, `ssig_`, created in Settings → Integrations), and `SIGN_CA_PRIVATE_KEY` are used only by the signing provider simulator. Generate a demo pair with `npm run sign:simulate -- --new-ca`: the private key stays only in the simulator's environment (in the terminal or in the job variables, never in the API's `.env`) and never goes into the repository.

</details>

<details>
<summary>Assistant, push, and image storage</summary>

- **Assistant.** `ASSISTANT_ENABLED` (default `false`) turns on the Saúde+ Assistant; when it is off, the assistant routes answer `ASSISTANT_DISABLED` and the status reports `enabled: false`. When it is on, it requires `GEMINI_API_KEY` (a Gemini API key from Google AI Studio), used with the `gemini-3.5-flash-lite` model and, if that fails, `gemini-3.1-flash-lite`.
- **Web Push.** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (`mailto:` or `https:`) turn on push notifications for the PWA and come together; if one is missing, the API doesn't start. Generate the pair with `npx web-push generate-vapid-keys`. Without them, `GET /api/notifications/push/config` answers `publicKey: null` and no push is sent. Notices keep arriving in the app and by email.
- **Image storage.** `OBJECT_STORAGE_*` turn on storage for imaging exam images in a private S3-compatible bucket (Cloudflare R2, AWS S3, Oracle Object Storage). `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY_ID`, and `OBJECT_STORAGE_SECRET_ACCESS_KEY` come together; `OBJECT_STORAGE_ENDPOINT` is the provider's S3 address (leave it empty on AWS), and `OBJECT_STORAGE_REGION` defaults to `auto` (on R2) or the region name (on AWS). Use a key with access to that bucket only. Without them, results come with the report only, and the lab simulator publishes without images. The API serves images through read URLs that last 5 minutes, and the lab uploads the file straight to the bucket through a 10-minute upload URL.

</details>

<details>
<summary>Example admin account reset</summary>

`EXAMPLE_ACCOUNT_RESET` (default `false`; use `true` only in a demo environment without real data, because it creates through the seed and keeps an administrator account with a public password) restores the example account `admin@saudemais.com` once a day: name, email, phone, birth date, password, profiles (patient, doctor, and administrator), doctor data, and email preferences go back to the original, the account is reactivated, and the unit and specialty of the doctor profile become active again. Bookings made by visitors and what they change in other accounts or in the settings are not undone. For that reason, this account can't grant or remove the doctor and administrator profiles, create users, reactivate or deactivate doctors and administrators, change doctor profiles, change its own details or password, end its own sessions, delete itself, lower the audit or notification retention days, rename or deactivate the unit and specialty of its own doctor profile, or create or revoke lab integrations. The account never receives emails.

</details>

## Content translation

The API has its own translation engine in `src/translation/`, which runs on the server with no external service. It powers the translation suggestions in the admin routes, the translation of free text, and the automatic translations.

<details>
<summary>How the translation engine works</summary>

- **Provider** (`TRANSLATION_PROVIDER`): `auto` (default) uses Bergamot when every model pinned in the manifest is in `TRANSLATION_MODELS_DIR` with the expected size, and turns translation off if any is missing; `bergamot` forces [Bergamot](https://browser.mt/) (WebAssembly, `@mkljczk/bergamot-translator`, Firefox Translations models, in a separate `worker_thread`); `none` always returns the original text (the default in tests). The SHA-256 of each file is checked when the model loads; if it doesn't match, the text stays in the original.
- **Pairs:** pt→en and en→pt, the two languages of the system. Each direction loads on first use and is released after `TRANSLATION_IDLE_UNLOAD_MINUTES` minutes without use (default 15); with none in use, the worker exits and the memory goes back to the system. Long texts go in batches of sentences (up to 400 characters per call), and texts over 5,000 characters aren't translated. Errors and delays (10 s per call, with the worker restarted afterwards, and 15 s in total per request) go to the log, and the whole text stays in the original language, never half translated.
- **Memory:** the Docker image already ships the models and, with `auto`, translates from the first deploy. Language detection, the worker, and the first model add about 420 MB to the process; the second direction adds 140 to 210 MB (measured with `npm run translation:evaluate`). Reserve at least 1.5 GB for the service, or use `TRANSLATION_PROVIDER=none`.
- **Pipeline:** detects the language per sentence (a vote among the author's language, [eld](https://github.com/nitotm/efficient-language-detector-js), fastText `lid.176.ftz`, health word lists, and common word pairs in `src/translation/lexicon/`); normalizes abbreviations and accents; protects only what doesn't change between languages (measurements with units, dates and times, codes, emails, URLs, names, and medicine brands); translates, and only then uses the glossary as a correction (the curated medical list in `src/translation/glossary/` plus terms generated by the system itself, such as analyte names and reviewed catalog names). The glossary is internal, nobody sees or edits it, and it is rebuilt on startup and when the catalog changes. The engine removes sentences repeated by the model and keeps results in an in-memory cache.

The models (about 37 MB per direction, 74 MB in total) aren't in the repository. To download them and check the SHA-256 of each file against `src/translation/bergamot/translation-models.manifest.json`:

```bash
npm run translation:models
npm run translation:evaluate
```

The first command writes to `TRANSLATION_MODELS_DIR` (default `translation-models/`, ignored by git); the second measures detection and translation (chrF against references and required terms) on the corpora in `test/translation-corpus/` (the development one and `heldout.json`, written separately and never used to tune rules), and fails if the pipeline falls below the plain engine in either direction or a term is missing. The Docker image downloads the models in the `models` stage (use `--build-arg TRANSLATION_MODELS=false` for an image without them, which with `auto` has no translation).

</details>

## Scripts

| Command                                 | Description                                                                                      |
| :-------------------------------------- | :----------------------------------------------------------------------------------------------- |
| `npm run dev`                           | Starts the server in development mode                                                            |
| `npm run build`                         | Compiles TypeScript to `dist`                                                                    |
| `npm start`                             | Runs the compiled API                                                                            |
| `npm run typecheck`                     | Runs the type check without emitting files                                                       |
| `npm run lint`                          | Runs ESLint                                                                                      |
| `npm run lint:fix`                      | Fixes lint problems automatically                                                                |
| `npm test`                              | Runs the test suite on PGlite                                                                    |
| `npm run test:watch`                    | Runs the tests in watch mode                                                                     |
| `npm run test:coverage`                 | Runs the tests with a coverage report                                                            |
| `npm run test:pg`                       | Runs the suite on a real PostgreSQL                                                              |
| `npm run db:generate`                   | Generates a migration from the schema                                                            |
| `npm run db:seed`                       | Creates the catalog and example accounts that are missing                                        |
| `npm run jobs:run maintenance`          | Runs maintenance once (uses `dist`)                                                              |
| `npm run jobs:run source-locales`       | Fills in the language of older free texts (uses `dist`)                                          |
| `npm run jobs:run machine-translations` | Creates missing automatic translations in the catalog and notices (uses `dist`)                  |
| `npm run lab:simulate`                  | Publishes simulated lab results (uses `dist`)                                                    |
| `npm run sign:simulate`                 | Signs pending documents as a simulated provider (uses `dist`; `-- --new-ca` creates the CA pair) |
| `npm run translation:models`            | Downloads and checks the translation models                                                      |
| `npm run translation:evaluate`          | Measures detection and translation on the corpus (needs the models)                              |

## Project structure

<details>
<summary>View the folder tree</summary>

```text
src/
├── app.ts             # Builds the Express app (used in production and in tests)
├── config/            # Environment variables and logger
├── database/          # pg pool, migrations, seed, and Drizzle schema
├── docs/              # OpenAPI registry and shared schemas
├── jobs/              # Maintenance and internal scheduler
├── lab-simulator/     # Lab simulator logic
├── sign-simulator/    # Signing provider simulator logic
├── lib/               # Errors, clock, slots, time zone, pagination, and cache
├── mail/              # Mailer interface, console and SMTP drivers
├── middleware/        # Session, role, API key, limits, and error handling
├── modules/           # One module per domain (users, appointments, exam-bookings, admin-users, and more)
├── routes/            # /health and /docs
├── scripts/           # Simulator entry points
├── translation/       # Language detection, medical glossary, and translation engine
└── server.ts          # Entry point: migrations, initial accounts, and server

deploy/                # VM setup, Docker Compose, Caddy, and publishing
drizzle/               # Versioned SQL migrations
scripts/               # Translation model download and evaluation
test/                  # Tests on PGlite
test-pg/               # Tests on a real PostgreSQL
```

</details>

## Deployment

The API runs in Docker on an Ubuntu 24.04 (ARM) VM, behind [Caddy](https://caddyserver.com/) with automatic HTTPS, with the database on [Neon](https://neon.tech/) (PostgreSQL 18, direct connection). The published API is at `saudemais-api.plovatto.dev`.

<details>
<summary>Image and required variables</summary>

The `Dockerfile` has three stages (build, translation models, and runtime) and a non-privileged user. The image already sets `NODE_ENV=production` and listens on port `8080`. In production, `TRUST_PROXY_HOPS`, `CORS_ORIGIN` (only the web client's origin, such as `https://saudemais.plovatto.dev`), `APP_PUBLIC_URL`, `DATABASE_URL`, and `MAIL_DRIVER=smtp` with `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM` are required.

Maintenance (expired requests, automatic completions, reminders, and cleanup, including expired sign-up requests) runs inside the API itself. To run it as a job, set `MAINTENANCE_SCHEDULER=false` and use `sudo saudemais job maintenance`.

</details>

<details>
<summary>Publishing</summary>

After CI passes on `main`, the `publish` job pushes the ARM image to `ghcr.io/plovatto/api-saudemais`. The VM checks for a new image every few minutes and deploys it; if the health check fails, it rolls back to the previous one. Migrations run before the health check and are not undone, so each one must stay compatible with the previous version. No port is opened to GitHub and no secret lives there. The package must be public on GHCR.

</details>

<details>
<summary>Preparing a VM</summary>

In the provider's firewall, open port 22 only to your IP and ports 80 and 443 to everyone. With SSH key access:

```bash
git clone https://github.com/Plovatto/API-SaudeMais.git
sudo bash API-SaudeMais/deploy/setup.sh
```

The script updates the system, turns on automatic updates (with a reboot at 07:00 UTC when needed), restricts SSH to keys and your user, sets up `ufw`, `fail2ban`, 2 GB of swap, and usage history (`sar -r`), and installs Docker and the `saudemais` command. It can be run again. After the first `setup.sh`, changes to the `saudemais` command, `compose.yaml`, the `Caddyfile`, and the `systemd` units arrive on their own: the image carries those files, and the automatic `update` copies them (only if the new script passes `bash -n`) before starting the image. Only changes to `deploy/system/` (SSH, `fail2ban`, `sysctl`, `apt`), to the example environment variables, or new `systemd` units need `git pull` and `sudo bash deploy/setup.sh`.

On Oracle Cloud, Ubuntu images already come with `iptables` rules; review the `ufw` step before running the script.

</details>

<details>
<summary>Configuration and operation</summary>

Secrets live only on the VM, in `/etc/saudemais/`, readable only by root. Values are read literally, without quotes:

| File       | Contents                                                                            |
| :--------- | :---------------------------------------------------------------------------------- |
| `site.env` | `API_DOMAIN`, the domain Caddy serves (DNS must point to the VM)                    |
| `api.env`  | API variables; `NODE_ENV`, `PORT`, and `TRUST_PROXY_HOPS` already come from Compose |
| `jobs.env` | Simulator variables; without the matching key, the simulator is skipped             |

With a proxy in front of Caddy (such as Cloudflare's), `TRUST_PROXY_HOPS` and Caddy's trusted proxies need to be reviewed. Updates start paused. After filling in the files:

```bash
sudo saudemais resume
sudo saudemais job source-locales
```

| Command                         | Description                                                                    |
| :------------------------------ | :----------------------------------------------------------------------------- |
| `sudo saudemais status`         | Containers, memory, swap, disk, and the image in use                           |
| `sudo saudemais logs api`       | Follows the logs                                                               |
| `sudo saudemais up`             | Applies configuration changes                                                  |
| `sudo saudemais rollback`       | Goes back to the previous image and pauses updates                             |
| `sudo saudemais resume`         | Resumes updates, skipping the image undone by the rollback                     |
| `sudo saudemais deploy <image>` | Deploys a specific image and pauses updates                                    |
| `sudo saudemais job <name>`     | Runs `source-locales`, `machine-translations`, `result-images`, or a simulator |

The `machine-translations` job starts a second process with the translation models; run it outside busy hours. The lab simulator runs every 2.5 hours (publishing each result 1 to 4 hours after the exam), and the signing simulator runs every hour. The `result-images` job creates and attaches demo images to published imaging results that have none (it needs storage configured); since result versions are immutable, the images live in `exam_result_images`, and running it again doesn't repeat what was already attached.

</details>

## Contributing

Issues and pull requests are welcome. Read the [contributing guide](CONTRIBUTING.md) for the branch, commit, test, and pull request conventions, and follow the [code of conduct](CODE_OF_CONDUCT.md).

## Reporting vulnerabilities

Please do not open public issues for vulnerabilities. Report them privately as described in the [security policy](SECURITY.md).

## Changelog

Notable changes are recorded in the [changelog](CHANGELOG.md), and each version is published on the [releases page](https://github.com/Plovatto/API-SaudeMais/releases).

## Author

**Pandora Becker Lovatto** · [@Plovatto](https://github.com/Plovatto) · [plovatto.dev](https://plovatto.dev/en/)

## License

Distributed under the [MIT License](LICENSE).

<br>

<p align="center"><img alt="" src="./.github/assets/profile-stripe.svg" width="100%" height="8"></p>

<p align="center"><a href="#readme"><img alt="Back to top" src="./.github/assets/logo-mark.svg" width="44"></a></p>
