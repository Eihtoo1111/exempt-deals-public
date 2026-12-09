/* =====================================================================
   app.js — everything the page does after it loads
   =====================================================================

   HOW THIS FILE IS ORGANISED (read top to bottom)

     1. Settings              numbers you might want to change
     2. Page state            what the page currently remembers
     3. Formatting helpers    turn numbers/dates into nice text
     4. Start-up              load deals.json and fill the dropdowns
     5. Filters & web address keep filters and the URL in sync
     6. Summary boxes         Deals / Capital raised / Median / Issuers
     7. Chart helpers         small tools the two charts share
     8. Chart: by year
     9. Chart: by province
    10. Deals table           sorting + pages of 25 rows
    11. Deal pop-up           details shown when a row is clicked

   The page never talks to the database. It only reads one file,
   data/deals.json, which the export script creates.
   ===================================================================== */

"use strict";


/* ---------------------------------------------------------------------
   1. SETTINGS
   --------------------------------------------------------------------- */

const PAGE_SIZE = 25;                            // rows shown per table page
const DATA_FILE = "data/deals.json";             // file made by export_public_data.py
const SVG_NS = "http://www.w3.org/2000/svg";     // needed to draw charts in code

// Shortcut: $("f-q") is the same as document.getElementById("f-q")
function $(id) {
  return document.getElementById(id);
}


/* ---------------------------------------------------------------------
   2. PAGE STATE — what the page remembers while someone uses it
   --------------------------------------------------------------------- */

const state = {
  all: [],          // every deal from deals.json
  filtered: [],     // the deals that match the current filters
  years: [],        // list of years that have deals, e.g. [2017, ..., 2026]

  // current filter values ("" means "All")
  f: { q: "", from: "", to: "", prov: "", sector: "", type: "", exm: "" },

  sort: { key: "date", dir: -1 },   // table sort: column name, 1 = A→Z, -1 = Z→A
  page: 0,                          // table page number (0 = first page)
};

// Which filter value belongs to which dropdown/box in index.html
const FILTER_IDS = {
  q: "f-q",            // search box
  from: "f-from",      // year from
  to: "f-to",          // year to
  prov: "f-prov",      // province
  sector: "f-sector",  // sector
  type: "f-type",      // deal type
  exm: "f-exm",        // exemption
};


/* ---------------------------------------------------------------------
   3. FORMATTING HELPERS
   --------------------------------------------------------------------- */

// Makes text safe to put inside HTML (stops a deal title like
// "<script>" from being run as code). Use it on ALL data shown on screen.
function esc(text) {
  const replacements = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text ?? "").replace(/[&<>"']/g, (ch) => replacements[ch]);
}

// $1,234,567 (full dollar amount, no cents)
const fmtFull = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  maximumFractionDigits: 0,
});

// 1,234 (whole number with commas)
const fmtInt = new Intl.NumberFormat("en-CA");

// Short money: $10.5B, $3.2M, $450K
function money(value) {
  if (value == null) return "–";
  const size = Math.abs(value);
  if (size >= 1e9) return "$" + (value / 1e9).toFixed(size >= 1e11 ? 0 : 1) + "B";
  if (size >= 1e6) return "$" + (value / 1e6).toFixed(size >= 1e8 ? 0 : 1) + "M";
  if (size >= 1e3) return "$" + Math.round(value / 1e3) + "K";
  return "$" + Math.round(value);
}

// "2026-05-29" -> "May 29, 2026"
function fmtDate(isoDate) {
  const d = new Date(isoDate + "T12:00:00");   // midday avoids time-zone date shifts
  return d.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" });
}


/* ---------------------------------------------------------------------
   4. START-UP — runs once when the page opens
   --------------------------------------------------------------------- */

