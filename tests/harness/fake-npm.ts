import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A temp bin dir with a fake `npm` (and `pi`, so CLI installs never touch the real host). npm logs its
 * argv to `<bin>/npm.log`; with FAKE_NPM_FAIL=1 it prints an error and exits 1, with FAKE_NPM_SLEEP=n it
 * waits n seconds first; otherwise it lays out pi-feedback + difit under --prefix like a real install.
 */
export function fakeNpmBin(): string {
  const bin = mkdtempSync(join(tmpdir(), "fake-npm-"));
  const npm = `#!/bin/sh
echo "$@" >> "${bin}/npm.log"
[ -n "$FAKE_NPM_SLEEP" ] && sleep "$FAKE_NPM_SLEEP"
if [ "$FAKE_NPM_FAIL" = "1" ]; then echo "npm error 404 Not Found - pi-feedback" >&2; exit 1; fi
prefix=""
while [ $# -gt 0 ]; do [ "$1" = "--prefix" ] && prefix="$2"; shift; done
mkdir -p "$prefix/node_modules/pi-feedback" "$prefix/node_modules/difit/dist"
echo '{"dependencies":{"pi-feedback":"^0.1.1"}}' > "$prefix/package.json"
echo '{"name":"pi-feedback","version":"0.1.1"}' > "$prefix/node_modules/pi-feedback/package.json"
echo '{"name":"difit","version":"5.0.12","bin":{"difit":"./dist/cli.js"}}' > "$prefix/node_modules/difit/package.json"
echo 'process.exit(0)' > "$prefix/node_modules/difit/dist/cli.js"
echo "added 323 packages in 1s"
`;
  writeFileSync(join(bin, "npm"), npm);
  writeFileSync(join(bin, "pi"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "npm"), 0o755);
  chmodSync(join(bin, "pi"), 0o755);
  return bin;
}
