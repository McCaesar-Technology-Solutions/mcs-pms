# Mojo Apartments — Codex ↔ GitHub issue review pilot

**Status: DRAFT / DISABLED UNTIL MERGED.** This is an advisory, read-only first phase, not a live deployment or a direct connection to an open Codex desktop conversation.

## How the pilot works

1. A trusted account (`mccaesartech`) creates an issue in this PMS repository with a title beginning **`[CODEX-REVIEW] `**.
2. GitHub Actions checks out source, runs the official `openai/codex-action@v1` using the **`:read-only`** permission profile, and requests a source-only report.
3. A separate job posts the final report back to the same issue. The second job receives only the report, not the OpenAI API key.
4. The owner can review the issue report in ChatGPT through the GitHub connection. This does not itself wake this ChatGPT conversation or start another conversation turn.

No issue is automatically converted into permission to edit application files, access production systems, apply SQL, initiate payment activity, deploy code, or merge PRs.

## Setup required before enabling

- Review the proposed workflow at `.github/workflows/mojo-codex-issue-review.yml`.
- Configure a dedicated, narrowly scoped OpenAI API key as GitHub repository **Actions secret** `OPENAI_API_KEY` (GitHub → Settings → Secrets and variables → Actions). The key must never be pasted into a ChatGPT or Codex message, issue, PR, commit, or file. Usage may incur API charges; set billing/usage limits where available.
- If repo Actions settings limit token permissions, ensure the workflow can post issue comments using the separate `issues: write` job. Do not broaden workflow defaults.
- Review `openai/codex-action@v1` as a third-party workflow dependency; consider pinning it to a reviewed full commit SHA before enabling, and confirm organization Actions policy.
- Do not add Supabase URLs/keys, payment secrets, Vercel deploy credentials, database credentials, or guest/financial exports to the workflow.
- Explicitly approve **merging** the pilot PR; while it remains on this branch, opening ordinary issues on `main` will not trigger this workflow.

## Test (after separate approval to merge)

Create one GitHub issue using account `mccaesartech`:

**Title:** `[CODEX-REVIEW] Locate remaining payment retry test coverage`

**Body:** `Read source and tests only. Identify existing retry and idempotency tests for the local P0 work (if present in this branch). Do not run production queries or execute payments. If the worktree is not committed on the checked-out branch, report it as unavailable.`

Expect a read-only, source-grounded issue comment. If no output appears, inspect the GitHub Actions run logs and configuration. Do not interpret a missing report as a passed test.

## Repositories and release boundaries

- This pilot covers only `McCaesar-Technology-Solutions/mcs-pms`. The website repository can receive an equivalent reviewed pilot later.
- The PMS financial candidate currently lives in a **local worktree**, not necessarily in the GitHub branch the runner checks out; Codex cannot inspect unpushed files from the developer's machine.
- Do not amend the PMS annual hotfix branch or deploy `main` as part of setting up this workflow.
- Website G3-C4/G3-C5 gates remain blocked. PMS P0 database/app approvals remain separate.
- Never put confidential customer, payment, guest, database, or private business records into public GitHub issue bodies; the PMS repository is public.

## Manual control and rollback

To disable automated review, revert/remove `.github/workflows/mojo-codex-issue-review.yml` on the default branch or disable the workflow in GitHub Actions. Revoke the workflow API key if exposed. This is entirely separate from production application deployment or database rollback.
