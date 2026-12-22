#!/usr/bin/env python3
"""Render the last frame of a captured ANSI stream to PNG (no desktop interaction)."""
import argparse, re, unicodedata
from PIL import Image, ImageDraw, ImageFont

ap = argparse.ArgumentParser()
ap.add_argument("log"); ap.add_argument("out")
ap.add_argument("--cols", type=int, default=200); ap.add_argument("--rows", type=int, default=50)
ap.add_argument("--size", type=int, default=14)
args = ap.parse_args()

data = open(args.log, "rb").read().decode("utf-8", "replace")
DEFAULT_FG = (0xC0, 0xCA, 0xF5); DEFAULT_BG = (0x10, 0x13, 0x1A)
grid = [[(" ", DEFAULT_FG, DEFAULT_BG, False) for _ in range(args.cols)] for _ in range(args.rows)]
x = y = 0; fg = DEFAULT_FG; bg = DEFAULT_BG; bold = False; inverse = False
i = 0

ANSI16 = [(0,0,0),(205,49,49),(13,188,121),(229,229,16),(36,114,200),(188,63,188),(17,168,205),(229,229,229)]

def xterm256(n):
    if n < 16: return ANSI16[n] if n < 8 else ([(102,102,102),(241,76,76),(35,209,139),(245,245,67),(59,142,234),(214,112,214),(41,184,219),(255,255,255)][n-8])
    if n < 232:
        n -= 16; r, g, b = (n//36)%6, (n//6)%6, n%6
        conv = lambda v: 0 if v == 0 else 55 + v*40
        return (conv(r), conv(g), conv(b))
    v = 8 + (n-232)*10; return (v, v, v)

def sgr(params):
    global fg, bg, bold, inverse
    i = 0
    while i < len(params):
        p = params[i]
        if p == 0: fg, bg, bold, inverse = DEFAULT_FG, DEFAULT_BG, False, False
        elif p == 7: inverse = True
        elif p == 27: inverse = False
        elif p == 1: bold = True
        elif p == 22: bold = False
        elif p in (38, 48):
            target = 'fg' if p == 38 else 'bg'
            if i+1 < len(params) and params[i+1] == 2 and i+4 < len(params):
                color = (params[i+2] & 255, params[i+3] & 255, params[i+4] & 255); i += 4
            elif i+1 < len(params) and params[i+1] == 5 and i+2 < len(params):
                color = xterm256(params[i+2]); i += 2
            else:
                color = DEFAULT_FG if target == 'fg' else DEFAULT_BG
            if target == 'fg': fg = color
            else: bg = color
        elif 30 <= p <= 37: fg = ANSI16[p-30]
        elif 90 <= p <= 97: fg = [(102,102,102),(241,76,76),(35,209,139),(245,245,67),(59,142,234),(214,112,214),(41,184,219),(255,255,255)][p-90]
        elif p == 39: fg = DEFAULT_FG
        elif p == 49: bg = DEFAULT_BG
        elif 40 <= p <= 47: bg = ANSI16[p-40]
        i += 1

def put(ch):
    global x
    w = 2 if unicodedata.east_asian_width(ch) in "WF" else 0
    if 0 <= y < args.rows and 0 <= x < args.cols:
        f, b = (bg, fg) if inverse else (fg, bg)
        grid[y][x] = (ch, f, b, bold)
        if w and x + 1 < args.cols: grid[y][x+1] = ("", f, b, bold)
    x += 1 + w

while i < len(data):
    ch = data[i]
    if ch == "\x1b":
        if i+1 < len(data) and data[i+1] == "[":
            j = i+2
            while j < len(data) and not ("@" <= data[j] <= "~"): j += 1
            if j >= len(data): break
            params = data[i+2:j]
            cmd = data[j]
            nums = [int(n) for n in re.findall(r"\d+", params)]
            if cmd == "H": y = (nums[0] if nums else 1)-1; x = (nums[1] if len(nums)>1 else 1)-1
            elif cmd == "A": y = max(0, y-(nums[0] if nums else 1))
            elif cmd == "B": y = min(args.rows-1, y+(nums[0] if nums else 1))
            elif cmd == "C": x = min(args.cols-1, x+(nums[0] if nums else 1))
            elif cmd == "D": x = max(0, x-(nums[0] if nums else 1))
            elif cmd == "G": x = (nums[0] if nums else 1)-1
            elif cmd == "d": y = (nums[0] if nums else 1)-1
            elif cmd == "J" and (nums[0] if nums else 0) in (2,3): grid = [[(" ", DEFAULT_FG, DEFAULT_BG, False) for _ in range(args.cols)] for _ in range(args.rows)]
            elif cmd == "K":
                for xx in range(x, args.cols): grid[y][xx] = (" ", fg, bg, bold)
            elif cmd == "m": sgr(nums)
            i = j+1; continue
        elif i+1 < len(data) and data[i+1] == "]":
            j = data.find("\x07", i)
            k = data.find("\x1b\\", i)
            end = min([p for p in (j, k) if p > 0] or [len(data)-1])
            i = end + (1 if end == j else 2); continue
        i += 2; continue
    if ch == "\r": x = 0; i += 1; continue
    if ch == "\n": y = min(args.rows-1, y+1); i += 1; continue
    if ch == "\b": x = max(0, x-1); i += 1; continue
    if ch == "\t": x = min(args.cols-1, (x//8+1)*8); i += 1; continue
    if ord(ch) < 32: i += 1; continue
    put(ch); i += 1

import subprocess
font_path = subprocess.run(["fc-match","-f","%{file}","VictorMono Nerd Font Mono"], capture_output=True, text=True).stdout.strip() or "/usr/share/fonts/TTF/DejaVuSansMono.ttf"
try:
    font = ImageFont.truetype(font_path, args.size)
except OSError:
    font = ImageFont.load_default()
# glyphs the main font lacks (icons such as ⚙ ⚿ ✧) come from whichever installed font fontconfig
# says covers them, instead of drawing an empty box
try:
    from fontTools.ttLib import TTFont
    main_cmap = TTFont(font_path, fontNumber=0).getBestCmap() or {}
except Exception:
    main_cmap = None
fallbacks = {}
def font_for(char):
    if main_cmap is None or len(char) != 1 or ord(char) in main_cmap: return font
    if char not in fallbacks:
        path = subprocess.run(["fc-match", "-f", "%{file}", f":charset={ord(char):x}"], capture_output=True, text=True).stdout.strip()
        try: fallbacks[char] = ImageFont.truetype(path, args.size) if path else font
        except OSError: fallbacks[char] = font
    return fallbacks[char]
cw = max(6, int(args.size * 0.62)); chh = int(args.size * 1.32)
img = Image.new("RGB", (args.cols*cw, args.rows*chh), DEFAULT_BG)
draw = ImageDraw.Draw(img)
for row in range(args.rows):
    for col in range(args.cols):
        char, cf, cb, cbold = grid[row][col]
        if not char: continue
        if cb != DEFAULT_BG: draw.rectangle([col*cw, row*chh, (col+1)*cw, (row+1)*chh], fill=cb)
        draw.text((col*cw, row*chh), char, font=font_for(char), fill=cf)
img.save(args.out)
print(f"{args.out}: {img.size}")
