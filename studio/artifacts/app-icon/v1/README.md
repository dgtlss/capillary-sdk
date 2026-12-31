# Studio desktop icon

The blue parcel in the Studio sidebar represents a packaged app. The [Pillow renderer](render.py) draws the same geometric mark with shaded faces on a pale tile for the Dock. It uses no external art. Regenerate with `python3 studio/artifacts/app-icon/v1/render.py` after installing Pillow.

[Studio.png](Studio.png) is the 1024 × 1024 sRGB desktop rendition with transparent margins. The metadata check passed and the artwork was reviewed down to 29 pixels. The Mac build packages a static ICNS. Layered appearance variants and App Store distribution are outside this target.
