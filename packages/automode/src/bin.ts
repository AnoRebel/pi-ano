#!/usr/bin/env node
// Adapted from pi-automode (MIT, Gagan Devagiri): bin/pi-automode.js
import { runLauncher, USAGE } from "./launcher.js";

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  // help loads nothing beyond the launcher
  process.stdout.write(`${USAGE}\n`);
} else {
  const { createAutomode } = await import("./index.js");
  process.exitCode = await runLauncher(argv, { createGate: (onHealth) => createAutomode({ onHealth }) });
}
