# Spec Delta

## Purpose

Defines the permission gate that decides which tool calls run without asking: deterministic command and path rules, non-overridable protected locations, an optional safety classifier, and a human approval dialog that is the only way an unresolved action proceeds.

## ADDED Requirements

### Requirement: Every tool call is gated
The gate SHALL evaluate every tool call before it executes, in interactive and non-interactive sessions, and SHALL record a decision for each call. The gate SHALL start disabled on a fresh install and SHALL be enabled explicitly.

#### Scenario: Disabled gate
- **WHEN** the gate is off
- **THEN** calls execute as they would without the extension and the recorded decision says the gate was off

#### Scenario: Enabled gate
- **WHEN** the gate is on and a tool call starts
- **THEN** the call is allowed, blocked or sent to a human decision, and the outcome is recorded before execution

### Requirement: Rule evaluation
The gate SHALL evaluate command rules against bash commands and path rules against read, write, edit and path-bearing calls, using a documented pattern syntax. Precedence SHALL be deny, then protected path, then allow, then unresolved, and evaluation SHALL be deterministic for the same input and rules.

#### Scenario: Allowed command
- **WHEN** a bash command matches an allow rule and no deny or protected rule
- **THEN** it runs without a dialog and the decision names the rule

#### Scenario: Denied command
- **WHEN** a command matches both an allow and a deny rule
- **THEN** it is blocked and the decision names the deny rule that won

#### Scenario: Invalid rule
- **WHEN** a rule cannot be parsed
- **THEN** the gate reports the rule and its location, refuses to silently ignore it, and treats the rule set as invalid

### Requirement: Protected locations
The gate SHALL refuse writes to protected locations regardless of rules, classifier output or human approval, including the Pi agent directory's sensitive files, project `.pi` configuration, Git metadata, CI configuration, secret files and the toolkit's own installed configuration.

#### Scenario: Write to protected path
- **WHEN** a write targets a protected location
- **THEN** it is blocked with the protected reason and no dialog can approve it

#### Scenario: Read of a sensitive path
- **WHEN** a read targets a sensitive file inside a protected location
- **THEN** the human is asked rather than the read being silently allowed

### Requirement: Unverified targets ask
A call whose target cannot be resolved to a workspace path SHALL be sent to the human rather than allowed, and the dialog SHALL show why verification failed.

#### Scenario: Unresolvable path
- **WHEN** an edit targets a path that does not resolve inside the workspace
- **THEN** the human sees the request with the resolution failure and may decline it

### Requirement: Optional safety classifier
The gate SHALL support an optional classifier that labels an unresolved call safe, unsafe or uncertain. The classifier SHALL receive only the command and tool or path metadata, never file contents, edits, rules or conversation, and only a safe label at or above configured thresholds SHALL skip the dialog.

#### Scenario: Safe verdict
- **WHEN** the classifier returns safe above the configured threshold
- **THEN** the call runs and the decision names the classifier and confidence

#### Scenario: Unsafe or uncertain verdict
- **WHEN** the classifier returns unsafe, uncertain, or fails
- **THEN** the call goes to the human decision and never runs on the classifier's authority

#### Scenario: Classifier disclosure
- **WHEN** a classifier is configured
- **THEN** the settings surface states which fields are sent and to which model

### Requirement: Human approval dialog
Unresolved calls SHALL open a human dialog offering allow once, always allow with an explicit remembered scope, deny, and inspect details, plus a way to request different arguments. Remembered grants and session-wide approval SHALL each require their own confirmation.

#### Scenario: Allow once
- **WHEN** the human chooses allow once
- **THEN** only that exact call with its current arguments runs and no broader grant is stored

#### Scenario: Request different arguments
- **WHEN** the human writes an instruction instead of approving
- **THEN** the call stays blocked, the instruction returns to the agent, and no approval is implied

#### Scenario: Inspect
- **WHEN** the human opens the full request
- **THEN** a read-only view shows the exact tool, arguments and reason, navigable by keyboard, wheel and paging, with no side effects

