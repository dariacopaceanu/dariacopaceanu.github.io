"""
animate_glitch.py - animated avatar: original photo -> glitch -> original (looping).

Timeline (one loop, default ~5 s):
  1. hold     the original photo, calm
  2. in       glitch "takes over": RGB split grows, broken stripes, colors shift to purple/pink
  3. alive    the glitch style moves: stripes jump, RGB split pulses, scanlines scroll
  4. out      the glitch fades away back to the original photo
  (loops forever)

Output:
  avatar.webp   animated WebP (small file, sharp, transparent circle)  <- use this one
  avatar.gif    animated GIF fallback

Usage:
  python animate_glitch.py photo.jpg --crop 195 170 800
  python animate_glitch.py photo.jpg --crop 195 170 800 --size 400 --fps 20

Requirements: pip install opencv-python numpy pillow
"""
import argparse

import cv2
import numpy as np
from PIL import Image


def hex_to_bgr(c):
    c = c.lstrip("#")
    return np.array([int(c[4:6], 16), int(c[2:4], 16), int(c[0:2], 16)], np.float32) / 255


def smooth(t):
    """Ease in/out so transitions start and end softly."""
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def best_channel(img):
    ch = max(list(cv2.split(img)), key=lambda c: c.std()).astype(np.float32)
    lo, hi = np.percentile(ch, [5, 99.5])
    return np.clip((ch - lo) / (hi - lo), 0, 1) ** 1.2


def glitch_frame(orig, lum, amount, style_mix, rng, scroll, size):
    """
    orig       original photo (float BGR 0..1)
    lum        brightness used for the glitch colors
    amount     0..1  how strong the glitch distortion is (shift, stripes)
    style_mix  0..1  0 = original colors, 1 = glitch purple/pink colors
    """
    # colors: blend original photo -> glitch palette
    styled = np.dstack([lum, lum * 0.55, lum]).astype(np.float32)
    styled = styled * 0.95 + hex_to_bgr("#12051f") * 0.6
    base = orig * (1 - style_mix) + styled * style_mix

    # RGB split: red channel right, blue channel left
    shift = int(round(amount * size * 0.022))
    if shift:
        b, g, r = cv2.split(base)
        base = cv2.merge([np.roll(b, -shift, axis=1), g, np.roll(r, shift, axis=1)])

    # broken horizontal stripes slid sideways (more stripes when the glitch is stronger)
    for _ in range(int(amount * 10)):
        y = rng.integers(0, size - 10)
        h = rng.integers(3, max(4, int(size * 0.05)))
        base[y:y + h] = np.roll(base[y:y + h], rng.integers(-int(size * 0.08), int(size * 0.08) + 1), axis=1)

    # scrolling scanlines
    if style_mix > 0:
        rows = (np.arange(size) + scroll) % 3 == 0
        base[rows] *= 1 - 0.45 * style_mix
    return np.clip(base, 0, 1)


def to_rgba(frame, size):
    rgb = cv2.cvtColor((frame * 255).astype(np.uint8), cv2.COLOR_BGR2RGB)
    alpha = np.zeros((size, size), np.uint8)
    cv2.circle(alpha, (size // 2, size // 2), size // 2, 255, -1, cv2.LINE_AA)
    return Image.fromarray(np.dstack([rgb, alpha]), "RGBA")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("photo")
    p.add_argument("--crop", nargs=3, type=int, metavar=("X", "Y", "SIZE"))
    p.add_argument("--size", type=int, default=256, help="output size in pixels")
    p.add_argument("--fps", type=int, default=20)
    p.add_argument("--hold", type=float, default=1.6, help="seconds showing the original")
    p.add_argument("--trans", type=float, default=0.7, help="seconds for each transition")
    p.add_argument("--alive", type=float, default=2.0, help="seconds of animated glitch")
    p.add_argument("--seed", type=int, default=5)
    p.add_argument("-o", "--output", default="avatar")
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
    frames = []

    for i in range(n_hold):                                   # 1. calm original
        frames.append(orig)
    for i in range(n_trans):                                  # 2. glitch takes over
        t = smooth((i + 1) / n_trans)
        burst = 1.0 if i % 3 == 0 else 0.6                    # flickery, not a smooth fade
        frames.append(glitch_frame(orig, lum, t * burst, t, rng, i, a.size))
    for i in range(n_alive):                                  # 3. glitch is "alive"
        pulse = 0.75 + 0.25 * np.sin(i / n_alive * 2 * np.pi * 3)
        spike = 1.4 if rng.random() < 0.12 else 1.0           # random strong hits
        frames.append(glitch_frame(orig, lum, min(pulse * spike, 1.4), 1.0, rng, i, a.size))
    for i in range(n_trans):                                  # 4. back to the original
        t = 1 - smooth((i + 1) / n_trans)
        burst = 1.0 if i % 3 == 0 else 0.6
        frames.append(glitch_frame(orig, lum, t * burst, t, rng, i, a.size))

    images = [to_rgba(f, a.size) for f in frames]
    ms = int(1000 / a.fps)

    images[0].save(f"{a.output}.webp", save_all=True, append_images=images[1:],
                   duration=ms, loop=0, quality=65, method=4)
    # GIF: 1-bit transparency, so paste on a dark background first
    gif = [Image.alpha_composite(Image.new("RGBA", im.size, (14, 10, 26, 255)), im).convert(
        "P", palette=Image.ADAPTIVE, colors=96) for im in images]
    gif[0].save(f"{a.output}.gif", save_all=True, append_images=gif[1:],
                duration=ms, loop=0, optimize=False, disposal=2)
    print(f"Saved {a.output}.webp and {a.output}.gif  ({len(frames)} frames, "
          f"{len(frames) / a.fps:.1f}s loop)")


if __name__ == "__main__":
    main()