async function init() {
  // Step 1: download the data file
  let data;
  try {
    const response = await fetch(DATA_FILE, { cache: "no-cache" });
    if (!response.ok) throw new Error(response.status);
    data = await response.json();
  } catch (error) {
    document.querySelector("main").insertAdjacentHTML("afterbegin",
      '<p class="card">The data could not be loaded. Please try again later.</p>');
    return;
  }

  // Step 2: show the yellow "demo data" bar if this is sample data
  if (data.sample) {
    $("sample-banner").hidden = false;
  }

  // Step 3: show "Updated <date>." under the title
  const updated = new Date(data.generated_at).toLocaleDateString("en-CA",
    { year: "numeric", month: "long", day: "numeric" });
  $("updated").textContent = "Updated " + updated + ".";

  // Step 4: add a few helper fields to each deal so filtering is fast
  state.all = data.deals.map((deal) => {
    const advisorNames = (deal.advisors || []).map((a) => a.name);
    const exemptionNames = (deal.exemptions || []).map((x) => x.name);
    return {
      ...deal,
      year: Number(deal.date.slice(0, 4)),                       // 2026
      _search: [deal.title, deal.issuer, ...advisorNames].join(" ").toLowerCase(),
      _exemptions: new Set(exemptionNames),
    };
  });

  // Step 5: fill the dropdowns with the values found in the data
  state.years = uniqueSorted(state.all.map((d) => d.year)).sort((a, b) => a - b);
  fillSelect($("f-from"), state.years, true);
  fillSelect($("f-to"), state.years, true);
  fillSelect($("f-prov"), uniqueSorted(state.all.map((d) => d.province)));
  fillSelect($("f-sector"), uniqueSorted(state.all.map((d) => d.sector)));
  fillSelect($("f-type"), uniqueSorted(state.all.map((d) => d.type)));
  fillSelect($("f-exm"), uniqueSorted(state.all.flatMap((d) => [...d._exemptions])));

  // Step 6: apply any filters already in the web address, hook up buttons, draw
  readFiltersFromUrl();
  bindControls();
  update();
}

// List of distinct, non-empty values, A→Z
function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort();
}

// Add <option>s to a dropdown. replaceAll=true clears it first
// (used for the year boxes, which have no "All" option).
function fillSelect(select, values, replaceAll = false) {
  if (replaceAll) select.innerHTML = "";
  for (const value of values) {
    select.add(new Option(value, value));
  }
}


/* ---------------------------------------------------------------------
   5. FILTERS & WEB ADDRESS
   Filters are saved in the URL (e.g. ?prov=Ontario&q=gold) so a
   filtered view can be bookmarked or sent as a link.
   --------------------------------------------------------------------- */

// Read filters from the URL when the page opens
function readFiltersFromUrl() {
  const params = new URLSearchParams(location.search);
  for (const key of Object.keys(state.f)) {
    state.f[key] = params.get(key) || "";
  }

  // Year range defaults to "all years" if missing or invalid
  const years = state.years.map(String);
  if (!years.includes(state.f.from)) state.f.from = years[0];
  if (!years.includes(state.f.to)) state.f.to = years[years.length - 1];

  // Put the values into the dropdowns
  for (const [key, id] of Object.entries(FILTER_IDS)) {
    $(id).value = state.f[key];
  }

  // If a URL value isn't a real option (e.g. a typo), ignore it
  for (const key of ["prov", "sector", "type", "exm"]) {
    if ($(FILTER_IDS[key]).value !== state.f[key]) state.f[key] = "";
  }
}

// Write the current filters into the URL (without reloading the page)
function writeFiltersToUrl() {
  const params = new URLSearchParams();
  const firstYear = state.years[0];
  const lastYear = state.years[state.years.length - 1];

  for (const [key, value] of Object.entries(state.f)) {
    if (!value) continue;                                 // skip "All"
    if (key === "from" && Number(value) === firstYear) continue;   // skip defaults
    if (key === "to" && Number(value) === lastYear) continue;
    params.set(key, value);
  }

  const query = params.toString();
  history.replaceState(null, "", query ? "?" + query : location.pathname);
}

