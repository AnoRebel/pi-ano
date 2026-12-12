# @anorebel/pi-ano-pringled

Feedback and helper commands for Pi Coding Agent. `/feedback` opens your local Git changes in a
browser review (difit, through pi-feedback, an optional ~195 MB add-on) and sends your comments
back to the agent. The helpers
(`/recap`, `/heads-up`, `/next`) each make one extra request to the current model for a short
recap, a warning about something you might have missed, or a suggested next prompt. Helpers are
manual by default and can be switched to automatic for the session.

## Install

```bash
pi install npm:@anorebel/pi-ano-pringled
```

### Browser review add-on

The browser review needs pi-feedback's difit, which is not installed with pringled: it is about
195 MB (mermaid, react, express…), roughly nine tenths of a full pi-ano install. The first
`/feedback` without it says so and offers to install it right there; or install it any time:

```bash
pi-ano feedback install      # or: bunx @anorebel/pi-ano feedback install
pi-ano feedback status
pi-ano feedback remove
```

The Helpers tab of `/settings` has the same: **Browser review (/feedback)** shows where it is
installed and its size, with **Install (~195 MB)** and **Remove**. Each takes effect without a
reload. It goes into `~/.pi/agent/pi-ano/vendor/feedback` with `npm install --omit=dev
--legacy-peer-deps --ignore-scripts pi-feedback@^0.1` (npm must be on `PATH`) and is never loaded as
a Pi extension, so there is no second `/feedback`. A pi-feedback installed next to pringled, as in a
checkout, is used first.

## What it adds

| Command | Use |
|---|---|
| `/feedback [base]` | Reviews the working tree in the browser, against `base` or, by default, the remote's default branch (else `main`/`master`). Uses a temporary Git index, so your real index is untouched. Offers to install the [browser review add-on](#browser-review-add-on) when it is missing. Asks for a repository directory when the session is not in one. Click **Send to Pi** in the page, or run `/feedback` again, to send the comments as a follow-up message. Local sessions only. |
| `/recap` | At most 40 words: what was done and what is next. |
| `/heads-up` | One important tradeoff, assumption or unchecked result from the last task, or nothing. |
| `/next` | Suggests your next message. While the composer is empty, `Tab` or `→` (or `/next accept`) puts it there without sending it; typing hides it, `Esc` dismisses it. |
| `/helpers` | Shows each helper's mode. `/helpers <recap\|heads-up\|next> <on\|off>` makes it automatic for this session; the choice resets on reload. |

Automatic helpers run after the agent finishes a turn you started: `next` every time, `heads-up`
after 3 or more tool calls, `recap` 3 minutes after a reply once the branch has 3 user messages.
Results appear as widgets above the composer and clear on your next input. Helpers need an idle
terminal with no open approval or dialog.

No config file of its own. To have Pi act on automatic heads-up notes itself, for example during a
long run you're not watching, set pi-heads-up's key in Pi's `settings.json`; Pi's answer to a note
gets no second look:

```json
{ "headsUp": { "send": true } }
```

## How it connects

- Registers a settings owner (`pi-ano:settings-owner:register:v1`) each session, so
  [`@anorebel/pi-ano-settings`](https://github.com/AnoRebel/pi-ano/tree/main/packages/settings#readme)
  shows a Helpers tab whose toggles flip the same session-only flags as `/helpers`, plus the
  browser review add-on's status, Install and Remove.
- Stays quiet while another dialog holds a `local-permissions:ui-lease` (diff-review,
  prompt-stash, the settings hub) and takes one itself while asking for a directory.
- `/feedback` runs difit from pi-feedback (an optional peer, or the add-on folder above), and serves
  it through a small loopback proxy that adds the **Send to Pi** button.

Prompts follow Pringled's MIT-licensed helpers; the review protocol follows pi-feedback (MIT).

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License
