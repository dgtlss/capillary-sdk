# Measure

Choose a print density, then adjust the scale slider to see the printed width and how much of a portrait A4 page it would occupy. At 2,400 pixels, 300 pixels per inch and 50% scale, the print is 10.16 cm wide and uses 48% of the page width.

The [Blood source](src/main.blood) declares every widget and handles both the Reset button and the File menu. The [smoke test](tests/smoke.json) changes units, sends arrow keys to the slider, checks the read-only progress bar, tests invalid input and resets the form.

From the Capillary checkout run

```sh
./capillary test examples/plain
./capillary smoke examples/plain
./capillary run examples/plain
```

See the [native renderer guide](../../docs/plain.md) for platform dependencies and the control API.
