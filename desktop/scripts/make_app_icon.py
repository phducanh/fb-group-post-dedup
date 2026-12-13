"""Vẽ icon app BidWatch (đồng hồ bấm giờ đang đếm ngược): assets/icon.png (1024px), assets/icon.ico (Windows) và assets/icon.icns (chỉ tạo được trên macOS)."""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

CANVAS = 1024
# Lưới icon macOS: hình bo góc 824px nằm giữa khung 1024px, chừa lề cho bóng đổ.
BODY = 824
MARGIN = (CANVAS - BODY) // 2
RADIUS = 185
TOP = (251, 146, 60)
BOTTOM = (220, 38, 38)
WHITE = (255, 255, 255, 255)
ICONSET_SIZES = (16, 32, 64, 128, 256, 512, 1024)
ICO_SIZES = (16, 20, 24, 32, 40, 48, 64, 128, 256)
OUT_DIR = Path(__file__).resolve().parent.parent / "assets"
# Vẽ hình ở độ phân giải gấp chừng này lần rồi thu nhỏ để viền mượt (ImageDraw không khử răng cưa).
SUPERSAMPLE = 4
# Đồng hồ (toạ độ trong khung BODY): tâm hơi thấp để chừa chỗ cho núm bấm phía trên.
CLOCK_CENTER = (BODY // 2, BODY // 2 + 40)
RING_RADIUS = 255
RING_WIDTH = 54
WEDGE_RADIUS = 165
# Phần thời gian còn lại: từ 12 giờ quay theo chiều kim đồng hồ chừng này độ.
WEDGE_SWEEP_DEG = 120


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


def stopwatch() -> Image.Image:
    """Đồng hồ bấm giờ trắng: vành, núm bấm trên đỉnh, nút bên, và hình quạt thời gian còn lại."""
    k = SUPERSAMPLE
    size = BODY * k
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    cx, cy = (value * k for value in CLOCK_CENTER)
    ring, width, wedge = RING_RADIUS * k, RING_WIDTH * k, WEDGE_RADIUS * k

    top = cy - ring
    draw.rounded_rectangle((cx - 30 * k, top - 62 * k, cx + 30 * k, top + 10 * k), radius=12 * k, fill=WHITE)  # cổ núm
    draw.rounded_rectangle((cx - 82 * k, top - 112 * k, cx + 82 * k, top - 52 * k), radius=30 * k, fill=WHITE)  # núm bấm
    draw.ellipse((cx - ring, cy - ring, cx + ring, cy + ring), outline=WHITE, width=width)
    draw.pieslice((cx - wedge, cy - wedge, cx + wedge, cy + wedge), start=-90, end=-90 + WEDGE_SWEEP_DEG, fill=WHITE)
    draw.ellipse((cx - 26 * k, cy - 26 * k, cx + 26 * k, cy + 26 * k), fill=WHITE)  # trục kim

    # Nút bên (góc 1–2 giờ), xoay theo hướng bán kính.
    button = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(button).rounded_rectangle((cx - 26 * k, top - 52 * k, cx + 26 * k, top + 14 * k), radius=12 * k, fill=WHITE)
    layer.alpha_composite(button.rotate(-45, resample=Image.BICUBIC, center=(cx, cy)))
    return layer.resize((BODY, BODY), Image.LANCZOS)


def draw_body() -> Image.Image:
    body = gradient()
    body.alpha_composite(stopwatch())
    body.putalpha(ImageChops.multiply(body.getchannel("A"), squircle_mask()))
    return body


def draw_master(body: Image.Image) -> Image.Image:
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    shadow = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 90), (MARGIN, MARGIN + 14), squircle_mask())
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
    canvas.alpha_composite(body, (MARGIN, MARGIN))
    return canvas


def main() -> None:
    OUT_DIR.mkdir(exist_ok=True)
    body = draw_body()
    master = draw_master(body)
    master.save(OUT_DIR / "icon.png")
    # Windows không chừa lề như macOS: dùng hình bo góc tràn khung để icon không bị nhỏ trên taskbar.
    body.save(OUT_DIR / "icon.ico", sizes=[(size, size) for size in ICO_SIZES])
    if sys.platform != "darwin":
        print("Bỏ qua icon.icns: cần iconutil của macOS.")
        return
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
