# Contributing to Galaxy Code

Thanks for helping. This guide covers how to report problems, propose changes, and get a pull request merged.

## Before you start

- Search [existing issues](https://github.com/galaxysj/galaxy-code/issues) and pull requests first.
- For large changes, open an issue to discuss the approach before writing code.
- Use English for everything in the repository: code, comments, UI text, docs, commit messages, issues and PRs.

## Setup

Requirements: Node.js 22.12 or newer and npm.

```bash
npm ci
npm run dev        # run the app with the development renderer
```

## Checks

Run these before opening a pull request:

```bash
npm run typecheck  # TypeScript for main and renderer
npm test           # unit tests (Vitest, in tests/)
npm run build      # compile into out/
```

Manually exercise the flows you changed with `npm run dev`. For provider changes, check connection, streaming, cancellation and approvals when you have credentials. Say in the PR which paths you did not test.

## Code style

- TypeScript with two-space indentation, single quotes and no semicolons.
- `PascalCase` for React components and types, `camelCase` for functions and variables.
- Use `import type` for type-only imports and `@shared/*` for shared code.
- Keep privileged work in the main process. Expose it through typed preload and shared contracts.
- Avoid unrelated formatting changes.

## Commits and pull requests

- One focused change per commit, with a short imperative subject, such as `Add Vitest unit tests`.
- Open pull requests as drafts until they are ready for review.
- Fill in the pull request template: the problem, the resulting behavior, what you validated, and what is still left out.
- Add screenshots for UI changes.
- Keep generated files, build output and credentials out of commits.

## Reporting security issues

Do not open a public issue for a security problem. Contact the maintainers privately first.
