# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-03

### Added

- Priority Web Push notifications for the installed app.
- Patient chart grouped by encounter, with allergies, ICD-10 problems, medications, and exam tracking.
- Versioned clinical notes with assessment and addenda, exam requests, and follow-ups.
- Clinical documents with issuing, revocation, public verification, and signing through a simulated ICP-Brasil provider.
- Exam result images in a private S3-compatible bucket, included in the result PDF, with a lab simulator that publishes at each exam's real time.
- Visit ratings, operational reports, appointment outcomes by specialty, and report exports as PDF and spreadsheet.
- A Gemini assistant with confirmations, limits, consent, role-aware help, and analytics for administrators.
- A server-side Bergamot translation engine, an editable medical glossary, and responses, emails, and exports in each person's language.
- Unit closures and national holidays, announcements with audiences and severity, and attendance confirmation from the reminder.
- Personal data export and account deletion for every profile.
- Doctors with several specialties, CPF, sex, and birth date for patients, and admin-configurable booking limits.

### Changed

- New exam result PDF, and the arrival and visit start steps were removed. This is a breaking change for clients.
- Follow-ups can only be booked with a doctor the patient has already seen.
- English API docs and translated ICD-10 names.

### Security

- Repository standards: issue forms, a code of conduct, code owners, a pull request title check, and Dependabot auto-merge for patch and minor updates.

## [1.0.0] - 2026-11-16

First stable release. See the [release notes](https://github.com/Plovatto/API-SaudeMais/releases/tag/v1.0.0).

## [0.3.0] - 2026-11-16

See the [release notes](https://github.com/Plovatto/API-SaudeMais/releases/tag/v0.3.0).

## [0.2.0] - 2026-11-16

See the [release notes](https://github.com/Plovatto/API-SaudeMais/releases/tag/v0.2.0).

## [0.1.0] - 2026-11-15

See the [release notes](https://github.com/Plovatto/API-SaudeMais/releases/tag/v0.1.0).

[2.0.0]: https://github.com/Plovatto/API-SaudeMais/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/Plovatto/API-SaudeMais/compare/v0.3.0...v1.0.0
[0.3.0]: https://github.com/Plovatto/API-SaudeMais/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Plovatto/API-SaudeMais/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Plovatto/API-SaudeMais/releases/tag/v0.1.0
