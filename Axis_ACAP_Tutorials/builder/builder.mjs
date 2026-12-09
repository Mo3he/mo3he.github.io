// The solution builder page: pick components, read the step-by-step guide to
// build the app yourself, and download each step's files or the finished
// reference solution.
//
// Everything happens in the browser, with the same generator the site's
// build and CI use (generate.mjs) and the catalogue made by the site build.
import { generate, resolve, signalsOf } from "./generate.mjs?v=6d82b0170c";
import { Marked } from "./marked.esm.js?v=bf0068ef0c";
import { zip } from "./zip.mjs?v=91b58c1451";

const root = document.getElementById("builder");
const catalogue = await (await fetch(root.dataset.catalogue)).json();
const components = Object.values(catalogue.components).map((c) => c.json);

const SOCS = { artpec7: "ARTPEC-7", artpec8: "ARTPEC-8", artpec9: "ARTPEC-9", cv25: "CV25 (Ambarella)", cv75: "CV75 (Ambarella)" };
const CAMERAS = catalogue.cameras ?? [];
// Groups by what a part does for the reader, not by how it's built.
const GROUPS = [
  { id: "video", title: "Watch the video", hint: "Analyzers: they look at the camera's picture." },
  { id: "sense", title: "Measure and sense", hint: "Readings and inputs that need no video." },
  { id: "decide", title: "Decide", hint: "Rules: turn results into new ones, such as a count into \"present\"." },
  { id: "show", title: "Show on the video", hint: "Draw results on the picture." },
  { id: "switch", title: "Switch things", hint: "Drive the camera's outputs: relays, lights." },
  { id: "send", title: "Send and record", hint: "Events, MQTT, Home Assistant, logs and APIs." },
  { id: "extras", title: "Extras", hint: "A settings page for the whole app." },
];
function groupOf(c) {
  if (c.group) return c.group;
  if (c.role === "analyzer") return "video";
  if (c.role === "source") return "sense";
  if (c.role === "rule") return "decide";
  if (c.role === "page") return "extras";
  if (c.resources?.overlay || c.id.startsWith("overlay-")) return "show";
  if (c.id.startsWith("io-")) return "switch";
  return "send";
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// "Text panel" -> "text panel", but "MQTT" stays "MQTT".
const lowerFirst = (t) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const slug = (t) => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;|&#\d+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// --- The selection, kept in the address so it can be shared -----------------------

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  return {
    components: (p.get("c") || "").split(",").filter((id) => catalogue.components[id]),
    soc: SOCS[p.get("soc")] ? p.get("soc") : "",
    camera: CAMERAS.some((m) => m.id === p.get("cam")) ? p.get("cam") : "",
    appName: /^[a-z][a-z0-9_]{0,30}$/.test(p.get("name") || "") ? p.get("name") : "",
    // The wiring: settings such as Mqtt_Send or Output_Follows, as set.<name>.
    settings: Object.fromEntries([...p].filter(([k]) => /^set\.[A-Z][A-Za-z]*_[A-Za-z]+$/.test(k)).map(([k, v]) => [k.slice(4), v])),
  };
}

function stateQuery(state) {
  const p = new URLSearchParams();
  if (state.components.length) p.set("c", state.components.join(","));
  if (state.camera) p.set("cam", state.camera);
  else if (state.soc) p.set("soc", state.soc);
  if (state.appName) p.set("name", state.appName);
  for (const [name, value] of Object.entries(state.settings ?? {})) p.set(`set.${name}`, value);
  p.set("v", catalogue.version);
  return p.toString();
}

function writeHash(state) {
  history.replaceState(null, "", "#" + stateQuery(state));
}

// The section a shared link points at (#...&s=step-2-add-color-check).
const wantedSection = new URLSearchParams(location.hash.slice(1)).get("s");

let state = readHash();

// --- The guide as HTML ------------------------------------------------------------------

