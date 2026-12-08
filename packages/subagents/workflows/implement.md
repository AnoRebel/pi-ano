---
name: implement
description: Scout, plan, implement, then review; each step gets the previous step's report
tasks:
  - template: scout
    task: |
      Map the code relevant to this change: {input}
  - template: planner
    task: |
      Plan this change: {input}

      Scout report:

      {previous}
  - template: worker
    task: |
      Implement this change, following the plan below and running its verification: {input}

      {previous}
  - template: reviewer
    task: |
      Review the working-tree changes made for: {input}
      Use diff. The worker's report:

      {previous}
---
Sequential handoff. The worker edits the task's own checkout, so the reviewer sees its changes.
