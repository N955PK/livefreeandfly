# Handoff: add "tide mark" to livefreeandfly

## Request
Add "tide mark" to the repo `N955PK/livefreeandfly`. It was built in another Claude session, and I don't have that work. Nothing has been added yet.

## What was checked (no tide mark found)
- Repo `main` and `claude/quirky-darwin-qp0oat` have no file, commit or feature called "tide mark" or a tide tool. Matches for "tide" appear only in vendored libraries (three.js, openaero CSS), test fixtures, and the logo SVGs in `assets/`.
- Remote branches: `claude/turbo-snow-logo-update-lqen1n`, `fog-wx`, and various `snow-*`. None is named for tide mark.
- A search of the "Turbo Snow logo update" session transcript for "tide mark" found nothing.

## Repo layout
Top-level: `acroReplay/ assets/ burnoff/ cabin/ fog/ games/ snow/ index.html CNAME README.md LICENSE`. Static site served at livefreeandfly.org.

## Needed from the person
Point to wherever the tide mark work lives (session title, branch/repo, or files). Then:
1. Bring it into this repo, following the existing conventions of the section it resembles (`snow/`, `fog/`, `games/`).
2. Link it from `index.html` if it is a user-facing page.
3. Develop on branch `claude/quirky-darwin-qp0oat`; do not open a PR unless asked.

## Suggested prompt to paste into the session that has the work
> Package the tide mark work so it can be added to the `N955PK/livefreeandfly` repo: list every file it created or changed, push it to a branch on that repo (or give me a zip/patch), and write a short note on how it should be linked from `index.html`.
