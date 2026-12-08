# @anorebel/pi-ano-clipboard

Shows a preview of a pasted clipboard image above the composer, so you can see what you are about
to send. It watches the draft for Pi's clipboard image paths (`pi-clipboard-<uuid>.png` and
similar in the temp directory) and renders the most recent one.

## Install

```bash
pi install npm:@anorebel/pi-ano-clipboard
```

## What it adds

A widget (`clipboard-image-preview`) in the terminal UI, with a heading such as
`2 pasted images · PNG preview · latest shown` and the image below it.

- PNG, JPEG, GIF, WebP and BMP; files over 5 MiB are skipped with a message.
- Only regular files matching Pi's clipboard path pattern are read, without following symlinks.
- The image is at most 80 columns wide and 10 rows tall. Below 12 terminal rows only the heading
  is shown. The attachment is sent either way.

No commands, settings or config files.

## How it connects

Standalone: no pi-ano dependencies. It renders as a widget and does not replace the editor, so it
works alongside other editor or footer extensions.

Part of [pi-ano](https://github.com/AnoRebel/pi-ano). MIT License