// Connect the search box, dropdowns and buttons to the code
function bindControls() {
  // Search box: wait 150 ms after typing stops, then filter
  let typingTimer;
  $("f-q").addEventListener("input", (event) => {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => setFilter("q", event.target.value.trim()), 150);
  });

  // Dropdowns: filter as soon as a value is picked
  for (const key of ["from", "to", "prov", "sector", "type", "exm"]) {
    $(FILTER_IDS[key]).addEventListener("change", (event) => setFilter(key, event.target.value));
  }

  // Reset button: back to all years, everything "All"
  $("f-reset").addEventListener("click", () => {
    state.f = {
      q: "", prov: "", sector: "", type: "", exm: "",
      from: String(state.years[0]),
      to: String(state.years[state.years.length - 1]),
    };
    for (const [key, id] of Object.entries(FILTER_IDS)) {
      $(id).value = state.f[key];
    }
    state.page = 0;
    update();
  });

  // Table headers: click to sort, click again to reverse
  document.querySelectorAll("#deals-table th[data-sort] button").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.parentElement.dataset.sort;
      if (state.sort.key === key) {
        state.sort.dir = -state.sort.dir;                 // same column: flip direction
      } else {
        const biggestFirst = key === "date" || key === "size_cad";
        state.sort = { key, dir: biggestFirst ? -1 : 1 };
      }
      state.page = 0;
      renderTable();
    });
  });

  // Previous / Next page buttons
  $("p-prev").addEventListener("click", () => { state.page--; renderTable(); });
  $("p-next").addEventListener("click", () => { state.page++; renderTable(); });
}

// Change one filter, keep the year range sensible, then redraw
function setFilter(key, value) {
  state.f[key] = value;

  // If "From" is after "To" (or the other way), move the other box to match
  if (key === "from" && Number(state.f.from) > Number(state.f.to)) {
    state.f.to = value;
    $("f-to").value = value;
  }
  if (key === "to" && Number(state.f.to) < Number(state.f.from)) {
    state.f.from = value;
    $("f-from").value = value;
  }

  $(FILTER_IDS[key]).value = value;
  state.page = 0;
  update();
}

// Keep only the deals that pass every filter
function applyFilters() {
  const f = state.f;
  const search = f.q.toLowerCase();
  const fromYear = Number(f.from);
  const toYear = Number(f.to);

  state.filtered = state.all.filter((deal) => {
    if (deal.year < fromYear || deal.year > toYear) return false;
    if (f.prov && deal.province !== f.prov) return false;
    if (f.sector && deal.sector !== f.sector) return false;
    if (f.type && deal.type !== f.type) return false;
    if (f.exm && !deal._exemptions.has(f.exm)) return false;
    if (search && !deal._search.includes(search)) return false;
    return true;
  });
}

// Redraw everything after any filter change
function update() {
  applyFilters();
  writeFiltersToUrl();
  renderKpis();
  renderYearChart();
  renderProvinceChart();
  renderTable();
}


/* ---------------------------------------------------------------------
   6. SUMMARY BOXES (the four numbers under the filters)
   --------------------------------------------------------------------- */

function renderKpis() {
  const deals = state.filtered;
  const sizes = deals.map((d) => d.size_cad).sort((a, b) => a - b);
  const total = sizes.reduce((sum, size) => sum + size, 0);

  // Median = middle value (or average of the two middle values)
  let median = null;
  if (sizes.length > 0) {
    const middle = Math.floor(sizes.length / 2);
    median = sizes.length % 2 === 1 ? sizes[middle] : (sizes[middle - 1] + sizes[middle]) / 2;
  }

  // Count distinct issuers (fall back to the deal title if no issuer)
  const issuerCount = new Set(deals.map((d) => d.issuer || d.title)).size;

  $("k-deals").textContent = fmtInt.format(deals.length);
  $("k-total").textContent = deals.length ? money(total) : "–";
  $("k-total").title = fmtFull.format(total);     // exact amount on mouse-over
  $("k-median").textContent = money(median);
  $("k-issuers").textContent = fmtInt.format(issuerCount);
}


