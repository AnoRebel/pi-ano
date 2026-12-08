#!/usr/bin/env python3
"""Capture a Pi TUI through a pty, optionally sending keys, without touching the desktop."""
import argparse, fcntl, os, pty, select, signal, struct, sys, termios, time

ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("--cwd", default=os.getcwd())
ap.add_argument("--cols", type=int, default=200)
ap.add_argument("--rows", type=int, default=50)
ap.add_argument("--wait", type=float, default=6.0)
ap.add_argument("--send", action="append", default=[])
ap.add_argument("--after", type=float, default=3.0)
args = ap.parse_args()

pid, fd = pty.fork()
if pid == 0:
    os.chdir(args.cwd)
    os.environ["TERM"] = os.environ.get("TERM", "xterm-256color")
    os.environ["COLORTERM"] = "truecolor"
    os.execvp("pi", ["pi"])

fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", args.rows, args.cols, 0, 0))
buf = bytearray()

def drain(seconds):
    end = time.time() + seconds
    while time.time() < end:
        ready, _, _ = select.select([fd], [], [], 0.1)
        if ready:
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                break
            if not chunk:
                break
            buf.extend(chunk)

drain(args.wait)
for key in args.send:
    os.write(fd, key.encode())
    drain(args.after)
try:
    os.kill(pid, signal.SIGKILL)
except ProcessLookupError:
    pass
open(args.out, "wb").write(bytes(buf))
print(f"{args.out}: {len(buf)} bytes")
