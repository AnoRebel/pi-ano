# Spec Delta

## Purpose

Defines the resulting installation: one active tool per capability, configuration separated from code, a repeatable migration with rollback, and a doctor command that proves the setup is coherent on both hosts.

## ADDED Requirements

### Requirement: One active provider per capability
Each capability SHALL have exactly one active provider. Overlapping packages SHALL be disabled or removed during migration, and the capability map SHALL record which package owns each capability.

#### Scenario: Duplicate UI packages
- **WHEN** more than one package claims the sidebar or terminal UI capability
- **THEN** only the configured owner loads and the others are disabled with their source recorded

#### Scenario: Capability map
- **WHEN** the user reads the setup documentation
- **THEN** every capability names its owning package and its replacement history

### Requirement: Skills and agents stay separate
Skills, prompt templates and agent definitions SHALL remain outside the toolkit unless they document or implement toolkit behaviour. Multiple competing skills MAY stay installed, and skill selection SHALL NOT depend on which packages are active.

#### Scenario: Overlapping skill sets
- **WHEN** several skill packages are installed
- **THEN** they all remain available and no package consolidation removes them

#### Scenario: Toolkit skill
- **WHEN** a skill documents pi-ano usage
- **THEN** it ships with the toolkit and is versioned with it

### Requirement: Configuration separated from code
User configuration SHALL live in documented config files under the Pi agent directory. No shipped extension code SHALL be managed by the dotfiles repository, and no package SHALL read or write another package's private files.

#### Scenario: Dotfiles apply
- **WHEN** the dotfiles repository is applied to a machine
- **THEN** configuration files are restored and toolkit code is not overwritten

#### Scenario: Package upgrade
- **WHEN** a toolkit package is upgraded from the repository
- **THEN** user configuration remains untouched and compatible, or a migration is offered with a backup

### Requirement: Idempotent migration
Migration from the current setup SHALL be repeatable, SHALL back up every file it changes, SHALL report each import, drop and conflict, and SHALL be revertible without manual file editing.

#### Scenario: Run twice
- **WHEN** the migration runs a second time
- **THEN** it detects the completed state, changes nothing, and reports that it is already migrated

#### Scenario: Revert
- **WHEN** the user reverts the migration
- **THEN** the previous settings, package list and extension files are restored from the backup and a session starts with the previous behaviour

#### Scenario: Partial failure
- **WHEN** a migration step fails
- **THEN** completed steps report their state, the setup remains runnable, and the failure names the file and the recovery action

### Requirement: Setup doctor
The toolkit SHALL provide a doctor command that checks installed package versions, duplicate capability providers, registered tool names, command and keybinding conflicts, status keys, configuration validity, host version and fallback availability.

#### Scenario: Healthy setup
- **WHEN** the user runs doctor on a migrated setup
- **THEN** it reports each check as passing and exits successfully

#### Scenario: Conflict detected
- **WHEN** two packages register the same tool, command or keybinding
- **THEN** doctor reports both sources and the configured winner, and exits non-zero

#### Scenario: Host mismatch
- **WHEN** the running host is older than the supported floor or lacks a required capability
- **THEN** doctor names the host version, the missing capability and the fallback in effect

### Requirement: Documented setup
The repository SHALL document installation, each package's configuration and commands, the capability map, the migration and rollback procedure, the upstream ledger index, and the supported host versions.

#### Scenario: New machine
- **WHEN** a user follows the installation documentation on a fresh machine
- **THEN** the documented commands install the toolkit, run doctor, and start a working session without undocumented steps

#### Scenario: Host difference
- **WHEN** documentation covers a feature that one host lacks
- **THEN** it states the fallback and the minimum host version

### Requirement: Distribution-ready packaging
Packages SHALL be installable from a local path today and from git or npm later without changing package names, entry points or manifests. Publishing metadata SHALL be validated without publishing.

#### Scenario: Local install
- **WHEN** the user installs from the local repository path
- **THEN** the commands in the documentation work unchanged from a clean agent directory

#### Scenario: Publish dry run
- **WHEN** the maintainer runs the packaging check
- **THEN** every publishable package has a name, version, license, files list, keywords and manifest that satisfy the registry, and nothing is published
