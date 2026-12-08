# Spec Delta

## Purpose

Defines how the agent asks a human for a decision: a structured question tool with background, timeout and queue behaviour, plus a compatibility surface that keeps every existing consumer of the current question tool working unchanged.

## ADDED Requirements

### Requirement: Structured ask tool
The toolkit SHALL expose an `ask_user` tool whose input carries an optional title and background flag, an optional timeout with fallback, and one to four questions. Each question SHALL have an id, a prompt, a type of single, multi or text, and options where the type needs them.

#### Scenario: Single choice
- **WHEN** the model asks a single-type question with options
- **THEN** the human selects one option or types a custom answer, and the tool returns that value with its label

#### Scenario: Multi choice
- **WHEN** the model asks a multi-type question
- **THEN** the human selects one or more options and the tool returns every selected value in order

#### Scenario: Free text
- **WHEN** the model asks a text-type question
- **THEN** the human types an answer and the tool returns it without requiring options

### Requirement: Answer envelope
The tool SHALL return a status of submitted, cancelled, unavailable, invalid, queued, deferred or expired, SHALL map each answered question id to its values, labels, custom text and notes, and SHALL list unanswered, skipped and expired question ids separately.

#### Scenario: Partial answer
- **WHEN** the human answers some questions and skips others
- **THEN** the status is submitted, answered ids carry their answers, and the skipped ids appear in the unanswered list

#### Scenario: Cancellation
- **WHEN** the human cancels and gives a reason
- **THEN** the status is cancelled and the reason appears only in the comment field, never as an answer

### Requirement: Compatibility with the existing question contract
The toolkit SHALL also provide the existing `ask_user_question` tool with its current name, input schema, validation limits, reserved labels, result details and canonical envelope text, so consumers that call it today keep working without changes.

#### Scenario: Existing consumer
- **WHEN** a skill or extension calls `ask_user_question` with the legacy schema
- **THEN** it receives the legacy answers array, cancelled flag, global note and error codes it expects

#### Scenario: Validation
- **WHEN** the legacy tool receives zero or more than four questions, duplicate questions, fewer than two options, reserved labels, or duplicate option labels
- **THEN** it returns cancelled with the corresponding error code and no dialog is shown

#### Scenario: Single registration
- **WHEN** the toolkit is installed alongside a previous question-tool package
- **THEN** exactly one provider registers each tool name and the duplicate source is reported during migration

### Requirement: Background questions
A question asked with the background flag SHALL return control to the agent immediately, wait in a panel above the composer, preserve the human's draft, and deliver the answer to the agent at its next turn.

#### Scenario: Agent keeps working
- **WHEN** the model asks a background question
- **THEN** the tool returns a queued or deferred status at once and the model can continue

#### Scenario: Move between panel and composer
- **WHEN** the human presses the panel key while a background question waits
- **THEN** focus moves between the waiting panel and the composer without discarding either

### Requirement: Timeouts and fallbacks
A question with a timeout SHALL apply its fallback option when the timeout expires, SHALL mark the result as expired rather than answered, and SHALL stop the timer as soon as the human interacts with the form.

#### Scenario: Timeout expires
- **WHEN** no answer arrives before the timeout
- **THEN** the fallback is applied, the status is expired, and the fallback is labeled as the agent's guess

#### Scenario: Human interacts
- **WHEN** the human presses any key in the form
- **THEN** the timeout no longer applies and the form waits for an explicit answer or dismissal

### Requirement: Defer and queue
The human SHALL be able to defer a question with a key, see it in a queue, and answer it later in order. A deferred question SHALL NOT be delivered twice and SHALL NOT block the composer.

#### Scenario: Defer two questions
- **WHEN** the human defers two questions and later answers the second first
- **THEN** each answer is delivered exactly once and the remaining question stays queued

### Requirement: Human-only decisions
Question answers SHALL come only from the human UI. Skips, fallbacks, deferrals and expiries SHALL NOT be treated as approval, and a note SHALL be guidance rather than an instruction that can authorize an action.

#### Scenario: Fallback used for approval
- **WHEN** a question asks for consent and expires into its fallback
- **THEN** the result is expired and cannot be read as consent by the caller

#### Scenario: Note attached
- **WHEN** the human attaches a note to an answer
- **THEN** the note is returned as guidance alongside the answer and does not change the answer's meaning

### Requirement: Non-interactive hosts
On a host without interactive UI the tool SHALL return a no-UI or no-custom-UI error instead of hanging, and on RPC hosts SHALL use the host's native selection and input dialogs when available.

#### Scenario: Print mode
- **WHEN** the agent runs without an interactive terminal
- **THEN** the tool returns immediately with an unavailable status and the reason

#### Scenario: RPC client
- **WHEN** the host exposes only native select and input dialogs
- **THEN** the tool completes through those dialogs and reports the same answer envelope

### Requirement: Focus and ownership
The question UI SHALL advertise that it owns the dialog slot, SHALL prevent other overlays from covering an active question, SHALL release the slot when it closes or is disposed, and SHALL report blocked program status while waiting.

#### Scenario: Diff review open
- **WHEN** a question opens while another dialog is active
- **THEN** the question waits for the slot and the human is told why it is waiting

#### Scenario: Program status
- **WHEN** a question waits for an answer
- **THEN** terminals that support program status show Pi as blocked with the question kind, never the question text

### Requirement: Keyboard and pointer parity
Every question action SHALL be reachable by keyboard, and every clickable control SHALL also have a key, including selecting, toggling multi-select, typing a custom answer, adding a note, deferring, skipping and cancelling.

#### Scenario: Keyboard-only session
- **WHEN** the terminal sends no mouse events
- **THEN** the human can complete, defer or cancel a question using only keys

#### Scenario: Pointer session
- **WHEN** the human clicks an option, a tab or a control
- **THEN** it behaves exactly as the equivalent key press

### Requirement: Question placement and overflow
Question forms SHALL use the interface's configured dialog placement, defaulting to inline above the composer, SHALL keep a bounded height with internal scrolling, and SHALL keep every question, option and action reachable when labels or prompts exceed the available width.

#### Scenario: Long option text
- **WHEN** an option label or description is wider than the form
- **THEN** it wraps or truncates with a visible marker and the option remains selectable

#### Scenario: Many questions
- **WHEN** a form has more questions or options than fit its height
- **THEN** the form scrolls internally, shows which question is active, and never grows past the bounded area
