"""Generate the app icon for the Windows, iOS and web builds."""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SIZE = 1024
FONT_DIR = Path(r"C:\Windows\Fonts")


def font(names: list[str], size: int) -> ImageFont.FreeTypeFont:
    for name in names:
        path = FONT_DIR / name
        if path.exists():
            return ImageFont.truetype(str(path), size)
    raise FileNotFoundError(f"None of {names} found in {FONT_DIR}")


def lerp(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def vertical_gradient(size: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        c = lerp(top, bottom, y / (size - 1))
        for x in range(size):
            px[x, y] = c
    return img


def radial_glow(size: int, center: tuple[float, float], radius: float, color: tuple[int, int, int], strength: float) -> Image.Image:
    glow = Image.new("RGB", (size, size), (0, 0, 0))
    px = glow.load()
    cx, cy = center
    for y in range(size):
        for x in range(size):
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            if d < radius:
                t = (1 - d / radius) ** 2.2
                px[x, y] = tuple(round(v * t * strength) for v in color)
    return glow


def screen(base: Image.Image, layer: Image.Image) -> Image.Image:
    a = base.load()
    b = layer.load()
    w, h = base.size
    out = Image.new("RGB", base.size)
    o = out.load()
    for y in range(h):
        for x in range(w):
            o[x, y] = tuple(
                min(255, 255 - (255 - av) * (255 - bv) // 255)
                for av, bv in zip(a[x, y], b[x, y])
            )
    return out


def build() -> Image.Image:
    base = vertical_gradient(SIZE, (10, 14, 31), (28, 22, 78))
    base = screen(base, radial_glow(SIZE, (80, 80), 780, (88, 70, 235), 0.82))
    base = screen(base, radial_glow(SIZE, (980, 980), 760, (255, 150, 24), 0.62))

    img = base.convert("RGBA")

    # Subtle loop-transformer rings behind the monogram.
    rings = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rings)
    cx, cy = 512, 492
    for r, alpha, width in ((352, 44, 4), (440, 26, 3)):
        rd.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 255, 255, alpha), width=width)
    rings = rings.filter(ImageFilter.GaussianBlur(0.6))
    img = Image.alpha_composite(img, rings)

    draw = ImageDraw.Draw(img)

    # Soft shadow behind the G.
    g_font = font(["seguibl.ttf", "segoeuib.ttf"], 600)
    shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.text((510, 462), "G", font=g_font, fill=(0, 0, 0, 150), anchor="mm")
    shadow = shadow.filter(ImageFilter.GaussianBlur(26))
    img = Image.alpha_composite(img, shadow)
    draw = ImageDraw.Draw(img)

    # Bright G with a very light lavender-to-white look.
    draw.text((512, 448), "G", font=g_font, fill=(255, 255, 255, 255), anchor="mm")

    # Amber 5.4 pill overlapping the lower-right of the G.
    pill = (622, 676, 906, 832)
    pill_layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    pd = ImageDraw.Draw(pill_layer)
    pd.rounded_rectangle(pill, radius=78, fill=(255, 176, 32, 255))
    # Diagonal sheen on the pill.
    sheen = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    shd = ImageDraw.Draw(sheen)
    shd.polygon([(560, 650), (760, 650), (640, 860), (440, 860)], fill=(255, 255, 255, 36))
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(pill, radius=78, fill=255)
    pill_layer = Image.composite(Image.alpha_composite(pill_layer, sheen), pill_layer, mask)
    img = Image.alpha_composite(img, pill_layer)
    draw = ImageDraw.Draw(img)

    small = font(["seguibl.ttf", "segoeuib.ttf"], 112)
    draw.text((764, 752), "5.4", font=small, fill=(20, 16, 48, 255), anchor="mm")

    return img.convert("RGB")


def main() -> None:
    icon = build()
    web_assets = ROOT / "web" / "assets"
    win_dir = ROOT / "windows"
    ios_res = ROOT / "ios" / "Resources"
    for d in (web_assets, win_dir, ios_res):
        d.mkdir(parents=True, exist_ok=True)

    icon_assets = ios_res / "Assets.xcassets" / "AppIcon.appiconset"
    icon_assets.mkdir(parents=True, exist_ok=True)

    icon.save(icon_assets / "AppIcon-1024.png")
    icon.save(web_assets / "icon-1024.png")
    icon.resize((256, 256), Image.LANCZOS).save(web_assets / "icon-256.png")
    icon.resize((64, 64), Image.LANCZOS).save(web_assets / "favicon.png")
    icon.resize((180, 180), Image.LANCZOS).save(web_assets / "apple-touch-icon.png")
    icon.resize((64, 64), Image.LANCZOS).save(ROOT / "web" / "favicon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64)])
    icon.save(win_dir / "app.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("icon written")


if __name__ == "__main__":
    main()
