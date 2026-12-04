# Contributing

By taking part, you agree to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Reporting issues

Open an [issue](https://github.com/Plovatto/API-SaudeMais/issues) describing the problem, the steps to reproduce it and the expected behavior. Security flaws must be reported through the [security policy](SECURITY.md).

## Organization

Work is planned on the [project board](https://github.com/users/Plovatto/projects/2). Each task is an issue linked to the milestone of its phase, and each issue maps to one branch and one pull request.

## Submitting changes

1. Create a branch from an up-to-date `main`, with the type of change as prefix and the `-api` suffix: `feature/`, `fix/`, `chore/`, `docs/`, `test/`, `refactor/`, `perf/` or `ci/`. Example: `feature/appointments-booking-api`.
2. Write commits in the [gitmoji](https://gitmoji.dev/) style with [Conventional Commits](https://www.conventionalcommits.org/), in English and lowercase, for example `:bug: fix: reject overlapping schedule ranges`.
3. New features and fixes must come with tests.
4. Before opening the pull request, run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`.
5. Open the pull request against `main` following the template (what changed, details and tests) and link the issue with `Closes #n`. Its title follows the same format as the commits, and a check validates it.
6. Pull requests are merged with a merge commit, after CI passes.

## Dependency updates

Dependabot pull requests (`dependabot/...`) are the exception to the branch naming and linked issue rules: they are merged once CI passes. Patch and minor updates turn on auto-merge by themselves, so GitHub merges them as soon as the required checks pass; major updates wait for review.

## API contract changes

Changes to routes, request bodies or responses get the `api-contract` label and must be compatible with the deployed version of the [front end](https://github.com/Plovatto/SaudeMais).

Notable changes are recorded in the [changelog](CHANGELOG.md).