/* ---------------------------------------------------------------------
   7. CHART HELPERS (shared by both charts)
   --------------------------------------------------------------------- */

// Create an SVG shape, e.g. svgEl("rect", { x: 0, y: 0 }, parent)
function svgEl(tag, attributes = {}, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  if (parent) parent.appendChild(node);
  return node;
}

// Round the top of the axis up to a tidy number (e.g. 1.37B -> 2B, 2.3B -> 2.5B)
function niceMax(value) {
  if (value <= 0) return 1;
  const power = Math.pow(10, Math.floor(Math.log10(value)));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= value) return step * power;
  }
  return 10 * power;
}

// Shape of an upright bar: rounded top corners, flat bottom
function columnPath(x, y, width, height) {
  const r = Math.min(4, height, width / 2);
  return `M${x},${y + height} V${y + r} Q${x},${y} ${x + r},${y} ` +
         `H${x + width - r} Q${x + width},${y} ${x + width},${y + r} V${y + height} Z`;
}

// Shape of a sideways bar: rounded right end, flat left
function barPath(x, y, width, height) {
  const r = Math.min(4, width, height / 2);
  return `M${x},${y} H${x + width - r} Q${x + width},${y} ${x + width},${y + r} ` +
         `V${y + height - r} Q${x + width},${y + height} ${x + width - r},${y + height} H${x} Z`;
}

// Tooltip: the small box that follows the mouse over a bar
const tooltip = $("tooltip");

function showTooltip(event, html) {
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  const box = tooltip.getBoundingClientRect();

  let x, y;
  if (event.type.startsWith("mouse")) {          // mouse: next to the pointer
    x = event.clientX + 14;
    y = event.clientY + 14;
  } else {                                        // keyboard: next to the bar
    const bar = event.currentTarget.getBoundingClientRect();
    x = bar.right + 8;
    y = bar.top;
  }

  // keep it inside the window
  tooltip.style.left = Math.min(x, innerWidth - box.width - 8) + "px";
  tooltip.style.top = Math.min(y, innerHeight - box.height - 8) + "px";
}

function hideTooltip() {
  tooltip.hidden = true;
}

// Make one bar respond to mouse, keyboard (Tab + Enter) and clicks
function makeInteractive(group, label, tooltipHtml, onClick) {
  group.setAttribute("tabindex", "0");          // reachable with Tab key
  group.setAttribute("role", "button");
  group.setAttribute("aria-label", label);      // read out by screen readers

  const highlight = (event) => { group.classList.add("hover"); showTooltip(event, tooltipHtml); };
  const unhighlight = () => { group.classList.remove("hover"); hideTooltip(); };

  group.addEventListener("mouseenter", highlight);
  group.addEventListener("mousemove", (event) => showTooltip(event, tooltipHtml));
  group.addEventListener("mouseleave", unhighlight);
  group.addEventListener("focus", highlight);
  group.addEventListener("blur", unhighlight);
  group.addEventListener("click", () => { hideTooltip(); onClick(); });
  group.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      hideTooltip();
      onClick();
    }
  });
}

// Add up deal sizes per group, e.g. per year or per province
// Returns a Map: key -> { total: dollars, n: number of deals }
function totalsBy(deals, field) {
  const totals = new Map();
  for (const deal of deals) {
    const key = deal[field] ?? "Unspecified";
    const entry = totals.get(key) || { total: 0, n: 0 };
    entry.total += deal.size_cad;
    entry.n += 1;
    totals.set(key, entry);
  }
  return totals;
}

// The "Show data" table under each chart (for screen readers / exact numbers)
function renderDataTable(target, headers, rows) {
  const head = headers
    .map((h, i) => `<th${i > 0 ? ' class="num"' : ""}>${esc(h)}</th>`)
    .join("");
  const body = rows
    .map((row) => "<tr>" + row
      .map((cell, i) => `<td${i > 0 ? ' class="num"' : ""}>${esc(cell)}</td>`)
      .join("") + "</tr>")
    .join("");
  target.innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}


