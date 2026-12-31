# Image Processing

Crop, resize and grayscale an RGBA image from a canvas or a pixel buffer.

## Usage

```sh
./capillary add @capillary/image-processing --trust
```

```js
import { processImageAsync } from "./capillary-plugins/@capillary/image-processing/index.js";

const source = {
    width: 2, height: 1,
    data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255])
};
const result = await processImageAsync(source, {
    crop: { x: 0, y: 0, width: 2, height: 1 },
    width: 1, height: 1, grayscale: true
});
const preview = new ImageData(result.data, result.width, result.height);
```

## Settings

No Capillary services or permissions are required. Pass an object with positive integer dimensions and a `Uint8ClampedArray` in row-major RGBA order. The optional integer `crop` rectangle starts at the top left and must fit within the source. Each output dimension defaults independently to the corresponding crop dimension. Set both dimensions to control the aspect ratio. `grayscale` defaults to false and applies weighted RGB coefficients after resizing.

## Limitations

The input and output each have a 16,777,216 pixel limit. Resizing uses bilinear interpolation with alpha weighting in the supplied color space. Large reductions can alias. There is no image codec, EXIF or color profile handling. The worker copies the input before transfer to keep the original usable.

`processImageAsync` uses a new module Web Worker for each call and transfers the result buffer back. It rejects if the host cannot load the worker. Use `processImage` for synchronous processing with the same inputs and result shape.

## Tests

From this directory run `node --experimental-default-type=module tests/test.mjs` with Node 22. With Node 26 use `node tests/test.mjs`.
