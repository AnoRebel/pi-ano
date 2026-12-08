# Security policy

## Supported versions

Only the latest release of the `@anorebel/pi-ano*` packages gets security fixes. All fourteen packages share one version, so upgrade them together.

## Reporting a vulnerability

Report privately through [GitHub's private vulnerability reporting](https://github.com/AnoRebel/pi-ano/security/advisories/new). Please don't open a public issue, pull request or discussion for a security problem.

Include the affected package and version, the Pi version, steps to reproduce, and what an attacker gains. You should get a first reply within a week. Fixes ship as a new release with a GitHub security advisory, and reporters are credited unless they ask not to be.

## What's in scope

The packages run with the user's privileges inside Pi Coding Agent, so these matter most:

- **automode**: anything that lets a tool call skip the permission gate: a deny rule or protected path that can be bypassed, an "ask risky" allowance that runs code or reads secrets, the subagent relay accepting requests it shouldn't, or secrets written to the audit log.
- **search**: the page reader reaching private or internal addresses (SSRF, DNS rebinding, redirects), or credentials in URLs reaching third-party readers.
- **pi-ano CLI**: `install`, `migrate` or `revert` writing outside the Pi agent directory or losing settings without a backup.
- Any package leaking secrets, tokens or file contents into logs, the UI or network requests.

Out of scope: what the model decides to do once the user allows it (including in "Allow all" mode), vulnerabilities in Pi itself or in third-party extensions, and issues that need an attacker who can already write to `~/.pi/agent`.