/* ---------------------------------------------------------------------
   8. CHART: CAPITAL RAISED BY YEAR (upright bars)
   Clicking a year filters to that year; clicking again shows all years.
   --------------------------------------------------------------------- */

function renderYearChart() {
  const box = $("chart-year");
  box.innerHTML = "";

  // Data: one entry per year in the selected range (0 if no deals)
  const fromYear = Number(state.f.from);
  const toYear = Number(state.f.to);
  const years = state.years.filter((y) => y >= fromYear && y <= toYear);
  const totals = totalsBy(state.filtered, "year");
  const series = years.map((year) => ({ year, ...(totals.get(year) || { total: 0, n: 0 }) }));

  // Size of the drawing area (in SVG units; it scales to fit the card)
  const W = 560, H = 260;                       // whole chart
  const LEFT = 48, RIGHT = 8, TOP = 10, BOTTOM = 26;   // space for axis labels
  const plotW = W - LEFT - RIGHT;
  const plotH = H - TOP - BOTTOM;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` }, box);

  // Grid lines + dollar labels on the left (0, ¼, ½, ¾, max)
  const max = niceMax(Math.max(0, ...series.map((s) => s.total)));
  const grid = svgEl("g", { class: "grid" }, svg);
  const axis = svgEl("g", { class: "axis" }, svg);
  for (let i = 0; i <= 4; i++) {
    const value = (max / 4) * i;
    const y = TOP + plotH - (plotH * i) / 4;
    svgEl("line", { x1: LEFT, x2: W - RIGHT, y1: y, y2: y }, grid);
    const label = svgEl("text", { x: LEFT - 8, y: y + 4, "text-anchor": "end" }, axis);
    label.textContent = i === 0 ? "$0" : money(value);
  }

  // One bar per year
  const slotW = plotW / Math.max(series.length, 1);   // space for each year
  const barW = Math.min(24, slotW * 0.6);             // bar never thicker than 24
  const oneYearSelected = fromYear === toYear;

  series.forEach((s, i) => {
    const centerX = LEFT + slotW * i + slotW / 2;
    const barH = (s.total / max) * plotH;
    const group = svgEl("g", {}, svg);

    if (barH > 0) {
      svgEl("path", {
        class: "bar" + (oneYearSelected ? " active" : ""),
        d: columnPath(centerX - barW / 2, TOP + plotH - barH, barW, barH),
      }, group);
    }
    // invisible full-height box so the whole column is easy to hover/click
    svgEl("rect", { class: "hit", x: centerX - slotW / 2, y: TOP, width: slotW, height: plotH }, group);

    // year label under the bar ('19 style if many years)
    const yearLabel = svgEl("text", { x: centerX, y: H - 8, "text-anchor": "middle", class: "lbl" }, svg);
    yearLabel.textContent = series.length > 12 ? "’" + String(s.year).slice(2) : s.year;

    const tip = `<strong>${s.year}</strong>${esc(money(s.total))} raised<br>${fmtInt.format(s.n)} deals`;
    const label = `${s.year}: ${money(s.total)} across ${s.n} deals. Filter to this year.`;

    makeInteractive(group, label, tip, () => {
      if (oneYearSelected) {
        // already filtered to one year -> go back to all years
        setFilter("from", String(state.years[0]));
        setFilter("to", String(state.years[state.years.length - 1]));
      } else {
        // filter to just this year
        state.f.from = String(s.year);
        state.f.to = String(s.year);
        $("f-from").value = String(s.year);
        $("f-to").value = String(s.year);
        state.page = 0;
        update();
      }
    });
  });

  box.setAttribute("aria-label",
    `Column chart of capital raised by year, ${years[0]} to ${years[years.length - 1]}.`);
  renderDataTable($("table-year"), ["Year", "Deals", "Capital raised (CAD)"],
    series.map((s) => [s.year, fmtInt.format(s.n), fmtFull.format(s.total)]));
}


/* ---------------------------------------------------------------------
   9. CHART: CAPITAL RAISED BY PROVINCE (sideways bars, top 10)
   Clicking a province filters to it; clicking again removes the filter.
   --------------------------------------------------------------------- */

function renderProvinceChart() {
  const box = $("chart-prov");
  box.innerHTML = "";

  // Data: provinces sorted biggest first; chart shows the top 10
  const all = [...totalsBy(state.filtered, "province")]
    .map(([name, t]) => ({ name, ...t }))
    .sort((a, b) => b.total - a.total);
  const top = all.slice(0, 10);

  // Layout
  const ROW_H = 24;        // height of each row
  const BAR_H = 14;        // thickness of each bar
  const LABEL_W = 150;     // space for province names on the left
  const VALUE_W = 56;      // space for "$3.0B" after the bar
  const W = 560;
  const H = Math.max(top.length, 1) * ROW_H + 4;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}` }, box);

  if (top.length === 0) {
    const msg = svgEl("text", { x: W / 2, y: 18, "text-anchor": "middle", class: "empty" }, svg);
    msg.textContent = "No deals match these filters.";
  }

  const max = Math.max(1, ...top.map((p) => p.total));
  const maxBarW = W - LABEL_W - VALUE_W;

  top.forEach((p, i) => {
    const y = i * ROW_H + 4;
    const barW = Math.max(1, (p.total / max) * maxBarW);
    const group = svgEl("g", {}, svg);

    svgEl("path", {
      class: "bar" + (state.f.prov === p.name ? " active" : ""),
      d: barPath(LABEL_W, y + (ROW_H - BAR_H) / 2 - 2, barW, BAR_H),
    }, group);
    // invisible full-width box so the whole row is easy to hover/click
    svgEl("rect", { class: "hit", x: 0, y: y - 2, width: W, height: ROW_H }, group);

    // province name (shortened if very long) and amount
    const shortName = p.name.length > 22 ? p.name.slice(0, 21) + "…" : p.name;
    svgEl("text", { x: LABEL_W - 10, y: y + ROW_H / 2 + 2, "text-anchor": "end", class: "lbl-strong" }, svg)
      .textContent = shortName;
    svgEl("text", { x: LABEL_W + barW + 6, y: y + ROW_H / 2 + 2, class: "lbl" }, svg)
      .textContent = money(p.total);

    const tip = `<strong>${esc(p.name)}</strong>${esc(money(p.total))} raised<br>${fmtInt.format(p.n)} deals`;
    const label = `${p.name}: ${money(p.total)} across ${p.n} deals. Filter to this province.`;
    makeInteractive(group, label, tip, () => {
      setFilter("prov", state.f.prov === p.name ? "" : p.name);   // toggle
    });
  });

  box.setAttribute("aria-label", "Bar chart of capital raised by issuer province, top 10.");
  renderDataTable($("table-prov"), ["Province", "Deals", "Capital raised (CAD)"],
    all.map((p) => [p.name, fmtInt.format(p.n), fmtFull.format(p.total)]));
}


