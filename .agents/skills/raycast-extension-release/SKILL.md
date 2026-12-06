---
name: raycast-extension-release
description: Prepare a Raycast extension for a Store release — pull what Raycast changed in the Store, reconcile the changelog against the published copy, run the full quality gate, check the Store's review rules, and open the PR. Use whenever the user mentions releasing, publishing, shipping, cutting a version, preparing a release, updating the changelog, `npm run publish`, `pull-contributions`, Greptile findings on a Store PR, or wants to be sure the extension passes store CI before pushing.
---

# Raycast Extension Release

Raycast extensions have **no version number** — no semver, no `version` field in the manifest, no git tags. A release is one merged PR into `raycast/extensions`, and the `## [Title]` line in `CHANGELOG.md` is the only release identity. Read `reference.md` in this directory for the requirement tables, CI constants, and the source URLs behind every rule here.

Work through the steps in order. Steps 1 and 2 catch the damage nothing else will.

## Step 1: Pull what Raycast changed in the Store

Between your releases, Raycast staff commit to `extensions/<name>` on the monorepo's `main`: Store description rewrites, dependency and security bumps. Your repo never sees them, and a release built without them reverts that work. In December 2026 that would have reverted a description rewrite and downgraded 141 packages. List what landed since your last merged update:

```bash
gh api "repos/raycast/extensions/commits?path=extensions/$EXT&per_page=10" \
  --jq '.[] | "\(.sha[0:9]) \(.commit.author.date[0:10]) \(.author.login): \(.commit.message | split("\n")[0])"'
```

Any commit newer than your last merged update is a contribution you don't have. Run `pull-contributions` before touching anything else (`npm run publish` refuses until you do):

```bash
mise exec -- npx @raycast/api@1 pull-contributions
```

- **`refusing to allow an OAuth App to create or update workflow ... without workflow scope`**: the Raycast CLI's token cannot sync your fork. Sync it with your own login, then rerun: `gh repo sync <you>/raycast-extensions -b main`.
- **`CHANGELOG.md` conflict**: keep your pending section above the Store's history. Everything below it must stay byte-identical to the Store copy (Step 2).
- **`package-lock.json` conflict**: start from the Store's lockfile and let npm 10 bring it in line with your `package.json`:

  ```bash
  git checkout --theirs package-lock.json
  mise exec -- npm install --package-lock-only --ignore-scripts
  ```

  Then compare it with the Store's lockfile: no package may be older than there. Keeping your own lockfile instead silently downgrades every bump the staff made.

Finish with `git merge --continue`, then `mise exec -- npm ci`, so the quality gate runs against the merged lockfile.

## Step 2: Reconcile the changelog with what is actually published

**Do this before touching `CHANGELOG.md`, every single time.**

`{PR_MERGE_DATE}` is replaced by a `sed` in the *monorepo's* merge workflow — never in your repo. So after every merge, your local file still shows `{PR_MERGE_DATE}` on a section that **already shipped**. The next release then edits that section in place, silently deleting a dated entry from users' Version History.

Diff against the published copy:

```bash
EXT=<extension-name>   # package.json "name"
curl -sS "https://raw.githubusercontent.com/raycast/extensions/main/extensions/$EXT/CHANGELOG.md" \
  > /tmp/store-CHANGELOG.md
diff -u /tmp/store-CHANGELOG.md CHANGELOG.md
```

Every `## [...] - YYYY-MM-DD` section in the store copy is immutable history. If one is missing or altered locally, restore it verbatim, then put the new work in a fresh section above it.

Then check for bullets that already shipped. A bullet carried over from the section that was live at the last publish will re-announce work users already have:

```bash
python3 - <<'PY'
store = [l.rstrip("\n") for l in open("/tmp/store-CHANGELOG.md") if l.startswith("- ")]
local = set(l.rstrip("\n") for l in open("CHANGELOG.md") if l.startswith("- "))
print("LOST (shipped, now absent):")
[print(" ", b) for b in store if b not in local]
PY
```

Nothing should be listed. Anything that is, you deleted from the published history.

## Step 3: Decide what belongs in the new section

The store's own copy is the release boundary, not a git tag. The `__raycast_latest_publish_ext/<name>__` tag points at the squashed commit `npm run publish` built, which is never on `main`, so `git log <tag>..HEAD` fails. Find the `main` commit whose files match that commit, then list everything after it:

```bash
TAG=__raycast_latest_publish_ext/${EXT}__
for c in $(git log --format=%h --since="$(git log -1 --format=%cI $TAG) -3 days" --reverse main); do
  git diff --quiet $TAG $c -- src package.json assets metadata README.md && echo "published = $c"
done
```

Then `git log <published>..HEAD`. Read the **diff** of each unpublished commit, not its subject line. Subjects lie: a commit called "prototype" can ship real UI, and a later commit can revert an earlier one inside the same unpublished range — in which case neither gets a bullet.

