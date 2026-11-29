"""Generates the Macrolith icon set (build/icon.png, build/icon.ico, build/tray.png)."""
from PIL import Image, ImageDraw
import os, sys

out = os.path.join(os.path.dirname(__file__), '..', 'build')
os.makedirs(out, exist_ok=True)

def draw(size):
    s = size * 4  # supersample
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = int(s * 0.22)
    # gradient rounded square
    grad = Image.new('RGBA', (s, s))
    gd = ImageDraw.Draw(grad)
    for y in range(s):
        t = y / s
        c = (int(124 + (79 - 124) * t), int(92 + (70 - 92) * t), int(255 + (229 - 255) * t), 255)
        gd.line([(0, y), (s, y)], fill=c)
    mask = Image.new('L', (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=r, fill=255)
    img.paste(grad, (0, 0), mask)
    # lightning bolt
    u = s / 24
    bolt = [(13 * u, 2.5 * u), (5 * u, 13.5 * u), (11.5 * u, 13.5 * u), (10.5 * u, 21.5 * u), (19 * u, 10 * u), (12.5 * u, 10 * u)]
    d.polygon(bolt, fill=(255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)

draw(512).save(os.path.join(out, 'icon.png'))
draw(256).save(os.path.join(out, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
draw(32).save(os.path.join(out, 'tray.png'))
print('icons written to', os.path.abspath(out))