/* ---------------------------------------------------------------------
   10. DEALS TABLE — sorted, 25 rows per page, click a row for details
   --------------------------------------------------------------------- */

function renderTable() {
  // Sort a copy of the filtered deals
  const { key, dir } = state.sort;
  const rows = [...state.filtered].sort((a, b) => {
    const x = a[key] ?? "";
    const y = b[key] ?? "";
    if (x < y) return -dir;
    if (x > y) return dir;
    return b.id - a.id;               // tie-breaker so the order is stable
  });

  // Show the ▲ / ▼ arrow on the sorted column only
  document.querySelectorAll("#deals-table th[data-sort]").forEach((th) => {
    if (th.dataset.sort === key) {
      th.setAttribute("aria-sort", dir > 0 ? "ascending" : "descending");
    } else {
      th.removeAttribute("aria-sort");
    }
  });

  // Work out which rows are on the current page
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(Math.max(state.page, 0), pageCount - 1);
  const pageRows = rows.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

  // Build the table rows (esc() keeps the data from being run as code)
  const tbody = document.querySelector("#deals-table tbody");
  if (pageRows.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="7">No deals match these filters.</td></tr>';
  } else {
    tbody.innerHTML = pageRows.map((d) => `
      <tr tabindex="0" data-id="${d.id}">
        <td>${esc(fmtDate(d.date))}</td>
        <td class="issuer">${esc(d.issuer || d.title)}</td>
        <td>${esc(d.province || "–")}</td>
        <td>${esc(d.sector || "–")}</td>
        <td>${esc(d.type)}</td>
        <td>${esc(d.exchange || "–")}</td>
        <td class="num">${esc(fmtFull.format(d.size_cad))}</td>
      </tr>`).join("");
  }

  // Click (or Enter key) on a row opens the deal pop-up
  tbody.querySelectorAll("tr[data-id]").forEach((tr) => {
    const open = () => openDeal(Number(tr.dataset.id));
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
  });

  // "52 matching", "Page 1 of 3", and grey out Previous/Next at the ends
  $("result-count").textContent = `${fmtInt.format(rows.length)} matching`;
  $("p-info").textContent = `Page ${state.page + 1} of ${pageCount}`;
  $("p-prev").disabled = state.page === 0;
  $("p-next").disabled = state.page >= pageCount - 1;
}