const marked = new Marked({ gfm: true });
marked.use({
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      if (depth === 1) return "";
      const id = slug(text);
      return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${text}</h${depth}>\n`;
    },
    link({ href, tokens }) {
      const external = /^https?:/.test(href) && !href.startsWith("https://axis.mohome.net");
      return `<a href="${esc(href)}"${external ? ' target="_blank" rel="noopener"' : ""}>${this.parser.parseInline(tokens)}</a>`;
    },
    blockquote({ tokens }) {
      const body = this.parser.parse(tokens);
      const alert = body.match(/^<p>\[!(NOTE|TIP|WARNING|IMPORTANT)\]\s*/);
      if (!alert) return `<blockquote>${body}</blockquote>\n`;
      const kind = alert[1].toLowerCase();
      const title = { note: "Note", tip: "Tip", warning: "Warning", important: "Important" }[kind];
      return `<div class="callout ${kind}"><strong>${title}</strong>${body.replace(alert[0], "<p>")}</div>\n`;
    },
    code({ text, lang }) {
      const label = lang ? `<span class="lang">${esc(lang)}</span>` : "";
      let body = esc(text);
      if (lang === "diff") {
        body = text.split("\n").map((line) => {
          const kind = line[0] === "+" ? "add" : line[0] === "-" ? "del" : "same";
          return `<span class="${kind}">${esc(line)}</span>`;
        }).join("\n");
      }
      return `<div class="code">${label}<button type="button" class="copy" aria-label="Copy code">Copy</button><pre><code>${body}</code></pre></div>\n`;
    },
  },
});

// --- Downloads ------------------------------------------------------------------------------

function download(name, files) {
  const blob = new Blob([zip(files)], { type: "application/zip" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function filesOf(prefix, files) {
  return Object.entries(files).map(([path, text]) => ({ path: `${prefix}/${path}`, text, executable: path === "build.sh" }));
}

// --- Drawing the page ----------------------------------------------------------------------

// The reader's camera (a model, or only its chip) as resolve() takes it.
function where() {
  return state.camera ? { camera: state.camera } : state.soc ? { soc: state.soc } : {};
}

// Why a part can't be added to the current selection, or "" when it can:
// only clashes count; a part that needs another one can still be picked.
function blockedReason(c) {
  const alone = resolve(catalogue, { components: [c.id], ...where() }).conflicts;
  if (alone.length) return alone[0];
  const before = new Set(resolve(catalogue, { components: state.components, ...where() }).conflicts);
  const after = resolve(catalogue, { components: [...state.components, c.id], ...where() }).conflicts;
  return after.find((p) => !before.has(p)) ?? "";
}

// Parts that would give a picked part what it still needs: the parts it
// requires, or a few that produce the kind of result it needs.
function fixesFor(c) {
  const missing = (c.requires ?? []).filter((id) => !state.components.includes(id));
  if (missing.length) return missing;
  const makes = {
    states: (p) => (p.produces?.states ?? []).length,
    signals: (p) => !!p.produces,
    numbers: (p) => (p.produces?.observations ?? []).some((o) => o.type === "number"),
    detections: (p) => (p.produces?.detections ?? []).length,
  }[c.needs];
  if (!makes || state.components.some((id) => id !== c.id && makes(catalogue.components[id].json))) return [];
  return components.filter((p) => p.id !== c.id && makes(p) && !blockedReason(p)).slice(0, 3).map((p) => p.id);
}

// What a part still waits for in this selection, such as a detector for boxes.
function needsNote(c) {
  const r = resolve(catalogue, { components: [...new Set([...state.components, c.id])] });
  const mine = r.problems.filter((p) => p.startsWith(c.title + " needs"));
  return mine.length ? mine[0].slice(c.title.length + 1) : "";
}

function tile(c) {
  const checked = state.components.includes(c.id);
  const why = checked ? "" : blockedReason(c);
  const needs = !why ? needsNote(c) : "";
  const classes = ["tile", checked ? "on" : "", why ? "blocked" : ""].filter(Boolean).join(" ");
  const search = `${c.title} ${c.track} ${c.summary}`.toLowerCase();
  return `<label class="${classes}" data-group="${groupOf(c)}" data-search="${esc(search)}" title="${esc(why || c.summary)}">
      <input type="checkbox" value="${c.id}"${checked ? " checked" : ""}${why ? " disabled" : ""}>
      <span class="head"><strong>${esc(c.title)}</strong><small class="track">${esc(c.track)}</small></span>
      <span class="summary">${esc(c.summary)}</span>
      ${why ? `<span class="why">${esc(why)}</span>` : needs ? `<span class="needs">${esc(needs)}</span>` : ""}
    </label>`;
}

function picker() {
  const groups = GROUPS.map((g) => {
    const items = components.filter((c) => groupOf(c) === g.id);
    if (!items.length) return "";
    return `<section class="group" data-group="${g.id}">
        <h3>${esc(g.title)} <small>${esc(g.hint)}</small></h3>
        <div class="tiles">${items.map(tile).join("")}</div>
      </section>`;
  }).join("");
  const chosen = state.components.map((id) => catalogue.components[id].json)
    .map((c) => `<button type="button" class="chip" data-group="${groupOf(c)}" data-remove="${c.id}" title="Remove">${esc(c.title)} <span aria-hidden="true">&times;</span></button>`)
    .join("");
  // An idea replaces the selection; its "+" adds its parts to it.
  const ideas = (catalogue.recipes || [])
    .map((r, i) => `<span class="idea-pair"><button type="button" class="idea" data-idea="${i}">${esc(r.title)}</button>${state.components.length ? `<button type="button" class="idea-add" data-add-idea="${i}" title="Add its parts to your solution" aria-label="Add ${esc(r.title)} to your solution">+</button>` : ""}</span>`)
    .join("");
  const current = state.camera ? `cam:${state.camera}` : state.soc ? `chip:${state.soc}` : "";
  const option = (v, t) => `<option value="${v}"${v === current ? " selected" : ""}>${esc(t)}</option>`;
  const cameras = [
    option("", "Any camera"),
    `<optgroup label="Camera models">${CAMERAS.map((m) => option(`cam:${m.id}`, m.title)).join("")}</optgroup>`,
    `<optgroup label="Another camera: its chip">${Object.entries(SOCS).map(([v, t]) => option(`chip:${v}`, t)).join("")}</optgroup>`,
  ].join("");
  return `${ideas ? `<details class="ideas"${state.components.length ? "" : " open"}><summary>Ideas to start from (${catalogue.recipes.length})</summary><div>${ideas}</div></details>` : ""}
    <div class="bar">
      <div class="chosen"><span class="label">Your solution:</span> ${chosen || `<span class="hint">nothing picked yet</span>`}
        ${state.components.length ? `<button type="button" class="clear" data-clear>Clear</button>` : ""}</div>
      <div class="options">
        <input type="search" id="filter" placeholder="Filter, e.g. MQTT or overlay" aria-label="Filter the components" value="${esc(filterText)}">
        <label>Your camera <select id="camera">${cameras}</select></label>
        <label>App name <input id="appName" value="${esc(state.appName)}" placeholder="my_solution" pattern="[a-z][a-z0-9_]*" maxlength="31"></label>
      </div>
    </div>
    <div class="picker">${groups}</div>
    ${wiring()}`;
}

// --- The wiring: which results go where -------------------------------------------

const picked = () => state.components.map((id) => catalogue.components[id]);

// A route's current value: the reader's choice, a ready-made idea's, or "*".
function routeValue(c) {
  return state.settings[c.json.route.param] ?? currentIdea()?.defaults?.[c.json.route.param] ?? "*";
}

function wiring() {
  const parts = picked();
  const signals = signalsOf(parts);
  const routed = parts.filter((c) => c.json.route);
  const chosen = parts.filter((c) => c.json.choose);
  if (!signals.length || (!routed.length && !chosen.length)) return "";
  const ha = state.components.includes("home-assistant");
  const head = routed.map((c) => `<th>${esc(c.json.route.label)}${c.json.id === "mqtt-publish" && ha ? "<small>and Home Assistant</small>" : ""}</th>`).join("");
  const rows = signals.map((sig) => {
    const cells = routed.map((c) => {
      if (!c.json.route.kinds.includes(sig.kind)) return `<td class="na" title="${esc(c.json.route.label)} takes only ${c.json.route.kinds.join(" and ")}">&ndash;</td>`;
      const value = routeValue(c);
      const on = value === "*" || value.split(",").includes(sig.ref);
      return `<td><input type="checkbox" data-wire-route="${c.json.route.param}" value="${esc(sig.ref)}"${on ? " checked" : ""} aria-label="${esc(sig.label)} to ${esc(c.json.route.label)}"></td>`;
    }).join("");
    return `<tr><th scope="row">${esc(sig.label)} <small>${sig.kind === "states" ? "on/off" : "reading"} &middot; <code>${esc(sig.ref)}</code></small></th>${cells}</tr>`;
  }).join("");
  const table = routed.length ? `<div class="wire-table"><table><thead><tr><th>Result</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>` : "";
  const choices = chosen.map((c) => {
    const ch = c.json.choose;
    const options = signals.filter((sig) => (ch.kind === "numbers" ? sig.number : sig.kind === ch.kind));
    const value = state.settings[ch.param] ?? currentIdea()?.defaults?.[ch.param] ?? "";
    return `<label>${esc(ch.label)} <select data-wire-choose="${ch.param}"><option value="">the first one</option>${options.map((sig) => `<option value="${esc(sig.ref)}"${sig.ref === value ? " selected" : ""}>${esc(sig.label)}</option>`).join("")}</select></label>`;
  }).join("");
  return `<details class="wiring" open><summary>Connections <small>which result goes where; these become the app's settings, and you can change them later on its settings page</small></summary>
    ${table}${choices ? `<div class="choices">${choices}</div>` : ""}</details>`;
}

function currentIdea() {
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  return (catalogue.recipes || []).find((r) => same(r.components, state.components));
}

let filterText = "";
function applyFilter() {
  const words = filterText.toLowerCase().split(/\s+/).filter(Boolean);
  document.querySelectorAll("#pick .tile").forEach((t) => {
    t.hidden = !words.every((w) => t.dataset.search.includes(w));
  });
  document.querySelectorAll("#pick .group").forEach((g) => {
    g.hidden = ![...g.querySelectorAll(".tile")].some((t) => !t.hidden);
  });
}

function render() {
  writeHash(state);
  document.getElementById("pick").innerHTML = picker();
  applyFilter();
  const out = document.getElementById("result");
  if (!state.components.length) {
    out.innerHTML = `<p class="hint">Pick at least one component above, or start from one of the ideas. You'll get a guide that builds the app with you, one part at a time.</p>`;
    return;
  }
  const titles = state.components.map((id) => catalogue.components[id].json.title);
  const appName = state.appName || "my_solution";
  // A ready-made idea keeps its own title; otherwise the parts' names make one.
  const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const idea = (catalogue.recipes || []).find((r) => same(r.components, state.components));
  const named = titles.map((t, i) => (i ? lowerFirst(t) : t));
  const title = idea ? idea.title : named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0];
  const result = generate(catalogue, {
    components: state.components,
    ...where(),
    appName,
    title,
    defaults: { ...idea?.defaults, ...state.settings },
  });
  if (!result.ok) {
    const { conflicts } = resolve(catalogue, { components: state.components, ...where() });
    const heading = conflicts.length ? "These don't work together" : "Almost there";
    const fixes = [...new Set(state.components.flatMap((id) => fixesFor(catalogue.components[id].json)))]
      .map((id) => `<button type="button" class="btn btn-outline fix" data-fix="${id}">Add ${esc(catalogue.components[id].json.title)}</button>`)
      .join("");
    out.innerHTML = `<div class="callout ${conflicts.length ? "warning" : "note"}"><strong>${heading}</strong><ul>${result.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>${fixes ? `<p class="fixes">${fixes}</p>` : ""}</div>`;
    return;
  }
  out.innerHTML = `<div class="downloads">
      <button type="button" class="btn btn-outline" id="getSteps">Download every step (.zip)</button>
      <button type="button" class="btn btn-outline" id="getFinal">Download the reference solution (.zip)</button>
    </div>
    <article class="prose">${marked.parse(result.guide)}</article>`;
  // A download button for each step's files, under its heading.
  out.querySelectorAll("article h2").forEach((h2) => {
    const m = h2.textContent.match(/^#?Step (\d+):/);
    if (!m) return;
    const step = result.steps[Number(m[1]) - 1];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "step-files";
    button.textContent = `Files after step ${step.n} (.zip)`;
    button.addEventListener("click", () => download(`${appName}-step-${step.n}.zip`, filesOf(appName, step.files)));
    h2.after(button);
  });
  // Section links keep the selection in the address, so they can be shared.
  out.querySelectorAll("a.anchor").forEach((a) => {
    const id = a.getAttribute("href").slice(1);
    a.href = `#${stateQuery(state)}&s=${encodeURIComponent(id)}`;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      history.replaceState(null, "", a.getAttribute("href"));
      document.getElementById(id)?.scrollIntoView();
    });
  });
  document.getElementById("getFinal").addEventListener("click", () => download(`${appName}.zip`, filesOf(appName, result.project)));
  document.getElementById("getSteps").addEventListener("click", () =>
    download(`${appName}-steps.zip`, [
      { path: `${appName}-steps/GUIDE.md`, text: result.guide },
      ...result.steps.flatMap((s) => filesOf(`${appName}-steps/step-${s.n}`, s.files)),
    ]),
  );
}

