const toggle = document.querySelector("#toggle");
const timer = document.querySelector("[role=timer]");
toggle.click();
for (let i = 0; i < 100 && timer.textContent === "25:00"; i++)
  await new Promise(resolve => setTimeout(resolve, 30));
toggle.click();
if (timer.textContent === "25:00" || toggle.textContent !== "Resume") throw new Error("Countdown did not pause");
toggle.click();
await capillaryTest.menu("reset");
for (let i = 0; i < 100 && toggle.textContent !== "Start"; i++)
  await new Promise(resolve => setTimeout(resolve, 20));
if (timer.textContent !== "25:00" || toggle.textContent !== "Start") throw new Error("Menu reset failed");
return { timer: true };