- One bullet per user-visible change: UI, behavior, preferences, shortcuts, exported file formats, error copy.
- Skip internal-only work — dependency bumps, CI, tests, refactors.
- Call out anything that breaks a format or a habit users rely on (an export's columns, a keyboard shortcut) and say what they must do about it.
- Cross-check every bullet against the code. A bullet describing a mechanism a later commit removed is worse than no bullet.

Heading format, exactly:

```markdown
## [Short descriptive title] - {PR_MERGE_DATE}
```

Square brackets around the title, ` - ` with a space each side, the placeholder spelled exactly. **One section per PR** — the merge `sed` uses `/g`, so two occurrences of the placeholder both become the same date. Newest first; Raycast renders file order verbatim and never sorts.

`ray lint` does **not** validate any of this. Nothing local does. Check it by eye.

## Step 4: Quality gate

Run all four; don't stop at the first failure, so you see the whole picture.

```bash
mise exec -- npm run typecheck && mise exec -- npm run lint && mise exec -- npm run test && mise exec -- npm run build
```

Confirm `build` is a **distribution** build. `ray build` defaults to `-e dev`; the store expects `dist`, which does additional type checking and produces the optimized output:

```bash
grep '"build"' package.json   # want: "ray build -e dist"
```

Fix failures at the source, re-run the step, then re-run everything after it. `ray lint --fix` handles formatting and some shortcut conventions; read what it changed before keeping it.

Warnings are not blockers but are review-visible — `@raycast/prefer-common-shortcut` in particular tells you a chord collides with a `Keyboard.Shortcut.Common` convention.

## Step 5: Store metadata

Screenshot validation is **automated and pixel-forensic**, not a human glance. Run the store's own validator locally before pushing:

```bash
mkdir -p /tmp/raycheck/scripts /tmp/raycheck/extensions/$EXT
curl -sS -o /tmp/raycheck/scripts/check_metadata_images.py \
  https://raw.githubusercontent.com/raycast/extensions/main/scripts/check_metadata_images.py
curl -sS -o /tmp/raycheck/scripts/check_raycast_images.py \
  https://raw.githubusercontent.com/raycast/extensions/main/scripts/check_raycast_images.py
cp -R metadata /tmp/raycheck/extensions/$EXT/ && cp package.json /tmp/raycheck/extensions/$EXT/
rm -f /tmp/raycheck/extensions/$EXT/metadata/.DS_Store
python3 -m venv /tmp/raycheck/.venv && /tmp/raycheck/.venv/bin/pip install -q numpy pillow
cd /tmp/raycheck && ./.venv/bin/python scripts/check_metadata_images.py extensions/$EXT
```

It checks exact 2000×1250 size, PNG format, max 6 screenshots, ~12.5% padding per side (±4.5%, sides symmetric within 4%), a consistent background across all shots, and a consistent light/dark appearance. None of those numbers are on the docs site.

Then confirm the screenshots still show the **current** UI. Open them and compare against what the new changelog section says changed. A redesigned detail pane means the screenshot of that pane is stale — recapture with Raycast's Window Capture, which produces the right geometry automatically.

Also verify: icon is a 512×512 PNG that reads on both light and dark backgrounds and is not Raycast's default; `README.md` exists (required when the extension needs an API key or other setup) and its shortcut table, feature list, and supported-language list match the code.

## Step 6: Pass the Store's review bots before they run

Greptile and Cursor Bugbot review every Store PR, and on every update so far the maintainer converted the PR to a draft until each finding was fixed. Clear them first, so review is one pass.

**The Store's rules.** Greptile enforces the written rules in the monorepo's `.greptile/config.json`, and they change between releases. Read the current set:

```bash
gh api repos/raycast/extensions/contents/.greptile/config.json -H 'Accept: application/vnd.github.raw' \
  | python3 -I -c 'import json,sys; [print("-----\n"+(r.get("rule") if isinstance(r,dict) else r)) for r in json.load(sys.stdin)["rules"]]'
```

Most rules judge only what the PR adds or changes; files already in the Store are grandfathered. So check exactly that: the README sections, the new `CHANGELOG.md` entry, a changed `description`, and every file the payload adds. The Step 7 payload check lists the files; compare them with the Store's tree:

```bash
OID=$(gh api graphql -f query="{repository(owner:\"raycast\",name:\"extensions\"){object(expression:\"main:extensions/$EXT\"){oid}}}" --jq .data.repository.object.oid)
gh api "repos/raycast/extensions/git/trees/$OID?recursive=1" --jq '.tree[] | select(.type=="blob") | .path' | sort
```

The rules this repo has broken: "README is the Store page" (developer instructions in the README) and "No repo-only or dev material" (a new top-level `docs/` folder). Keep a source-only file out of the Store with a root-anchored `.gitignore` entry such as `/docs/` or `/.coderabbit.yaml`: it stays tracked here and is never staged in the Store checkout. The entry stops only files the PR branch does not have yet. Once a publish has committed a file to `ext/<name>`, it stays in the PR until you delete it there:

```bash
F=extensions/$EXT/<path>
gh api -X DELETE "repos/<you>/raycast-extensions/contents/$F" -f branch=ext/$EXT \
  -f message="Remove source-only <path> from Store payload" \
  -f sha="$(gh api "repos/<you>/raycast-extensions/contents/$F?ref=ext/$EXT" --jq .sha)"
```

Then check the PR's file list (`gh api --paginate repos/raycast/extensions/pulls/<n>/files`) before saying it is gone.

**Bugs in the unpublished code.** Have a reviewer that has not seen your reasoning read the source diff since the published commit (Step 3), briefed with what the bots caught before:
- cancellation that never reached a spawned process (`say`, `afplay` kept playing);
- state changed by a request that was already cancelled;
- a cache key missing a dimension (the API server), restoring another configuration's result;
- Unicode and CJK edge cases in highlighting;
- stray Markdown for an empty field.

Fix what survives verification, each fix with a test.

## Step 7: Publish

`publish` does **not** consult git when deciding what to ship. It runs a plain recursive copy of your whole working directory (`@raycast/api/dist/utils/publish/copy-dir.js`), skipping only a hardcoded list: `.git`, `.github`, `node_modules`, `raycast-env.d.ts`, `.raycast-swift-build`, `.swiftpm`, `compiled_raycast_swift`, `compiled_raycast_rust`. Editor folders, agent tooling, caches, and `.env` are all copied.

Two consequences:

- **`.gitignore` is load-bearing for secrets.** Ignored files are still *copied* into the monorepo checkout; they are merely not *staged*, because your own `.gitignore` is copied alongside them. An untracked directory that is not in `.gitignore` gets committed into the public PR. Check before publishing:

  ```bash
  mise exec -- node -e 'require("./node_modules/@raycast/api/dist/utils/publish/copy-dir.js").copyDir(".","/tmp/pubcheck")' \
    && (cd /tmp/pubcheck && git init -q . && git add -A && git status --short | head -50)
  ```

  Anything listed that is not source, assets, metadata, or config should go in `.gitignore` first.

- **A symlink to a directory breaks the publish.** `copyDir` branches on `lstat().isDirectory()`, which is false for any symlink, so a symlink-to-directory falls through to `copyFileSync` and throws `ENOTSUP`/`EISDIR`. A symlink to a *file* is fine — it is followed and copied as a regular file.

`ray publish` also refuses to start while the working tree is dirty in any way — modified, renamed, unmerged, **or untracked**. Commit or ignore everything first. Watch for `raycast-env.d.ts`: it is tracked but regenerated by `ray build` and `ray develop`, so a local build that changes a preference dirties the tree.

Then:

```bash
mise exec -- npm run publish
```

This forks, pushes to `ext/<name>`, and opens a PR **as a draft** titled "Update <name> extension" with the empty template as its body. Replace both: a title naming the changes, and a description of what changed for users, what was carried over from the Store, and what was validated. The CLI never un-drafts it — **go to GitHub and click "Ready for review"**, or it sits unreviewed.

When Greptile still reports findings, fix them in this repo, rerun `mise exec -- npm run publish` (it updates the same PR), and reply on each thread with the commit that fixed it.

Confirm **"Allow edits from maintainers"** is on. It is a hard CI gate with its own workflow: the merge job pushes commits to your branch (the changelog date substitution, a `platforms` field, losslessly recompressed images), and fails outright if it cannot.

Those pushed commits are why the next publish will refuse until you run:

```bash
mise exec -- npx @raycast/api@latest pull-contributions
```

Re-running `mise exec -- npm run publish` afterwards updates the same PR.

## Guardrails

- Never run `mise exec -- npm run publish` or push without explicit approval — it opens a public PR in `raycast/extensions`.
- Never edit a `## [...] - YYYY-MM-DD` section that exists in the published copy.
- Never leave two `{PR_MERGE_DATE}` placeholders in the file.
- Never change `author` once published — the publish flow uses a GitHub code search on `name` + `author` to find your extension, and a change makes it look like a new one.
- Don't invent a version bump, a `version` field, or a release tag. They do not exist for Raycast extensions.
- Commit the Step 4 fixes separately from the changelog, so each is reviewable on its own.
- Public extensions cannot be published from CI — `ray publish --non-interactive` is rejected for the public store.

## Researching Raycast docs

Append `.md` to any `developers.raycast.com` URL for clean Markdown, and `?ask=<question>` for a cited answer:

```
https://developers.raycast.com/basics/prepare-an-extension-for-store.md
https://developers.raycast.com/information/manifest.md?ask=is%20platforms%20required
```

When the docs and the CI scripts disagree, **the scripts win**. `reference.md` lists the ones worth reading.

## This repo (VocaBuilder)

- Run every command through `mise exec --` (`mise exec -- npm run build`). The shell default Node is not the `.nvmrc` one, and git hooks inherit the Node of the `git commit` process.
- Store CI provisions Node 22.22.2 / npm 10.9.7. Regenerate `package-lock.json` only on npm 10.x — npm 11 drops an optional-peer node that `npm ci` then reports as `Missing: <pkg> from lock file`.
- Prepare the release on a branch and land it on `main` through a PR, so `main` holds exactly what the Store has. The repository only squash-merges, which is safe: `pull-contributions` and `publish` compare folder contents, not git history.