root.addEventListener("change", (e) => {
  if (e.target.dataset.wireRoute) {
    const param = e.target.dataset.wireRoute;
    const boxes = [...root.querySelectorAll(`[data-wire-route="${param}"]`)];
    const on = boxes.filter((b) => b.checked).map((b) => b.value);
    state.settings = { ...state.settings, [param]: on.length === boxes.length ? "*" : on.join(",") };
  } else if (e.target.dataset.wireChoose) {
    state.settings = { ...state.settings, [e.target.dataset.wireChoose]: e.target.value };
  } else if (e.target.matches("input[type=checkbox]")) {
    const id = e.target.value;
    state.components = e.target.checked ? [...state.components, id] : state.components.filter((x) => x !== id);
  } else if (e.target.id === "camera") {
    const [kind, value] = e.target.value.split(":");
    state.camera = kind === "cam" ? value : "";
    state.soc = kind === "chip" ? value : "";
  } else if (e.target.id === "appName") {
    state.appName = e.target.validity.valid ? e.target.value : "";
  } else return;
  render();
});

root.addEventListener("input", (e) => {
  if (e.target.id === "filter") {
    filterText = e.target.value;
    applyFilter();
  }
});

root.addEventListener("click", (e) => {
  const remove = e.target.closest("[data-remove]");
  if (remove) {
    state.components = state.components.filter((x) => x !== remove.dataset.remove);
    render();
    return;
  }
  if (e.target.closest("[data-clear]")) {
    state.components = [];
    state.settings = {};
    render();
    return;
  }
  const fix = e.target.closest("[data-fix]");
  if (fix) {
    state.components = [...state.components, fix.dataset.fix];
    render();
    return;
  }
  const add = e.target.closest("[data-add-idea]");
  if (add) {
    const r = catalogue.recipes[Number(add.dataset.addIdea)];
    state = { ...state, components: [...new Set([...state.components, ...r.components])], appName: state.appName || r.appName };
    render();
    return;
  }
  const idea = e.target.closest("[data-idea]");
  if (idea) {
    const r = catalogue.recipes[Number(idea.dataset.idea)];
    state = { ...state, components: [...r.components], appName: r.appName, settings: {} };
    render();
  }
  const copy = e.target.closest(".code .copy");
  if (copy) {
    const code = copy.parentElement.querySelector("code").innerText;
    navigator.clipboard.writeText(code).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy"), 1500);
    });
  }
});

render();
if (wantedSection) document.getElementById(wantedSection)?.scrollIntoView();
