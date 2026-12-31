(() => {
  "use strict";
  let sequence = 0;
  globalThis.CapillaryCurrencyInput = function CapillaryCurrencyInput(host, options) {
    const { label, name, currency, locale, value = null, min, max, required, disabled, hint, onChange } = options;
    const money = new Intl.NumberFormat(locale, { style: "currency", currency });
    const { maximumFractionDigits: scale, numberingSystem, currency: code } = money.resolvedOptions();
    const decimal = new Intl.NumberFormat(locale, { numberingSystem, maximumFractionDigits: scale });
    const edit = new Intl.NumberFormat(locale, { numberingSystem, maximumFractionDigits: scale, useGrouping: false });
    const parts = decimal.formatToParts(-123456.7);
    const token = type => parts.find(part => part.type === type)?.value;
    const separator = token("decimal");
    const minus = token("minusSign");
    const group = token("group")?.replace(/\s/g, " ");
    const symbol = money.formatToParts(1).find(part => part.type === "currency").value;
    const digits = Array.from({ length: 10 }, (_, index) => edit.format(index));

    function canonical(amount) {
      if (amount === null) return "";
      if (!Number.isFinite(amount) || Math.abs(amount) * 10 ** scale > Number.MAX_SAFE_INTEGER ||
          Number(amount.toFixed(scale)) !== amount) {
        throw new RangeError("Invalid amount or too many decimal places for " + code + ".");
      }
      return amount.toFixed(scale);
    }
    if (min !== undefined) canonical(min);
    if (max !== undefined) canonical(max);
    if (min > max) throw new RangeError("Minimum exceeds maximum.");

    // Accept ungrouped edits and pasted amounts in the configured locale. Never
    // strip an ambiguous grouping separator without checking its placement.
    function clean(text) {
      return text.replace(/[\u061c\u200e\u200f]/g, "").trim().replace(/\s/g, " ");
    }
    function parse(text) {
      const source = clean(text);
      if (!text) return null;
      const withSymbol = source.includes(symbol);
      let raw = withSymbol ? source.replace(symbol, "").replaceAll(" ", "") : source;
      digits.forEach((digit, index) => { raw = raw.replaceAll(digit, String(index)); });
      if (group) raw = raw.replaceAll(group, "");
      if (separator) raw = raw.replace(separator, ".");
      if (minus) raw = raw.replace(minus, "-");
      if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(raw) || (raw.split(".")[1]?.length || 0) > scale) return NaN;
      const number = Number(raw);
      if (Math.abs(number) * 10 ** scale > Number.MAX_SAFE_INTEGER) return NaN;
      if (withSymbol && clean(money.format(number)) !== source) return NaN;
      if (!withSymbol && group && source.includes(group)) {
        const [whole, fraction = ""] = source.split(separator);
        if (fraction.includes(group) || whole !== clean(decimal.format(Math.trunc(number)))) return NaN;
      }
      return number;
    }

    const doc = host.ownerDocument;
    const root = doc.createElement("div");
    root.className = "cui-currency-input cui-label";
    const caption = doc.createElement("label");
    caption.textContent = label + " (" + code + ")" + (required ? " (required)" : "");
    const input = doc.createElement("input");
    input.id = caption.htmlFor = "cui-currency-input-" + ++sequence;
    input.className = "cui-input";
    input.inputMode = "decimal";
    input.required = !!required;
    input.dir = "auto";
    // A hidden text field has separate live and default values for native reset.
    const submission = doc.createElement("input");
    submission.hidden = true;
    submission.defaultValue = canonical(value);
    if (name) submission.name = name;
    input.defaultValue = value === null ? "" : money.format(value);
    input.disabled = submission.disabled = !!disabled;
    root.append(caption, input, submission);
    if (hint) {
      const help = doc.createElement("span");
      help.id = input.id + "-hint";
      help.className = "cui-hint";
      help.textContent = hint;
      root.append(help);
    }
    const error = doc.createElement("output");
    error.className = "cui-error";
    error.id = input.id + "-error";
    root.append(error);
    input.setAttribute("aria-describedby", hint ? input.id + "-hint " + error.id : error.id);

    const events = new AbortController();
    const { signal } = events;
    function read() { return submission.value === "" ? null : Number(submission.value); }
    function show() {
      const amount = read();
      input.value = amount === null ? "" : (input.matches(":focus") ? edit : money).format(amount);
    }
    function update(reveal = false) {
      const amount = parse(input.value);
      let message = "";
      if (Number.isNaN(amount)) message = "Enter an amount such as " + edit.format(1234.56) + ".";
      else if (amount !== null && amount < min) message = "Enter at least " + money.format(min) + ".";
      else if (amount !== null && amount > max) message = "Enter at most " + money.format(max) + ".";
      submission.value = Number.isNaN(amount) ? "" : canonical(amount);
      input.setCustomValidity(message);
      if (reveal || error.value) error.value = input.validationMessage;
      return !input.willValidate || input.validity.valid;
    }
    function validate() { return update(true); }
    input.addEventListener("invalid", validate, { signal });
    input.addEventListener("focus", () => {
      if (read() !== null) {
        show();
        input.select();
      }
    }, { signal });
    input.addEventListener("input", () => {
      update();
      onChange?.(read());
    }, { signal });
    input.addEventListener("blur", () => {
      validate();
      if (read() !== null) show();
    }, { signal });
    host.replaceChildren(root);
    update();
    // A reset button may yield to microtasks during event dispatch, before
    // the browser has restored the defaults. Wait one task in that case.
    let resetTimer;
    input.form?.addEventListener("reset", event => queueMicrotask(() => {
      if (signal.aborted) return;
      function sync() {
        if (event.defaultPrevented) return;
        show();
        update();
      }
      clearTimeout(resetTimer);
      if (event.eventPhase) resetTimer = setTimeout(sync, 0);
      else sync();
    }), { signal });

    return {
      element: input,
      get value() { return read(); },
      set(next) {
        if (signal.aborted) return;
        submission.value = canonical(next);
        show();
        update();
      },
      setDisabled(next) {
        if (signal.aborted) return;
        input.disabled = submission.disabled = next;
        update();
      },
      validate,
      focus() { input.focus(); },
      destroy() { events.abort(); clearTimeout(resetTimer); root.remove(); },
    };
  };
})();
