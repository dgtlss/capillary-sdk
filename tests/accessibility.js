const scans = {};
const until = async condition => {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error("Accessibility test could not reach the expected state");
};
async function scan(name) {
  await new Promise(resolve => setTimeout(resolve, 100));
  const { violations } = await axe.run({
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
  });
  scans[name] = violations.map(({ id, nodes }) => ({
    id, count: nodes.length, target: nodes[0].target, reason: nodes[0].failureSummary,
  }));
}
const studio = capillary.app.id === "dev.capillary.studio";
await until(() => studio ? document.querySelector("#projects") : document.body.dataset.loaded);
for (const theme of ["Light", "Dark"]) {
  await capillaryTest.control("main", "appearance", theme);
  await until(() => document.documentElement.dataset.theme === theme.toLowerCase());
  if (studio) {
    for (const button of document.querySelectorAll("nav button")) {
      button.click();
      await until(() => document.body.dataset.page === button.dataset.page);
      await scan(theme + " " + button.dataset.page);
    }
  } else {
    await scan(theme + " workspace");
    for (const id of ["palette", "add"]) {
      document.getElementById(id).click();
      await until(() => document.querySelector("dialog[open]"));
      await scan(theme + " " + id);
      document.querySelector("dialog[open]").close();
      await until(() => !document.querySelector("dialog[open]"));
    }
  }
}
return scans;
