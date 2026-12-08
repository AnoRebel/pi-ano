import { checkRepo, publishPlan } from "../packages/shared/src/packaging";

export { checkManifest, checkRepo, publishPlan, scanImports, undeclaredImports } from "../packages/shared/src/packaging";
export type { ManifestFiles, PublishPlan, RepoIssue } from "../packages/shared/src/packaging";

const root = process.cwd();
const issues = checkRepo(root);
if (issues.length > 0) {
  for (const issue of issues) console.error(`${issue.pkg}: ${issue.issue}`);
  process.exit(1);
}

const plan = publishPlan(root);
for (const dir of plan.ran) {
  const result = Bun.spawnSync(["bun", "pm", "pack", "--dry-run"], { cwd: dir, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
}
console.log(`packaging ok (${plan.ran.length} publishable, ${plan.skipped.length} private)`);
