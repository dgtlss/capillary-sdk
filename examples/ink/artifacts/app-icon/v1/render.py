"""Render Ink's original three-swatch toolbar mark as a desktop app icon."""
from pathlib import Path
from PIL import Image, ImageChops, ImageCms, ImageDraw, ImageFilter, ImageOps

BASE = Path(__file__).resolve().parent
N = 1024
SIZE = (N, N)
PIVOT = (512, 705)
ICC = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()


def mask(bounds, radius):
    shape = Image.new("L", SIZE)
    ImageDraw.Draw(shape).rounded_rectangle(bounds, radius, fill=255)
    return shape


def shade(top, bottom):
    values = Image.linear_gradient("L").resize(SIZE, Image.Resampling.BILINEAR)
    return ImageOps.colorize(values, top, bottom).convert("RGBA")


def layer(canvas, fill, matte, opacity=1.0):
    if isinstance(fill, str):
        fill = Image.new("RGBA", SIZE, fill)
    matte = matte.point(lambda v: round(v * opacity))
    canvas.paste(fill, mask=matte)


def swatch(canvas, angle, top, bottom, edge):
    def rotated(matte):
        return matte.rotate(angle, center=PIVOT, resample=Image.Resampling.BICUBIC)

    back = rotated(mask((414, 255, 610, 800), 58))
    front = rotated(mask((414, 239, 610, 784), 58))
    layer(canvas, "#311d0d", ImageChops.offset(back, 0, 23).filter(ImageFilter.GaussianBlur(23)), .33)
    layer(canvas, "#351106", ImageChops.offset(back, 0, 7).filter(ImageFilter.GaussianBlur(5)), .15)
    layer(canvas, edge, back)
    layer(canvas, shade(top, bottom), front)
    light = ImageChops.subtract(front, ImageChops.offset(front, 2, 6))
    layer(canvas, "#ffffff", light.filter(ImageFilter.GaussianBlur(2)), .65)
    inner = ImageChops.subtract(front, rotated(mask((427, 250, 597, 773), 49)))
    layer(canvas, "#ffffff", inner.filter(ImageFilter.GaussianBlur(6)), .10)
    shine = Image.new("L", SIZE)
    ImageDraw.Draw(shine).ellipse((50, 0, 695, 422), fill=255)
    layer(canvas, "#ffffff", ImageChops.multiply(front, rotated(shine)), .10)


def pin(canvas):
    x, y = PIVOT
    for radius, dy, top, bottom in [(39, 4, "#13262c", "#0b1215"), (37, 0, "#ffffff", "#B4A885"),
                                    (28, 0, "#8e8d84", "#fffcef"), (25, 1, "#fffde9", "#DFCBA5")]:
        shape = mask((x - radius, y + dy - radius, x + radius, y + dy + radius), radius)
        gradient = shade(top, bottom).resize((N, 2 * radius))
        surface = Image.new("RGBA", SIZE, bottom)
        surface.paste(gradient, (0, y + dy - radius))
        layer(canvas, surface, shape)


def render():
    canvas = shade("#fffaf0", "#ece4d6")
    swatch(canvas, -38, "#ff8d50", "#e43c16", "#b53b13")
    swatch(canvas, 0, "#8cd9b7", "#317968", "#28534d")
    swatch(canvas, 38, "#275663", "#081e28", "#0a171a")
    pin(canvas)
    canvas.convert("RGB").save(BASE / "master.png", icc_profile=ICC, optimize=True)

    # A conventional macOS ICNS and GTK window icon have a transparent surround.
    tile = Image.new("RGBA", SIZE)
    shape = mask((100, 100, 924, 924), 187).filter(ImageFilter.GaussianBlur(.65))
    alpha = ImageChops.offset(shape, 0, 11).filter(ImageFilter.GaussianBlur(13))
    tile.putalpha(alpha.point(lambda v: v * .24))
    tile.paste(canvas, mask=shape)
    tile.save(BASE / "Ink.png", icc_profile=ICC, optimize=True)


if __name__ == "__main__":
    render()
