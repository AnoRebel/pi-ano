# Spec Delta

## Purpose

Defines how the pi-ano monorepo is structured, built and loaded, so every package behaves the same under Pi 1.8 and Pi-Bolt 1.4 while staying installable, testable, attributable and reversible.

## ADDED Requirements

### Requirement: Standalone packages in one workspace
The repository SHALL be an npm-workspaces monorepo in which each package is independently installable, and a meta package SHALL install the complete toolkit. Package names SHALL be valid npm names so publishing later needs no rename.

#### Scenario: Install one package
- **WHEN** a user runs `pi install ./packages/<name>` from the repository
- **THEN** only that package's extensions, skills and themes load, and the other packages stay inactive

#### Scenario: Install the bundle
- **WHEN** a user installs the meta package
- **THEN** every package in the bundle becomes available through one declared source

### Requirement: Prebuilt JavaScript entry points
Every extension entry point SHALL resolve to JavaScript that is committed or produced by a build step, and SHALL NOT require TypeScript transpilation at host startup.

#### Scenario: Load without transpile
- **WHEN** Pi-Bolt's default non-JIT build loads an installed pi-ano package
- **THEN** the extension entry resolves to shipped `.js` and no TypeScript transform of pi-ano sources is required

#### Scenario: Missing build output
- **WHEN** a package is installed from a checkout without its build output
- **THEN** installation or startup fails with an actionable message naming the build command, instead of loading a stale or partial entry

### Requirement: Host modules are peers
Packages SHALL declare Pi host modules only as `peerDependencies` with a wildcard range, SHALL NOT bundle or depend on copies of them, and SHALL fail a repository check when a host module appears in `dependencies` or in bundled output.

#### Scenario: Duplicate host module
- **WHEN** a package lists `@earendil-works/pi-tui` or `@earendil-works/pi-coding-agent` in `dependencies`, or bundles either
- **THEN** the repository check fails and names the package and manifest field

#### Scenario: Normal install
- **WHEN** a package declares the host modules as wildcard peers
- **THEN** Pi and Pi-Bolt supply their own singletons and no duplicate class or registry instance is created

### Requirement: Statically analyzable modules and assets
Extension code SHALL use static import specifiers and SHALL NOT read runtime assets relative to the source file. Runtime-selected implementations SHALL be expressed as a table of literal dynamic imports, and bundled assets SHALL be imported with an explicit type.

#### Scenario: Ahead-of-time compile
- **WHEN** `pi-bolt compile` bundles the installed packages
- **THEN** every module resolves statically and is included, with no module left to runtime resolution

#### Scenario: Asset access
- **WHEN** a package needs a prompt, template or binary asset
- **THEN** it imports the asset rather than reading it from a path derived from `import.meta.url` or `__dirname`

### Requirement: Dual-host API floor
Packages SHALL work against the Pi 1.7.0 API surface embedded in Pi-Bolt 1.4.0 and the installed Pi 1.8.x surface. A feature available only on a newer host SHALL be capability-detected and SHALL degrade without throwing or blocking startup.

#### Scenario: Same command on both hosts
- **WHEN** an interactive session starts under Pi 1.8.0 and under Pi-Bolt 1.4.0 with the same settings
- **THEN** the toolkit's commands, tools and panels are available on both

#### Scenario: Newer-only capability
- **WHEN** a host does not expose an API the toolkit prefers
- **THEN** the toolkit uses its documented fallback and reports the limitation through its diagnostics, without failing the session

### Requirement: Local install, update and rollback
The toolkit SHALL install from a local path without copying sources, SHALL update by reinstalling or re-pointing the path, and SHALL support returning to the previous package set without losing user configuration.

#### Scenario: Uninstall
- **WHEN** a user removes a pi-ano package
- **THEN** its tools, commands, status keys and themes disappear on the next reload and user configuration files remain

#### Scenario: Rollback
- **WHEN** a migration or upgrade is reverted
- **THEN** the previous install sources are restored and a session starts with the prior tool set

### Requirement: Upstream ledger
Every package derived from or inspired by an external project SHALL record its upstream repository, license, inspected revision, adopted changes and rejected changes, and the repository SHALL provide a repeatable way to check upstream for relevant updates.

#### Scenario: Upstream release
- **WHEN** an upstream project publishes a release
- **THEN** a maintainer can compare it against the ledger and classify each change as adopt, adapt or ignore

#### Scenario: Attribution
- **WHEN** a package contains code derived from an upstream project
- **THEN** the upstream copyright notice and license text are retained in that package

### Requirement: Verification matrix
The repository SHALL provide automated checks for unit behavior, host integration, terminal rendering at multiple widths and themes, and performance budgets on both hosts. A package with non-trivial logic SHALL have at least one automated test for it.

#### Scenario: Pull request checks
- **WHEN** a change is proposed
- **THEN** the matrix runs type checks, tests, render snapshots and the performance budget, and fails on regression

#### Scenario: Render budget
- **WHEN** the sidebar renders a long session on Pi-Bolt's non-JIT build
- **THEN** frame and startup costs stay inside the recorded budget or the check fails with the measured numbers
