# Contributing

Thanks for your interest in contributing. PRs are welcome.

## Setup

Requires [Bun](https://bun.sh) 1.0 or later.

```bash
bun install
```

## Running evals

```bash
bun run eval              # run all evals
bun run eval:trigger      # run trigger-axis evals only
bun run eval:e2e          # run e2e-axis evals only
```

Or invoke the runner directly:

```bash
bun run scripts/eval-runner.ts --help
```

## Adding a new eval

1. Create a YAML file under `_evals/` describing the scenario (prompt, expected tool-use, final file state).
2. Run the suite locally to confirm it parses and executes.
3. Commit the YAML along with any supporting fixtures.

Look at existing files in `_evals/` for reference structure.

## Commit style

Please use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`, etc.). Keep commits focused and atomic.

## Pull requests

Open a PR against `main` with a clear description of what changed and why. Link any related issues.
