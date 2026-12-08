# Changesets and releasing

Each file here is a pending release note. Add one with `bunx changeset` for any change a package user would notice. The thirteen `@anorebel/pi-ano*` packages share one version (`fixed` in `config.json`), so a bump to any of them bumps all of them; the root follows (`bun run release:version`), and `bun run pack` refuses to pack if any version differs.

## Release from GitHub

`main` only takes pull requests, so the version bump happens on a branch first:

```sh
bun run release:version        # applies the changesets, bumps all thirteen packages
git switch -c release/v<version> && git commit -am "chore(release): v<version>"
gh pr create --fill && gh pr merge --squash   # admins can push straight to main instead
```

Then **Actions → Release → Run workflow** on `main`. It refuses to run while changesets are pending or when the version is already tagged. It runs `bun run ci`, packs, tags `v<version>`, publishes to npm through [trusted publishing](https://docs.npmjs.com/trusted-publishers) (no token stored), optionally publishes to JSR, and creates a GitHub release. It starts as a dry run; untick it to release. npm releases are [staged](https://docs.npmjs.com/staged-publishing) by default: approve them on npmjs.com (**Staged Packages**, with 2FA).

## One-time setup

1. Create the `release` environment in the repository settings, limited to `main` (optionally with required reviewers).
2. npm: a trusted publisher can only be linked to a package that exists, so the first release is published from a machine (below). Then link each package once (it asks for 2FA):

   ```bash
   for p in packages/*/; do
     n=$(node -p "require('./$p/package.json').name")
     npm trust github "$n" --repo AnoRebel/pi-ano --file release.yml --env release --allow-publish --allow-stage-publish --yes
   done
   ```

3. JSR: create the `@anorebel` scope on jsr.io (if it doesn't exist), create the thirteen `pi-ano*` packages, link each to this repository in its settings, run **Actions → JSR** from `main`, and tick `jsr` on later releases. `scripts/jsr.ts` writes each `jsr.json` from `package.json` at publish time.

## Release from a machine

The same steps, signed in with `npm login` (npm 11.15+) and `gh`, on a clean, up-to-date `main`:

```bash
bun run release:version                     # skip when there are no changesets (a first release)
bun run ci && bun run pack
v=$(node -p 'require("./packages/pi-ano/package.json").version')
git add -A && git commit -m "chore(release): v$v"   # if release:version changed anything
git tag -a "v$v" -m "v$v" && git push --follow-tags origin main
for t in .packs/*.tgz; do npm stage publish "$t" --access public; done
gh release create "v$v" --title "v$v" --generate-notes
```

`npm stage publish` defers 2FA, so no one-time password is needed; approve the staged versions on npmjs.com.
