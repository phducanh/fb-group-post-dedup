"""Tạo icon launcher Android (adaptive) từ icon app macOS: tách hình đồng hồ trắng làm lớp trước, nền cam làm lớp sau.

Chạy: python3 android/scripts/make_icons.py   (cần Pillow)
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent.parent
SOURCE = ROOT / "desktop" / "assets" / "icon.png"
RES = ROOT / "android" / "app" / "src" / "main" / "res"
LAYER = 432  # 108dp ở xxxhdpi
GLYPH_FRACTION = 0.56  # hình đồng hồ chiếm chừng này lớp trước, nằm gọn vùng an toàn (66%) của mặt nạ icon
WHITE_FLOOR = 170  # điểm ảnh sáng hơn mức này coi là nét trắng của hình
BODY = 824
MARGIN = (1024 - BODY) // 2


def glyph_mask(source: Image.Image) -> Image.Image:
    body = source.convert("RGB").crop((MARGIN, MARGIN, MARGIN + BODY, MARGIN + BODY))
    mask = Image.new("L", body.size, 0)
    src, dst = body.load(), mask.load()
    for y in range(body.height):
        for x in range(body.width):
            brightness = min(src[x, y])
            dst[x, y] = max(0, min(255, (brightness - WHITE_FLOOR) * 3))
    return mask


def main() -> None:
    mask = glyph_mask(Image.open(SOURCE))
    box = mask.getbbox()
    if box is None:
        raise SystemExit("Không tìm thấy hình trắng trong icon.png")
    glyph = mask.crop(box)
    scale = LAYER * GLYPH_FRACTION / max(glyph.size)
    glyph = glyph.resize((round(glyph.width * scale), round(glyph.height * scale)), Image.LANCZOS)
    layer = Image.new("RGBA", (LAYER, LAYER), (255, 255, 255, 0))
    white = Image.new("RGBA", glyph.size, (255, 255, 255, 255))
    layer.paste(white, ((LAYER - glyph.width) // 2, (LAYER - glyph.height) // 2), glyph)
    (RES / "drawable-nodpi").mkdir(parents=True, exist_ok=True)
    layer.save(RES / "drawable-nodpi" / "ic_launcher_foreground.png")
    print("Đã tạo ic_launcher_foreground.png", layer.size)


if __name__ == "__main__":
    main()
