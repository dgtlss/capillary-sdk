"""Render the blue parcel mark from Studio's sidebar as a static desktop icon."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageColor, ImageCms

size = (2048, 2048)


def gradient(top, bottom):
    return Image.composite(
        Image.new("RGB", size, bottom), Image.new("RGB", size, top),
        Image.linear_gradient("L").resize(size))


def paint(image, mask, fill, blur=0, offset=0):
    if blur:
        mask = mask.filter(ImageFilter.GaussianBlur(blur))
    if isinstance(fill, str):
        fill = ImageColor.getrgb(fill)
    image.paste(fill, (0, offset, size[0], size[1]+offset), mask)


tile = Image.new("L", size)
ImageDraw.Draw(tile).rounded_rectangle((200, 200, 1848, 1848), 372, 255)
canvas = Image.new("RGBA", size)
paint(canvas, tile, (14, 24, 74, 65), 42, 36)
paint(canvas, tile, "#c4ccdc")
paint(canvas, tile, gradient("#ffffff", "#dce3f1"), offset=-12)
shape = Image.new("L", size)
outline = [(1024, 386), (1584, 706), (1584, 1346), (1024, 1666), (464, 1346), (464, 706)]
ImageDraw.Draw(shape).polygon(outline, 255)
shadow = Image.new("RGBA", size)
paint(shadow, shape, (17, 26, 77, 120), 53, 42)
canvas.alpha_composite(shadow)


def face(points, top, bottom):
    mask = Image.new("L", size)
    coords = [(384+x*40, 346+y*40) for x, y in points]
    ImageDraw.Draw(mask).polygon(coords, 255)
    paint(canvas, mask, gradient(top, bottom))
    ImageDraw.Draw(canvas).line(coords[:2], "#e3f5ff", width=5)


face([(2, 12), (16, 20), (16, 33), (2, 25)], "#92d0ff", "#1832ca")
face([(9, 16), (16, 20), (16, 33), (9, 29)], "#dbfeff", "#3b80ff")
face([(16, 20), (30, 12), (30, 25), (16, 33)], "#5189ff", "#101391")
face([(2, 9), (16, 1), (30, 9), (16, 17)], "#83c6ff", "#2444ff")
face([(2, 9), (16, 1), (23, 5), (9, 13)], "#edffff", "#4f9bff")
canvas.resize((1024, 1024), Image.Resampling.LANCZOS).save(
    Path(__file__).with_name("Studio.png"),
    icc_profile=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
