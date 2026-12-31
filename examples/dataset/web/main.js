"use strict";
const $ = selector => document.querySelector(selector);
let offset = 0, latest = 0;
const limit = 100;
const parcels = capillary.dataset("parcels");
const format = n => n.toLocaleString("en-GB");
async function show(start) {
  const request = ++latest;
  const depot = $("#depot").value, order = $("#order").value;
  $("#prev").disabled = $("#next").disabled = true;
  try {
    const {total, rows, sum} = await parcels.query({
      offset: start, limit, sum: "grams", filter: depot ? { depot } : {},
      ...(order && {sort: "grams", direction: order})
    });
    if (latest !== request) return;
    offset = start;
    $("tbody").replaceChildren(...rows.map(({reference, depot, grams}) => {
      const row = document.createElement("tr");
      for (const value of [reference, depot, format(grams) + " g"]) row.insertCell().textContent = value;
      return row;
    }));
    $("main").scrollTop = 0;
    $("#summary").textContent = format(total) + " parcels · " + format(sum / 1000) + " kg";
    $("#position").textContent = format(start + 1) + "–" + format(start + rows.length) + " of " + format(total);
    $("#prev").disabled = !offset;
    $("#next").disabled = offset + limit >= total;
  } catch (error) {
    if (latest === request) $("#summary").textContent = error.message;
  }
}
$("#prev").onclick = () => show(Math.max(0, offset - limit));
$("#next").onclick = () => show(offset + limit);
$("#depot").onchange = $("#order").onchange = () => show(0);
show(0);
