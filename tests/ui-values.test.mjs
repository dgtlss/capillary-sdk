import assert from "node:assert/strict";
import { uiTest } from "./ui-browser.mjs";

async function addForm(page) {
  await page.evaluate(() => {
    const main = document.querySelector("main");
    const form = document.createElement("form");
    form.append(...main.children);
    main.append(form);
    window.form = form;
    window.changes = [];
  });
}

uiTest("Native date, time and number controls validate their limits and reset silently",
  ["date-picker", "time-picker", "number-input"], async page => {
    await addForm(page);
    await page.evaluate(() => {
      const common = { required: true, onChange: value => changes.push(value) };
      window.day = CapillaryDatePicker(document.querySelector("#date-picker"), {
        ...common, label: "Visit", name: "visit", value: "2028-02-29", min: "2028-02-01", max: "2028-03-31",
      });
      window.time = CapillaryTimePicker(document.querySelector("#time-picker"), {
        ...common, label: "Arrival", name: "arrival", value: "09:30", min: "09:00", max: "17:00", step: 900,
      });
      window.count = CapillaryNumberInput(document.querySelector("#number-input"), {
        ...common, label: "Seats", name: "seats", value: 2, min: 1, max: 10, step: 1,
      });
    });
    await page.getByLabel("Visit").fill("2028-04-01");
    await page.getByLabel("Arrival").fill("09:10");
    await page.getByLabel("Seats").press("ArrowUp");
    assert.deepEqual(await page.evaluate(() => changes), ["2028-04-01", "09:10", 3]);
    assert.deepEqual(await page.evaluate(() => [day.validate(), time.validate(), count.validate()]), [false, false, true]);
    await page.getByLabel("Seats").fill("");
    assert.deepEqual(await page.evaluate(() => [count.value, changes.at(-1), form.checkValidity()]), [null, null, false]);
    await page.evaluate(() => form.reset());
    assert.deepEqual(await page.evaluate(() => [
      Object.fromEntries(new FormData(form)), form.checkValidity(), changes.length,
      ...Array.from(document.querySelectorAll(".cui-error"), output => output.value),
    ]), [{ visit: "2028-02-29", arrival: "09:30", seats: "2" }, true, 4, "", "", ""]);
    assert.deepEqual(await page.evaluate(() => {
      day.setDisabled(true);
      time.set("15:45");
      count.set(12);
      return [Object.fromEntries(new FormData(form)), count.validate(), changes.length];
    }), [{ arrival: "15:45", seats: "12" }, false, 4]);
    for (const [control, value] of [["day", "2027-02-29"], ["time", "25:00"], ["count", Infinity]]) {
      await assert.rejects(page.evaluate(([key, next]) => window[key].set(next), [control, value]), /RangeError/);
    }
    await page.evaluate(() => [day, time, count].forEach(control => control.destroy()));
    assert.equal(await page.locator("input").count(), 0);
  });

uiTest("Date range ties the end limit to the start and restores the original range",
  ["date-range-picker"], async page => {
    await addForm(page);
    await page.evaluate(() => {
      window.dates = CapillaryDateRangePicker(document.querySelector("#date-range-picker"), {
        label: "Stay", labels: ["Check in", "Check out"], names: ["from", "to"], required: true,
        min: "2027-04-01", max: "2027-04-30", value: ["2027-04-10", "2027-04-15"],
        onChange: value => changes.push(value),
      });
    });
    await page.getByLabel("Check in").fill("2027-04-19");
    assert.deepEqual(await page.evaluate(() => [changes, dates.validate(), form.checkValidity()]),
      [[["2027-04-19", "2027-04-15"]], false, false]);
    await page.getByLabel("Check out").fill("2027-04-19");
    assert.deepEqual(await page.evaluate(() => [dates.validate(), Object.fromEntries(new FormData(form))]),
      [true, { from: "2027-04-19", to: "2027-04-19" }]);
    await page.evaluate(() => form.reset());
    assert.deepEqual(await page.evaluate(() => [dates.value, form.checkValidity(), changes.length]),
      [["2027-04-10", "2027-04-15"], true, 2]);
    await assert.rejects(page.evaluate(() => dates.set(["2027-04-20", "2027-04-31"])), /RangeError/);
    assert.deepEqual(await page.evaluate(() => dates.value), ["2027-04-10", "2027-04-15"]);
    await page.evaluate(() => {
      dates.set(["", "2027-05-10"]);
      dates.focus(1);
    });
    assert.equal(await page.getByLabel("Check out").evaluate(node => node === document.activeElement), true);
    assert.equal(await page.evaluate(() => dates.validate()), false);
    await page.evaluate(() => dates.setDisabled(true));
    assert.deepEqual(await page.evaluate(() => [...new FormData(form)]), []);
    await page.evaluate(() => dates.destroy());
    assert.equal(await page.locator("fieldset").count(), 0);
  });

