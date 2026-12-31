# Ink desktop icon

The three-swatch fan comes from Ink’s toolbar and its Golden hour palette. Three overlapping enamel cards pivot around a small brass pin. A warm neutral ground keeps the dark and coral cards distinct. The fan fills the centre of the tile with enough space to read at small sizes.

[render.py](render.py) draws the mark from geometric masks and lighting layers using Python and Pillow. The artwork was created directly in code. It uses no external assets or image-generation prompt. Run `python3 examples/ink/artifacts/app-icon/v1/render.py` from the repository root to regenerate it. Pillow is only needed to redraw the source.

- [master.png](master.png) is a 1,024 × 1,024 opaque sRGB design master. The PNG metadata check passed.
- [Ink.png](Ink.png) is the desktop rendition with transparent surround used by [capillary.json](../../../capillary.json). The Mac build scales it with sips and assembles a conventional ICNS with iconutil. Linux uses the PNG directly. Windows embeds a seven-size ICO in the executable.
- The icon was reviewed at 29, 40, 60, 128 and 400 pixels. The signed Mac bundle references App.icns, and all ten sizes were verified by extracting the packaged file. This is a static icon. Native layered appearance variants and App Store submission have not been tested.