### Requirement: Decision notes
A human note SHALL be recorded with the decision, SHALL be returned to the requesting session, and SHALL NOT broaden or sandbox the approval. Notes over the configured limit SHALL be refused rather than truncated.

#### Scenario: Note on denial
- **WHEN** the human denies with a note
- **THEN** the requesting session receives the denial and the note, and the call does not run

#### Scenario: Oversized note
- **WHEN** a note exceeds the configured limit
- **THEN** the dialog asks for a shorter note and keeps the pending call

### Requirement: Audit log
The gate SHALL keep a bounded local audit log of decisions with timestamp, tool, target, rule, classifier verdict, dialog outcome and final result, SHALL expose it through a command, and SHALL NOT persist secrets from arguments beyond what the view needs.

#### Scenario: Review decisions
- **WHEN** the user opens the decision log
- **THEN** recent decisions appear newest first with their source and outcome

#### Scenario: Bounded storage
- **WHEN** the log reaches its size or age limit
- **THEN** the oldest entries are removed and the log remains readable

### Requirement: Fail closed
If the gate cannot load, throws while evaluating, or receives an invalid decision envelope, the call SHALL be blocked or sent to the human, never silently allowed, and the failure SHALL be reported.

#### Scenario: Evaluation error
- **WHEN** rule evaluation throws
- **THEN** the call is blocked with the error as the reason and the user sees a notification

#### Scenario: Invalid relay envelope
- **WHEN** a child session returns a malformed decision
- **THEN** the decision is discarded and the call remains pending or blocked

### Requirement: Child sessions route to the human
Calls made by managed child sessions SHALL be decided by the original human through the authenticated relay, SHALL carry their request context, and stale decisions from an ended session SHALL be suppressed.

#### Scenario: Child asks
- **WHEN** a subagent's call needs approval
- **THEN** the human decides in the parent UI and the note returns to that child, not to the parent model

#### Scenario: Session ended
- **WHEN** a decision arrives after its requesting session ended
- **THEN** it is discarded and cannot authorize a call

### Requirement: Non-interactive behaviour
In a run without a human, the gate SHALL apply rules and classifier results, SHALL NOT wait indefinitely for a dialog, and SHALL deny unresolved calls with the reason unless the user configured a different non-interactive policy.

#### Scenario: Print-mode destructive call
- **WHEN** a non-interactive run reaches an unresolved destructive command
- **THEN** the call is denied with the reason and the run continues or stops according to the configured policy

### Requirement: Consistent permission readout
The gate SHALL expose its current mode and pending state to other surfaces through a stable status key, so the sidebar badge and footer show the same policy the gate is enforcing.

#### Scenario: Mode change
- **WHEN** the gate switches between strict, ask-risk and session-allow
- **THEN** the exposed status changes in the same turn and the badge reflects it

### Requirement: Migration from current permission setup
The toolkit SHALL import the existing permission policy, remembered grants, denylist and prompt preferences on migration, SHALL report what was imported or dropped, and SHALL keep the previous configuration readable for rollback.

#### Scenario: Import existing grants
- **WHEN** the previous permission configuration is present
- **THEN** remembered grants and explicit denies survive the migration with their scope unchanged

#### Scenario: Conflict
- **WHEN** both the old and new providers would load
- **THEN** migration disables the old provider, reports it, and the gate refuses to start with two active decision providers

### Requirement: Approval dialog placement and overflow
The human approval dialog SHALL use the interface's configured placement, SHALL default to inline above the composer, SHALL keep a bounded height with internal scrolling for long commands and notes, and SHALL keep allow, allow-always, deny, inspect and revise reachable at every supported width.

#### Scenario: Very long command
- **WHEN** a pending command or its arguments exceed the dialog width and height
- **THEN** the dialog wraps or truncates with a visible marker, scrolls internally, and the full text remains available through inspect

#### Scenario: Narrow terminal
- **WHEN** the terminal is too narrow for side-by-side choices
- **THEN** the choices stack vertically with the same keys and no action is clipped