uiTest("Currency edits use local separators, preserve invalid drafts and submit decimal amounts",
  ["currency-input"], async page => {
    await addForm(page);
    await page.evaluate(() => {
      window.cost = CapillaryCurrencyInput(document.querySelector("#currency-input"), {
        label: "Cost", currency: "EUR", locale: "de-DE", value: 1290, name: "cost",
        min: 0, max: 2000, required: true, onChange: value => changes.push(value),
      });
    });
    const input = page.getByRole("textbox", { name: /Cost/ });
    assert.equal(await input.inputValue(), "1.290,00\u00a0€");
    await input.focus();
    assert.equal(await input.inputValue(), "1290");
    await input.fill("1234,5");
    await input.press("Tab");
    assert.equal(await input.inputValue(), "1.234,50\u00a0€");
    assert.deepEqual(await page.evaluate(() => [cost.value, new FormData(form).get("cost"), changes]),
      [1234.5, "1234.50", [1234.5]]);
    await input.fill("1.234,50");
    assert.equal(await page.evaluate(() => cost.value), 1234.5);
    for (const invalid of ["1.23", "12,003", "-2", "2001", ""]) {
      await input.fill(invalid);
      assert.equal(await page.evaluate(() => form.checkValidity()), false);
    }
    await input.fill("12,345");
    await input.blur();
    assert.equal(await input.inputValue(), "12,345");
    assert.equal(await page.evaluate(() => cost.value), null);
    await page.evaluate(() => form.reset());
    assert.deepEqual(await page.evaluate(() => [cost.value, new FormData(form).get("cost"), form.checkValidity()]),
      [1290, "1290.00", true]);
    await page.evaluate(() => cost.setDisabled(true));
    assert.deepEqual(await page.evaluate(() => [...new FormData(form)]), []);
    await page.evaluate(() => {
      cost.destroy();
      window.cost = CapillaryCurrencyInput(document.querySelector("#currency-input"), {
        label: "Cost", currency: "JPY", locale: "ja-JP", name: "cost", value: 4500,
      });
    });
    await assert.rejects(page.evaluate(() => cost.set(3.2)), /RangeError/);
    assert.equal(await page.evaluate(() => new FormData(form).get("cost")), "4500");
    await input.fill("120.5");
    assert.equal(await page.evaluate(() => cost.validate()), false);
    await page.evaluate(() => cost.destroy());
    assert.equal(await page.locator("input").count(), 0);
  });

uiTest("Range slider keeps both handles reachable, ordered and in sync with form reset",
  ["range-slider"], async page => {
    await addForm(page);
    await page.evaluate(() => {
      window.range = CapillaryRangeSlider(document.querySelector("#range-slider"), {
        label: "Budget", name: "budget", min: 0, max: 100, step: 5, value: [20, 60],
        format: n => "£" + n, onChange: value => changes.push(value),
      });
    });
    const low = page.getByRole("slider", { name: "Minimum" });
    const high = page.getByRole("slider", { name: "Maximum" });
    await low.press("ArrowRight");
    await high.press("Home");
    await low.press("End");
    assert.deepEqual(await page.evaluate(() => [range.value, changes]), [[25, 25], [[25, 60], [25, 25]]]);
    assert.equal(await high.getAttribute("aria-valuemin"), "25");
    assert.equal(await low.getAttribute("aria-valuemax"), "25");
    const track = page.locator(".cui-range-track");
    const box = await track.boundingBox();
    await page.mouse.click(box.x + 2, box.y + box.height / 2);
    await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
    assert.deepEqual(await page.evaluate(() => new FormData(form).getAll("budget")), ["0", "100"]);
    await page.evaluate(() => {
      document.querySelector("#range-slider").dir = "rtl";
      range.set([25, 25]);
    });
    // In a right-to-left track the lower thumb is on the right.
    await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
    assert.deepEqual(await page.evaluate(() => range.value), [0, 60]);
    await page.evaluate(() => range.set([-5, 42]));
    assert.deepEqual(await page.evaluate(() => range.value), [0, 40]);
    await assert.rejects(page.evaluate(() => range.set([40, 10])), /RangeError/);
    await page.evaluate(() => form.reset());
    assert.deepEqual(await page.evaluate(() => range.value), [20, 60]);
    assert.equal(await page.locator("output").textContent(), "£20 – £60");
    assert.equal(await low.getAttribute("aria-valuemax"), "60");
    await page.evaluate(() => range.setDisabled(true));
    assert.deepEqual(await page.evaluate(() => [...new FormData(form)]), []);
    await page.evaluate(() => range.destroy());
    assert.equal(await page.locator("input").count(), 0);
  });

uiTest("Clicking reset restores currency validity, date limits and slider bounds after native reset",
  ["date-range-picker", "currency-input", "range-slider"], async page => {
    await addForm(page);
    await page.evaluate(() => {
      const dates = CapillaryDateRangePicker(document.querySelector("#date-range-picker"), {
        label: "Travel", value: ["2028-03-01", "2028-03-10"],
      });
      const cost = CapillaryCurrencyInput(document.querySelector("#currency-input"), {
        label: "Cost", currency: "CHF", locale: "en-GB", value: -1200.5, max: 0, name: "cost",
      });
      const range = CapillaryRangeSlider(document.querySelector("#range-slider"), {
        label: "Budget", value: [15, 45],
      });
      dates.set(["2028-03-15", "2028-03-20"]);
      cost.set(25);
      range.set([80, 90]);
      const button = document.createElement("button");
      button.type = "reset";
      button.textContent = "Reset";
      form.append(button);
    });
    const reset = page.getByRole("button", { name: "Reset" });
    await page.evaluate(() => form.addEventListener("reset", event => event.preventDefault(), { once: true }));
    await reset.click();
    assert.equal(await page.evaluate(() => new FormData(form).get("cost")), "25.00");
    await reset.click();
    await page.waitForFunction(() => document.querySelector("#range-slider input").getAttribute("aria-valuemax") === "45");
    assert.equal(await page.getByLabel("End date").getAttribute("min"), "2028-03-01");
    assert.deepEqual(await page.evaluate(() => [new FormData(form).get("cost"), form.checkValidity()]), ["-1200.50", true]);
  });
