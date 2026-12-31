import assert from "node:assert/strict";
import { appLock } from "../renderer/index.js";

let wall = 0, tick = 0, timer;
Date.now = () => wall;
Object.defineProperty(globalThis, "performance", { value: { now: () => tick } });
globalThis.setTimeout = (run, ms) => timer = { run, ms };
globalThis.clearTimeout = id => { if (id === timer) timer = undefined; };

const listeners = new Map();
function listen(name, handler, { signal }) {
  listeners.set(name, handler);
  signal.addEventListener("abort", () => listeners.delete(name));
}
globalThis.document = { hidden: false, addEventListener: listen };
globalThis.addEventListener = listen;
const activity = (props = {}) => listeners.get("keydown")({ isTrusted: true, ...props });

const calls = [], changes = [];
let power, result = true;
const desktop = {
  app: { platform: "windows" },
  presence: {
    onPowerChange(handler) { power = handler; return () => { power = undefined; }; },
    async verify(reason) { calls.push(reason); return result; },
  },
};
const options = { idleMs: 100, reason: "Open vault", onChange: (...args) => changes.push(args) };
for (const idleMs of [0, -1, 0.5, "2", 2147483648, NaN])
  assert.throws(() => appLock({ ...options, idleMs }, desktop), RangeError);
for (const reason of ["", " \n", null, "é".repeat(129)])
  assert.throws(() => appLock({ ...options, reason }, desktop), TypeError);
assert.throws(() => appLock(options, {}), /UserPresence/);
assert.throws(() => appLock(options, { ...desktop, app: { platform: "linux" } }), /UserPresence/);
assert.throws(() => appLock(options, { ...desktop, presence: {
  onPowerChange() { throw new Error("powerEvents"); },
} }), /powerEvents/);
assert.equal(listeners.size, 0);

const gate = appLock(options, desktop);
assert.equal(gate.locked, true);
activity();
power("resume");
assert.deepEqual(calls, []);
for (result of [false, null, "true", { verified: true }]) {
  assert.equal(await gate.unlock(), false);
  assert.equal(gate.locked, true);
}
result = Promise.reject(new Error("denied"));
await assert.rejects(gate.unlock(), /denied/);
assert.equal(gate.locked, true);
result = true;
assert.equal(await gate.unlock(), true);
assert.deepEqual(changes, [[false, "verified"]]);
wall += 60;
activity();
wall += 40;
timer.run();
assert.equal(timer.ms, 60);
wall += 20;
activity({ isTrusted: false });
activity({ repeat: true });
wall += 40;
timer.run();
assert.deepEqual(changes.at(-1), [true, "idle"]);
assert.equal(gate.locked, true);
assert.equal(timer, undefined);

assert.equal(await gate.unlock(), true);
tick += 101;
activity(); // A late event cannot reset an expired deadline.
assert.equal(gate.locked, true);
assert.equal(await gate.unlock(), true);
wall -= 1;
assert.equal(gate.locked, true);
for (const transition of ["suspend", "resume"]) {
  assert.equal(await gate.unlock(), true);
  const before = calls.length;
  power(transition);
  assert.equal(gate.locked, true);
  assert.equal(calls.length, before);
  assert.deepEqual(changes.at(-1), [true, transition]);
}
assert.equal(await gate.unlock(), true);
document.hidden = true;
listeners.get("visibilitychange")();
assert.equal(gate.locked, true);
assert.equal(await gate.unlock(), false);
document.hidden = false;
for (const interrupt of [gate.lock, () => power("suspend"), () => power("resume"),
                         () => listeners.get("pagehide")(), () => wall += 101, gate.dispose]) {
  let finish;
  result = new Promise(resolve => { finish = resolve; });
  const attempt = gate.unlock();
  assert.equal(await gate.unlock(), false);
  interrupt();
  finish(true);
  assert.equal(await attempt, false);
  assert.equal(gate.locked, true);
}
assert.equal(listeners.size, 0);
assert.equal(power, undefined);
assert.equal(await gate.unlock(), false);
gate.dispose();
result = true;
const other = appLock(options, desktop);
assert.equal(await other.unlock(), true);
other.dispose();
assert.equal(other.locked, true);
assert.equal(timer, undefined);
assert.deepEqual(changes.at(-1), [true, "disposed"]);
assert(calls.every(reason => reason === options.reason));
