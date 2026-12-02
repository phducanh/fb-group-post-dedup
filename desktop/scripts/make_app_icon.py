"""Vẽ icon app macOS (búa đấu giá): assets/icon.png (1024px) và assets/icon.icns."""
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

CANVAS = 1024
# Lưới icon macOS: hình bo góc 824px nằm giữa khung 1024px, chừa lề cho bóng đổ.
BODY = 824
MARGIN = (CANVAS - BODY) // 2
RADIUS = 185
TOP = (99, 102, 241)
BOTTOM = (67, 56, 202)
WHITE = (255, 255, 255, 255)
ICONSET_SIZES = (16, 32, 64, 128, 256, 512, 1024)
OUT_DIR = Path(__file__).resolve().parent.parent / "assets"


def gradient() -> Image.Image:
    image = Image.new("RGBA", (BODY, BODY))
    pixels = image.load()
    for y in range(BODY):
        t = y / (BODY - 1)
        color = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,)
        for x in range(BODY):
            pixels[x, y] = color
    return image


def squircle_mask() -> Image.Image:
    mask = Image.new("L", (BODY, BODY), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, BODY - 1, BODY - 1), radius=RADIUS, fill=255)
    return mask


def gavel() -> Image.Image:
    layer = Image.new("RGBA", (BODY, BODY), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    cx, cy = BODY // 2 + 10, BODY // 2 - 70
    draw.rounded_rectangle((cx - 30, cy, cx + 30, cy + 350), radius=30, fill=WHITE)  # cán
    draw.rounded_rectangle((cx - 175, cy - 125, cx + 175, cy + 45), radius=52, fill=WHITE)  # đầu búa
    for offset in (-118, 118):  # đai hai đầu búa
        draw.rounded_rectangle((cx + offset - 15, cy - 125, cx + offset + 15, cy + 45), radius=10, fill=(*BOTTOM, 255))
    return layer.rotate(35, resample=Image.BICUBIC, center=(cx, cy))


def draw_master() -> Image.Image:
    body = gradient()
    body.alpha_composite(gavel())
    draw = ImageDraw.Draw(body)
    # Đế đập búa.
    draw.rounded_rectangle((BODY // 2 - 250, BODY - 225, BODY // 2 + 90, BODY - 150), radius=36, fill=(255, 255, 255, 235))
    body.putalpha(ImageChops.multiply(body.getchannel("A"), squircle_mask()))

    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 90), (MARGIN, MARGIN + 14), squircle_mask())
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    canvas.alpha_composite(body, (MARGIN, MARGIN))
    return canvas


def main() -> None:
    OUT_DIR.mkdir(exist_ok=True)
    master = draw_master()
    master.save(OUT_DIR / "icon.png")
    with tempfile.TemporaryDirectory() as tmp:
        iconset = Path(tmp) / "icon.iconset"
        iconset.mkdir()
        for size in ICONSET_SIZES:
            if size != 1024:
                master.resize((size, size), Image.LANCZOS).save(iconset / f"icon_{size}x{size}.png")
            if size >= 32:
                half = size // 2
                master.resize((size, size), Image.LANCZOS).save(iconset / f"icon_{half}x{half}@2x.png")
        master.save(iconset / "icon_512x512@2x.png")
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(OUT_DIR / "icon.icns")], check=True)


if __name__ == "__main__":
    main()