/* ---------------------------------------------------------------------
   11. DEAL POP-UP — full details of one deal
   --------------------------------------------------------------------- */

function openDeal(id) {
  const d = state.all.find((deal) => deal.id === id);
  if (!d) return;

  // One "label: value" line; skipped when the value is empty
  function fact(label, value) {
    if (value == null || value === "") return "";
    return `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`;
  }

  const exemptions = d.exemptions || [];
  const advisors = d.advisors || [];

  // Optional lines
  const equityDebt = d.equity_cad != null && d.debt_cad != null
    ? fact("Equity / debt", `${fmtFull.format(d.equity_cad)} / ${fmtFull.format(d.debt_cad)}`)
    : "";
  const assetProvince = d.asset_province && d.asset_province !== d.province
    ? fact("Primary asset", d.asset_province)
    : "";
  const fxRate = d.fx ? fact("FX rate to CAD", d.fx) : "";

  // Exemptions table (only if the deal has any)
  let exemptionsHtml = "";
  if (exemptions.length > 0) {
    const rows = exemptions.map((x) => `
      <tr>
        <td>${esc(x.name)}</td>
        <td>${esc(x.jurisdiction)}</td>
        <td class="num">${esc(fmtFull.format(x.amount_cad))}</td>
      </tr>`).join("");
    exemptionsHtml = `
      <h3>Exemptions relied on</h3>
      <table>
        <thead><tr><th>Exemption</th><th>Jurisdiction</th><th class="num">Amount (CAD)</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  // Advisors list (only if the deal has any)
  let advisorsHtml = "";
  if (advisors.length > 0) {
    advisorsHtml = `<h3>Advisors</h3>
      <dl class="facts">${advisors.map((a) => fact(a.role, a.name)).join("")}</dl>`;
  }

  $("deal-detail").innerHTML = `
    <h2 id="d-title">${esc(d.issuer || d.title)}</h2>
    <p class="dlg-sub">${esc(d.title)}</p>
    <dl class="facts">
      ${fact("Closed", fmtDate(d.date))}
      ${fact("Size", fmtFull.format(d.size_cad))}
      ${equityDebt}
      ${fact("Deal type", d.type)}
      ${fact("Exchange", d.exchange)}
      ${fact("Issuer province", d.province)}
      ${assetProvince}
      ${fact("Sector", [d.sector, d.vertical].filter(Boolean).join(" · "))}
      ${fxRate}
    </dl>
    ${exemptionsHtml}
    ${advisorsHtml}`;

  $("deal-dialog").showModal();
}


/* ---------------------------------------------------------------------
   Go!
   --------------------------------------------------------------------- */
init();
