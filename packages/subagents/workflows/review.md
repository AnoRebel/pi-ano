---
name: review
description: Three parallel reviewers (correctness, tests, simplicity), then one merged, deduplicated verdict
tasks:
  - step: 1
    template: reviewer
    name: correctness-reviewer
    task: |
      Review for correctness: logic errors, edge cases, error handling, regressions.
      Scope: {input}
  - step: 1
    template: reviewer
    name: test-reviewer
    task: |
      Review the tests: does each changed behaviour have a test that would fail if it broke? Name the gaps.
      Scope: {input}
  - step: 1
    template: reviewer
    name: simplicity-reviewer
    task: |
      Review for needless complexity: code that could be deleted, merged or replaced by something that already exists.
      Scope: {input}
  - step: 2
    template: reviewer
    name: review-merger
    task: |
      Merge the three reviews below into one verdict and one severity-ordered list of findings. Drop duplicates and
      anything you cannot confirm in the code. Scope: {input}

      {previous}
---
Fan-out then merge: the merger sees all three reports.
