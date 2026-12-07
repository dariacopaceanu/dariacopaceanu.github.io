"""
animate_cyber.py - cyberpunk glitch avatar: original photo -> cyber glitch -> original.

The "cyber" filter:
  - neon color grading: shadows deep blue, mid-tones magenta, highlights cyan/white
  - cyan / magenta channel split (instead of plain red / blue)
  - digital block corruption: rectangles moved, recolored or inverted
  - film grain, moving scanlines and a bright scan bar sweeping down
Timeline (looping): calm original -> glitch takes over -> cyber glitch "alive" -> back.

Usage:
  python animate_cyber.py photo.jpg --crop 195 170 800
  python animate_cyber.py photo.jpg --crop 195 170 800 --alive 3 --seed 4
  python animate_cyber.py photo.jpg --crop 195 170 800 --bg none      # transparent corners

Requirements: pip install opencv-python numpy pillow
(animate_glitch.py must be in the same folder: it provides the shared helpers)
"""
import argparse

import cv2
import numpy as np
from PIL import Image

from animate_glitch import best_channel, smooth, to_rgba


def hexc(c):
    c = c.lstrip("#")
    return np.array([int(c[4:6], 16), int(c[2:4], 16), int(c[0:2], 16)], np.float32) / 255


CYBER = [hexc(c) for c in ["#05010f", "#1a0b4d", "#b0109a", "#ff2bd6", "#22e6ff", "#e8fdff"]]
CYAN, MAGENTA = hexc("#00f0ff"), hexc("#ff00d4")


def cyber_grade(lum):
    """Neon color filter: brightness -> deep blue / magenta / cyan / white."""
    stops = np.array(CYBER)
    t = np.clip(lum, 0, 1) * (len(stops) - 1)
    i = np.clip(t.astype(int), 0, len(stops) - 2)
    f = (t - i)[..., None]
    return stops[i] * (1 - f) + stops[i + 1] * f


def screen(a, b):
    """'Screen' blend: like projecting two lights on each other (only brightens)."""
    return 1 - (1 - a) * (1 - b)


def cyber_frame(orig, lum, amount, mix, rng, k, size):
    graded = cyber_grade(lum)
    base = orig * (1 - mix) + graded * mix

    # cyan / magenta split: two tinted ghost copies shifted left and right
    shift = int(round(amount * size * 0.03))
    if shift:
        ghost = lum[..., None]
        left = np.roll(ghost, -shift, axis=1) * CYAN * 0.55 * amount
        right = np.roll(ghost, shift, axis=1) * MAGENTA * 0.55 * amount
        base = screen(screen(base, left), right)

    # horizontal tears
    for _ in range(int(amount * 7)):
        y = rng.integers(0, size - 8); h = rng.integers(2, max(3, size // 22))
        base[y:y + h] = np.roll(base[y:y + h], rng.integers(-size // 9, size // 9 + 1), axis=1)

    # digital block corruption
    for _ in range(int(amount * 6)):
        w, h = rng.integers(size // 14, size // 4), rng.integers(size // 40, size // 12)
        x, y = rng.integers(0, size - w), rng.integers(0, size - h)
        block = base[y:y + h, x:x + w].copy()
        kind = rng.integers(0, 3)
        if kind == 0:                                     # moved
            dx = rng.integers(-size // 8, size // 8 + 1)
            x2 = int(np.clip(x + dx, 0, size - w)); base[y:y + h, x2:x2 + w] = block
        elif kind == 1:                                   # tinted solid neon
            base[y:y + h, x:x + w] = screen(block * 0.4, (CYAN if rng.random() < .5 else MAGENTA) * 0.8)
        else:                                             # inverted colors
            base[y:y + h, x:x + w] = 1 - block

    if mix > 0:
        # scanlines (scrolling) + a bright scan bar moving down
        rows = (np.arange(size) + k) % 3 == 0
        base[rows] *= 1 - 0.4 * mix
        bar_y = int((k * size / 40) % (size * 1.4)) - int(size * 0.2)
        yy = np.arange(size)
        bar = np.exp(-((yy - bar_y) / (size * 0.025)) ** 2)[:, None, None]
        base = screen(base, bar * CYAN * 0.35 * mix)
        # film grain
        base = base + rng.normal(0, 0.03 * mix, base.shape[:2])[..., None]
    return np.clip(base, 0, 1).astype(np.float32)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photo")
    p.add_argument("--crop", nargs=3, type=int, metavar=("X", "Y", "SIZE"))
    p.add_argument("--size", type=int, default=256)
    p.add_argument("--fps", type=int, default=20)
    p.add_argument("--hold", type=float, default=1.6)
    p.add_argument("--trans", type=float, default=0.7)
    p.add_argument("--alive", type=float, default=2.2)
    p.add_argument("--seed", type=int, default=11)
    p.add_argument("--bg", default="#ffffff",
                   help='color outside the circle, e.g. "#ffffff", or "none" for transparent')
    p.add_argument("-o", "--output", default="avatar_cyber")
    a = p.parse_args()

    img = cv2.imread(a.photo)
    if img is None:
        raise SystemExit(f"Could not read {a.photo}")
    if a.crop:
        x, y, s = a.crop
    else:
        s = min(img.shape[:2]); y, x = (img.shape[0] - s) // 2, (img.shape[1] - s) // 2
    crop = cv2.resize(img[y:y + s, x:x + s], (a.size, a.size), interpolation=cv2.INTER_AREA)
    orig = crop.astype(np.float32) / 255
    lum = best_channel(crop)

    rng = np.random.default_rng(a.seed)
    n_hold, n_trans, n_alive = (int(round(v * a.fps)) for v in (a.hold, a.trans, a.alive))
    frames = [orig] * n_hold
    k = 0
    for i in range(n_trans):                                   # glitch takes over
        t = smooth((i + 1) / n_trans); k += 1
        frames.append(cyber_frame(orig, lum, t * (1.0 if i % 3 == 0 else 0.55), t, rng, k, a.size))
    for i in range(n_alive):                                   # cyber glitch alive
        k += 1
        pulse = 0.55 + 0.25 * np.sin(i / n_alive * 2 * np.pi * 3)
        spike = 1.8 if rng.random() < 0.12 else 1.0
        frames.append(cyber_frame(orig, lum, min(pulse * spike, 1.5), 1.0, rng, k, a.size))
    for i in range(n_trans):                                   # back to the original
        t = 1 - smooth((i + 1) / n_trans); k += 1
        frames.append(cyber_frame(orig, lum, t * (1.0 if i % 3 == 0 else 0.55), t, rng, k, a.size))

    images = [to_rgba(f, a.size) for f in frames]
    if a.bg.lower() != "none":                                # fill the corners outside the circle
        c = a.bg.lstrip("#")
        fill = (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), 255)
        images = [Image.alpha_composite(Image.new("RGBA", im.size, fill), im) for im in images]
        gif_bg = fill
    else:
        gif_bg = (5, 1, 15, 255)
    ms = int(1000 / a.fps)
    images[0].save(f"{a.output}.webp", save_all=True, append_images=images[1:],
                   duration=ms, loop=0, quality=55, method=4)
    gif = [Image.alpha_composite(Image.new("RGBA", im.size, gif_bg), im).convert(
        "P", palette=Image.ADAPTIVE, colors=96) for im in images]
    gif[0].save(f"{a.output}.gif", save_all=True, append_images=gif[1:],
                duration=ms, loop=0, optimize=False, disposal=2)
    print(f"Saved {a.output}.webp and {a.output}.gif ({len(frames)} frames, {len(frames)/a.fps:.1f}s)")


if __name__ == "__main__":
    main()