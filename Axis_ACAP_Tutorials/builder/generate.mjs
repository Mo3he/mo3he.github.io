// Solution builder: turns a selection of components into a step-by-step
// build lesson, and the project at every step.
//
// Pure: no DOM, no file system. The browser page and the Node tools both
// call generate() with a catalogue they loaded themselves (see catalogue.mjs).
//
//   generate(catalogue, { components: ["opencv-color", "mqtt-publish"], appName, title })
//   -> { ok, problems, steps: [{ n, title, component, files, diff }], guide, project }

const ROLE_ORDER = { source: 0, analyzer: 0, rule: 1, sink: 2, page: 3 };
const PKG_ORDER = ["vdostream", "liblarod", "axparameter", "axevent", "axoverlay2", "bbox", "cairo", "gio-2.0", "glib-2.0", "libcurl", "jansson"];
const DEP_ORDER = ["opencv", "paho", "open62541"];
const CAMERA_PARAM = { name: "Video_Camera", default: "1", type: "int:min=1;max=8", help: "which view to analyze: 1, or a view area such as 2" };

// --- Checking a selection ----------------------------------------------------

function versionKey(v) {
  return v.split(".").map((n) => n.padStart(5, "0")).join(".");
}

// "A or B", or "A, B or C" and no more: enough to show what kind of part fits.
function examples(titles) {
  const few = titles.slice(0, 3);
  return few.length > 1 ? `${few.slice(0, -1).join(", ")} or ${few.at(-1)}` : few[0];
}

// Which components, in which order, and whether they work together.
//
// problems: why the selection can't be built yet. conflicts: the ones that
// adding more parts can't fix (the builder page greys out what would cause one).
export function resolve(catalogue, selection) {
  const problems = [];
  const conflicts = [];
  const clash = (text) => {
    problems.push(text);
    conflicts.push(text);
  };
  const chosen = [];
  for (const id of selection.components ?? []) {
    const c = catalogue.components[id];
    if (!c) problems.push(`There is no component "${id}".`);
    else if (!chosen.includes(c)) chosen.push(c);
  }
  // Producers first (you see results in the log), then sinks; otherwise as chosen.
  const ordered = chosen
    .map((c, i) => ({ c, i }))
    .sort((a, b) => ROLE_ORDER[a.c.json.role] - ROLE_ORDER[b.c.json.role] || a.i - b.i)
    .map((x) => x.c);
  // A part comes after the parts it builds on (Home Assistant after MQTT), so
  // every step compiles.
  for (let moved = true, guard = 0; moved && guard < 50; guard++) {
    moved = false;
    for (const c of [...ordered]) {
      for (const r of c.json.requires ?? []) {
        const i = ordered.findIndex((p) => p.json.id === r), j = ordered.indexOf(c);
        if (i > j) {
          ordered.splice(j, 1);
          ordered.splice(ordered.indexOf(ordered[i - 1]) + 1, 0, c);
          moved = true;
        }
      }
    }
  }

  const analyzers = ordered.filter((c) => c.json.role === "analyzer");
  if (analyzers.length > 1) {
    const [first, ...rest] = analyzers;
    for (const other of rest) {
      const a = first.json.frames, b = other.json.frames;
      if (a.width !== b.width || a.height !== b.height || a.fps !== b.fps) {
        clash(`${first.json.title} and ${other.json.title} need different video frames; this version supports only analyzers that share the same frames.`);
      }
    }
  }

  // Sinks tell results apart by name: a reading and a state can't share one.
  for (const c of ordered) {
    const states = new Set((c.json.produces?.states ?? []).map((st) => st.name));
    for (const o of c.json.produces?.observations ?? []) {
      if (states.has(o.name)) problems.push(`${c.json.title} reports a reading and a state both called "${o.name}".`);
    }
  }

  // A part that builds on another, such as Home Assistant on MQTT.
  for (const c of ordered) {
    for (const r of c.json.requires ?? []) {
      if (!ordered.some((p) => p.json.id === r)) problems.push(`${c.json.title} needs ${catalogue.components[r]?.json.title ?? r} too: add it.`);
    }
  }

  // Parts that can't share one app, such as two models on the AI accelerator.
  const clashes = new Set();
  for (const c of ordered) {
    for (const x of c.json.excludes ?? []) {
      const other = ordered.find((p) => p.json.id === x);
      const pair = [c.json.id, x].sort().join("+");
      if (other && !clashes.has(pair)) {
        clashes.add(pair);
        clash(`${c.json.title} and ${other.json.title} can't be in one app: pick one of them.`);
      }
    }
  }

  // A part that only works with states (camera events) needs a part that reports one.
  for (const c of ordered) {
    if (c.json.needs === "signals" && !ordered.some((p) => p.json.produces)) {
      problems.push(`${c.json.title} needs a part that measures or checks something.`);
    }
    if (c.json.needs === "states" && !ordered.some((p) => (p.json.produces?.states ?? []).length)) {
      const makers = Object.values(catalogue.components).filter((p) => (p.json.produces?.states ?? []).length).map((p) => p.json.title);
      problems.push(`${c.json.title} needs a part that reports an on/off state${makers.length ? `, such as ${examples(makers)}` : ""}.`);
    }
    if (c.json.needs === "detections" && !ordered.some((p) => (p.json.produces?.detections ?? []).length)) {
      const makers = Object.values(catalogue.components).filter((p) => (p.json.produces?.detections ?? []).length).map((p) => p.json.title);
      problems.push(`${c.json.title} needs a part that finds objects${makers.length ? `, such as ${examples(makers)}` : ""}.`);
    }
    if (c.json.needs === "numbers" && !ordered.some((p) => p !== c && (p.json.produces?.observations ?? []).some((o) => o.type === "number"))) {
      problems.push(`${c.json.title} needs a part that measures a number, such as a temperature or a gauge.`);
    }
  }

  // Two parts can't use one I/O port: a port is an input or an output.
  const ports = new Map();
  for (const c of ordered) {
    for (const p of c.json.params.filter((x) => x.uses === "io-port")) {
      const other = ports.get(p.default);
      if (other) clash(`${other.json.title} and ${c.json.title} both use I/O port ${p.default}: give one of them another port.`);
      else ports.set(p.default, c);
    }
  }

  // Compatibility: the newest minimum, the oldest maximum, the chips all support.
  let min = catalogue.runtime.json.compat.os.min;
  let max = catalogue.runtime.json.compat.os.max;
  let socs = null;
  for (const c of ordered) {
    const os = c.json.compat?.os;
    if (os?.min && versionKey(os.min) > versionKey(min)) min = os.min;
    if (os?.max && versionKey(os.max) < versionKey(max)) max = os.max;
    const s = c.json.compat?.soc;
    if (s) socs = socs ? socs.filter((x) => s.includes(x)) : [...s];
  }
  if (socs && socs.length === 0) clash("No camera chip supports all of these components together.");
  if (versionKey(min) > versionKey(max)) clash(`These components need different AXIS OS versions (${min} or later, but ${max} or earlier).`);
  // A chosen camera: its chip, and the hardware the parts need.
  const camera = selection.camera ? (catalogue.cameras ?? []).find((m) => m.id === selection.camera) : null;
  const target = camera?.soc ?? selection.soc;
  if (target) {
    for (const c of ordered) {
      if (c.json.compat?.soc && !c.json.compat.soc.includes(target)) {
        const why = c.json.unsupportedReason?.[target] ?? "it isn't made or tested for this camera's chip";
        clash(`${c.json.title} can't be used on this camera: ${why}.`);
      }
    }
  }
  if (camera) {
    for (const c of ordered) {
      const needs = [...(c.json.hardware ?? []), ...(c.json.role === "analyzer" ? ["video"] : [])];
      if (needs.includes("video") && !camera.video) clash(`${c.json.title} needs video, and the ${camera.title} has none.`);
      if (needs.includes("input") && !camera.inputs) clash(`${c.json.title} needs a digital input, and the ${camera.title} has none.`);
      if (needs.includes("output") && !camera.outputs) clash(`${c.json.title} needs an output port, and the ${camera.title} has none.`);
    }
  }
  return { ordered, problems, conflicts, compat: { os: { min, max }, soc: socs } };
}

// --- The files of one step ------------------------------------------------------

function unique(list) {
  return [...new Set(list)];
}

// "Color check" -> "color check", but "MQTT" stays "MQTT".
function lowerFirst(text) {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

function sortBy(list, order) {
  return [...list].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

function varName(c) {
  return c.json.instance;
}

function mainCpp(sel, all) {
  const included = all.filter((c) => c.json.class);
  const sources = included.filter((c) => c.json.role === "source");
  const analyzers = included.filter((c) => c.json.role === "analyzer");
  const sinks = included.filter((c) => c.json.role === "sink");
  const rules = included.filter((c) => c.json.role === "rule");
  const params = paramList(included).map((p) => p.name);
  const L = [];
  L.push(`// ${sel.title}`);
  L.push("//");
  if (included.length) {
    L.push("// Built from tutorial components:");
    const w = Math.max(...included.map((c) => c.json.class.length));
    for (const c of included) L.push(`//   ${c.json.class.padEnd(w)}  ${c.json.track} track, ${c.json.lesson.title}`);
    L.push("//");
  }
  L.push("// main() builds the app from the outside in: first the app, then the sinks");
  L.push("// that receive results, then what produces them. When main() ends, for");
  L.push("// whatever reason, they are taken down in exactly the reverse order.");
  L.push("");
  L.push("#include <cstdlib>");
  L.push("#include <syslog.h>");
  L.push("");
  L.push('#include "app.h"');
  if (analyzers.length) L.push('#include "pipeline.h"');
  for (const c of included) L.push(`#include "${c.json.files.find((f) => f.endsWith(".h"))}"`);
  L.push("");
  L.push(`#define APP_NAME "${sel.appName}"`);
  L.push(`#define APP_LABEL "${sel.title.replace(/["\\]/g, "")}"`);
  L.push("");
  L.push("int main() try {");
  L.push("    openlog(APP_NAME, LOG_PID, LOG_USER);");
  L.push("");
  if (params.length) {
    L.push("    App app(APP_NAME, {");
    for (const p of params) L.push(`                          "${p}",`);
    L.push("                      });");
  } else {
    L.push("    App app(APP_NAME, {});");
  }
  if (sinks.length) {
    L.push("");
    L.push("    // Sinks: where results go.");
    for (const c of sinks) {
      L.push(`    ${c.json.class} ${varName(c)}${ctorArgs(c, all)};`);
      // A route: the setting that says which results this sink gets.
      const route = c.json.route ? `, "${c.json.route.param}"` : "";
      L.push(`    auto ${varName(c)}_registration = app.add_sink(${varName(c)}${route});`);
    }
  }
  if (rules.length) {
    L.push("");
    L.push("    // Rules: turn results into new results, such as a count into \"present\".");
    for (const c of rules) {
      L.push(`    ${c.json.class} ${varName(c)}${c.json.ctor ? ctorArgs(c, all) : `(app, "${c.json.instance}")`};`);
      L.push(`    auto ${varName(c)}_registration = app.add_sink(${varName(c)});`);
    }
  }
  if (sources.length) {
    L.push("");
    L.push("    // Sources: results made on the main loop.");
    for (const c of sources) {
      L.push(`    ${c.json.class} ${varName(c)}${c.json.ctor ? ctorArgs(c, all) : `(app, "${c.json.instance}")`};`);
      L.push(`    auto ${varName(c)}_registration = app.add_source(${varName(c)});`);
    }
  }
  if (analyzers.length) {
    const f = analyzers[0].json.frames;
    L.push("");
    L.push("    // Analyzers: what looks at the video, on the pipeline's thread.");
    for (const c of analyzers) L.push(`    ${c.json.class} ${varName(c)}(app, "${c.json.instance}");`);
    L.push(`    FramePipeline video(app, {${f.width}, ${f.height}, ${f.fps}});`);
    for (const c of analyzers) L.push(`    video.add(${varName(c)});`);
    L.push("    auto video_registration = app.add_worker(video);");
    L.push("    video.start();");
  }
  L.push("");
  L.push("    return app.run();");
  L.push("} catch (const std::exception& e) {");
  L.push('    syslog(LOG_ERR, "Could not start: %s", e.what());');
  L.push("    return EXIT_FAILURE;");
  L.push("}");
  return L.join("\n") + "\n";
}

// A component's constructor arguments: "(app)", or its own "ctor" with
// {{states}} filled in from the states the other parts report.
function ctorArgs(c, all) {
  if (!c.json.ctor) return "(app)";
  const states = all.flatMap((p) => (p.json.produces?.states ?? []).map((st) => ({ source: p.json.instance, ...st })));
  const list = states.length
    ? "{\n" + states.map((st) => `                            {"${st.source}", "${st.name}", "${st.label}", {${(st.data ?? []).map((d) => `"${d}"`).join(", ")}}},`).join("\n") + "\n                        }"
    : "{}";
  const signals = all.flatMap((p) => [
    ...(p.json.produces?.observations ?? []).map((o) => ({ source: p.json.instance, name: o.name, label: o.label, kind: o.type, unit: o.unit ?? "" })),
    ...(p.json.produces?.states ?? []).map((st) => ({ source: p.json.instance, name: st.name, label: st.label, kind: "state", unit: "" })),
  ]);
  const signalList = signals.length
    ? "{\n" + signals.map((g) => `                            {"${g.source}", "${g.name}", "${g.label}", "${g.kind}", "${g.unit}"},`).join("\n") + "\n                        }"
    : "{}";
  return c.json.ctor.replace("{{states}}", list).replace("{{signals}}", signalList);
}

// Everything the parts produce that a route can send: readings and states,
// each with its "source/name" (ref).
export function signalsOf(included) {
  return included.flatMap((c) => [
    ...(c.json.produces?.observations ?? []).map((o) => ({ ref: `${c.json.instance}/${o.name}`, label: o.label, kind: "readings", number: o.type === "number" })),
    ...(c.json.produces?.states ?? []).map((st) => ({ ref: `${c.json.instance}/${st.name}`, label: st.label, kind: "states", number: false })),
  ]);
}

// A part's settings, with its route setting ("which results it gets").
function paramsOf(c) {
  const r = c.json.route;
  if (!r) return c.json.params;
  return [...c.json.params, {
    name: r.param,
    default: r.default ?? "*",
    type: "string",
    help: `which results go to ${r.label}: * for all, or a list such as color/match,health/temperature`,
    route: r,
  }];
}

function paramList(included) {
  const list = [];
  if (included.some((c) => c.json.role === "analyzer")) list.push(CAMERA_PARAM);
  for (const c of included) list.push(...paramsOf(c));
  return list;
}

function depsOf(included) {
  return sortBy(unique(included.flatMap((c) => c.json.deps ?? [])), DEP_ORDER);
}

function makefile(catalogue, sel, included) {
  const rt = catalogue.runtime.json;
  const hasVideo = included.some((c) => c.json.role === "analyzer");
  const srcs = ["main.cpp", "app.cpp", ...(hasVideo ? ["pipeline.cpp"] : []),
    ...included.flatMap((c) => c.json.files.filter((f) => f.endsWith(".cpp")))];
  const pkgs = sortBy(unique([...rt.pkgs, ...(hasVideo ? rt.pipelinePkgs : []), ...included.flatMap((c) => c.json.pkgs)]), PKG_ORDER);
  const deps = depsOf(included).map((d) => catalogue.deps[d].json);
  const cxx = ["-std=c++20 -Wall -Wextra -Werror", ...deps.map((d) => d.cxxflags), "$(shell pkg-config --cflags $(PKGS))"];
  const ld = [...deps.map((d) => d.ldlibs), "$(shell pkg-config --libs $(PKGS))"];
  return [
    `PROG = ${sel.appName}`,
    `SRCS = ${srcs.join(" ")}`,
    "OBJS = $(SRCS:.cpp=.o)",
    `PKGS = ${pkgs.join(" ")}`,
    "",
    "# C++20, and every warning is an error.",
    `CXXFLAGS += ${cxx.join(" \\\n\t")}`,
    `LDLIBS += ${ld.join(" \\\n\t")}`,
    "",
    "all: $(PROG)",
    "",
    "$(PROG): $(OBJS)",
    "\t$(CXX) $(CXXFLAGS) $(LDFLAGS) -o $@ $^ $(LDLIBS)",
    "",
    "$(OBJS): *.h",
    "",
    "clean:",
    "\trm -f $(PROG) $(OBJS) *.eap *LICENSE.txt",
    "",
  ].join("\n");
}

// The SDK to build with: the newest one a part asks for. An app built with a
// newer SDK needs a newer AXIS OS (the part's compat.os.min).
function sdkOf(included) {
  const versions = ["12.10.0", ...included.map((c) => c.json.sdk).filter(Boolean)];
  return versions.reduce((a, b) => (versionKey(b) > versionKey(a) ? b : a));
}

function dockerfile(catalogue, sel, included) {
  const deps = depsOf(included).map((d) => catalogue.deps[d]);
  const L = [
    `# ${sel.title}`,
    "# Build it with ./build.sh in this folder.",
    "ARG ARCH=aarch64",
    `ARG SDK_VERSION=${sdkOf(included)}`,
    "ARG UBUNTU_VERSION=24.04",
    "",
    "FROM docker.io/axisecp/acap-native-sdk:${SDK_VERSION}-${ARCH}-ubuntu${UBUNTU_VERSION}",
    "ARG ARCH",
    "# A failing command in a pipe (curl | tar) fails the build.",
    'SHELL ["/bin/bash", "-o", "pipefail", "-c"]',
    "",
  ];
  if (deps.some((d) => d.json.needsCmake)) L.push(catalogue.deps.cmake, "");
  for (const d of deps) L.push(d.dockerfile, "");
  const own = included.filter((c) => c.dockerfile);
  for (const c of own) L.push(c.dockerfile, "");
  L.push("# Build the app. The camera shows the package's LICENSE file.");
  L.push("WORKDIR /opt/app");
  L.push("COPY app/ ./");
  const notices = [...deps, ...own.filter((c) => c.license)];
  if (notices.length) {
    L.push("# Add the notices of the libraries and models in the package.");
    L.push("RUN { cat LICENSE; \\");
    L.push("      printf '\\n\\n==== Third-party software in this package ====\\n\\n'; \\");
    for (const d of notices) for (const line of d.license.trimEnd().split("\n")) L.push("      " + line);
    L.push("    } > LICENSE.full && mv LICENSE.full LICENSE");
  }
  L.push(
    "# The manifest has placeholder vendor details. Set your own with",
    '# VENDOR="Your Company" VENDOR_ID=<your Developer Mode vendorId> ./build.sh',
    "ARG VENDOR",
    "ARG VENDOR_ID",
    'RUN if [ -n "$VENDOR" ]; then \\',
    "        jq --arg v \"$VENDOR\" '.acapPackageConf.setup.vendor = $v' manifest.json > m.tmp && mv m.tmp manifest.json; \\",
    "    fi && \\",
    '    if [ -n "$VENDOR_ID" ]; then \\',
    "        jq --arg id \"$VENDOR_ID\" '.acapPackageConf.setup.vendorId = $id' manifest.json > m.tmp && mv m.tmp manifest.json; \\",
    "    fi",
    ...packageFilesLines(included),
    "",
  );
  return L.join("\n");
}

// acap-build packages the program, the manifest and html/; other files, such
// as a model, are added with -a.
function packageFilesLines(included) {
  const extra = unique(included.flatMap((c) => c.json.packageFiles ?? []));
  if (!extra.length) return ["RUN . /opt/axis/acapsdk/environment-setup* && acap-build ."];
  return [
    "# -a adds extra files, such as a model, to the package.",
    "RUN . /opt/axis/acapsdk/environment-setup* && \\",
    `    acap-build . ${extra.map((f) => `-a ${f}`).join(" ")}`,
  ];
}

function manifest(catalogue, sel, included, step) {
  const { compat } = resolve(catalogue, { components: included.map((c) => c.json.id) });
  const groups = unique(included.flatMap((c) => c.json.resources?.linuxGroups ?? []));
  const resources = {};
  if (groups.length) resources.linux = { user: { groups } };
  if (included.some((c) => c.json.resources?.overlay)) resources.overlay = { enabled: true, required: true };
  // The AI accelerator, if the camera has one; without it the model runs on the CPU.
  if (included.some((c) => c.json.resources?.deepLearningProcessor)) resources.deepLearningProcessor = { enabled: true, required: false };
  const dbus = unique(included.flatMap((c) => c.json.resources?.dbus ?? []));
  if (included.some((c) => c.json.resources?.deviceDataHub)) resources.deviceDataHub = { enabled: true };
  if (dbus.length) resources.dbus = { requiredMethods: dbus };
  const m = { schemaVersion: "2.0.0" };
  if (Object.keys(resources).length) m.resources = resources;
  m.acapPackageConf = {
    setup: {
      appName: sel.appName,
      // The package's file name is made from this: no ":", "/" or quotes.
      friendlyName: sel.title.replace(/[:/\\"'`]/g, "").replace(/\s+/g, " ").trim(),
      vendor: "Your name",
      vendorId: "0000000000",
      vendorUrl: "https://example.com",
      version: `1.0.${step}`,
      runMode: "respawn",
      compatibleOsVersions: [{ min: compat.os.min, max: compat.os.max }],
    },
  };
  const params = paramList(included).map(({ name, default: d, type }) => ({ name, default: d, type }));
  const configuration = {};
  if (included.some((c) => c.json.role === "page")) configuration.settingPage = "index.html";
  // A web server of the app's own, reached through the camera (and its login).
  const proxies = included.flatMap((c) => c.json.reverseProxy ?? []);
  if (proxies.length) configuration.reverseProxy = proxies;
  if (params.length) configuration.paramConfig = params;
  if (Object.keys(configuration).length) m.acapPackageConf.configuration = configuration;
  return JSON.stringify(m, null, 2) + "\n";
}

function filesFor(catalogue, sel, included, step) {
  const rt = catalogue.runtime;
  const hasVideo = included.some((c) => c.json.role === "analyzer");
  const files = {};
  files["build.sh"] = rt.files["build.sh"];
  files["Dockerfile"] = dockerfile(catalogue, sel, included);
  files["app/LICENSE"] = rt.files["LICENSE"];
  files["app/manifest.json"] = manifest(catalogue, sel, included, step);
  files["app/Makefile"] = makefile(catalogue, sel, included);
  files["app/main.cpp"] = mainCpp(sel, included);
  for (const f of [...rt.json.files, ...(hasVideo ? rt.json.pipelineFiles : [])]) files[`app/${f}`] = rt.files[f];
  for (const c of included) for (const f of c.json.files) files[`app/${f}`] = c.files[f];
  const page = included.find((c) => c.json.role === "page");
  if (page) files["app/html/index.html"] = settingsPage(sel, page, included);
  return files;
}

// --- The settings page --------------------------------------------------------------

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// One field for one setting, from its manifest type.
function field(p) {
  const id = `f-${p.name}`;
  const label = `        <label for="${id}">${escHtml(p.help ? p.help.charAt(0).toUpperCase() + p.help.slice(1) : p.name)}</label>`;
  const range = p.type.match(/^int:min=(-?\d+);max=(-?\d+)$/);
  if (range) return `${label}\n        <input id="${id}" type="number" min="${range[1]}" max="${range[2]}" data-param="${p.name}" />`;
  if (p.type.startsWith("enum:")) {
    const options = p.type.slice(5).split(",").map((o) => {
      const [value, text] = o.trim().split("|");
      return `<option value="${escHtml(value)}">${escHtml(text ?? value)}</option>`;
    });
    return `${label}\n        <select id="${id}" data-param="${p.name}">${options.join("")}</select>`;
  }
  if (p.type.startsWith("bool:")) {
    const options = p.type.slice(5).split(",").map((v) => `<option value="${escHtml(v)}">${escHtml(v)}</option>`);
    return `${label}\n        <select id="${id}" data-param="${p.name}">${options.join("")}</select>`;
  }
  if (p.type === "password") return `${label}\n        <input id="${id}" type="password" placeholder="(unchanged)" autocomplete="new-password" data-param="${p.name}" />`;
  return `${label}\n        <input id="${id}" type="text" data-param="${p.name}" />`;
}

// A route on the settings page: a box per result, kept in a hidden field
// that holds the setting ("*" when every box is on).
function routeField(p, signals) {
  const wanted = signals.filter((sig) => p.route.kinds.includes(sig.kind));
  const boxes = wanted.map((sig) => `          <label class="route"><input type="checkbox" data-route="${p.name}" value="${escHtml(sig.ref)}" /> ${escHtml(sig.label)} <code>${escHtml(sig.ref)}</code></label>`);
  return [`        <fieldset class="routes"><legend>What goes to ${escHtml(p.route.label)}</legend>`, ...boxes,
    `          <input type="hidden" data-param="${p.name}" />`, "        </fieldset>"].join("\n");
}

// One result to follow, such as the state that switches an output.
function chooseField(p, choose, signals) {
  const wanted = signals.filter((sig) => (choose.kind === "numbers" ? sig.number : sig.kind === choose.kind));
  const options = [`<option value="">(the first one)</option>`, ...wanted.map((sig) => `<option value="${escHtml(sig.ref)}">${escHtml(sig.label)} (${escHtml(sig.ref)})</option>`)];
  return `        <label for="f-${p.name}">${escHtml(choose.label)}</label>\n        <select id="f-${p.name}" data-param="${p.name}">${options.join("")}</select>`;
}

const ROUTE_SCRIPT = `      // Routes: the boxes show the hidden setting, and write it back.
      ready.push(() => {
        for (const hidden of document.querySelectorAll("fieldset.routes input[type=hidden]")) {
          const boxes = [...document.querySelectorAll(\`[data-route="\${hidden.dataset.param}"]\`)];
          const list = hidden.value.split(",").map((k) => k.trim());
          for (const box of boxes) {
            box.checked = hidden.value === "*" || list.includes(box.value);
            box.onchange = () => {
              const on = boxes.filter((b) => b.checked).map((b) => b.value);
              hidden.value = on.length === boxes.length ? "*" : on.join(",");
            };
          }
        }
      });`;

function settingsPage(sel, page, included) {
  const sections = [];
  const scripts = [];
  const signals = signalsOf(included);
  let cameraDone = false;
  if (included.some((c) => c.json.route)) scripts.push(ROUTE_SCRIPT);
  for (const c of included.filter((x) => x.json.role !== "page")) {
    const params = [...paramsOf(c)];
    if (c.json.role === "analyzer" && !cameraDone) {
      params.unshift(CAMERA_PARAM);
      cameraDone = true;
    }
    const custom = c.settingsHtml ?? "";
    const plain = params.filter((p) => !custom.includes(`data-param="${p.name}"`));
    if (!custom && !plain.length) continue;
    sections.push([
      `      <section id="settings-${c.json.id}">`,
      `        <h2>${escHtml(c.json.title)}</h2>`,
      `        <p class="muted">${escHtml(c.json.summary)}</p>`,
      ...(custom ? [custom.trimEnd()] : []),
      ...plain.map((p) => (p.route ? routeField(p, signals) : c.json.choose?.param === p.name ? chooseField(p, c.json.choose, signals) : field(p))),
      `        <div><button class="save" type="button">Save</button><span class="saved"></span></div>`,
      `      </section>`,
    ].join("\n"));
    if (c.settingsJs) scripts.push(c.settingsJs.trimEnd());
  }
  return page.template
    .replaceAll("{{TITLE}}", escHtml(sel.title))
    .replaceAll("{{APP}}", sel.appName)
    .replace("{{SECTIONS}}", sections.join("\n"))
    .replace("{{SCRIPTS}}", scripts.join("\n"));
}

// --- Diffs ---------------------------------------------------------------------------

// The whole new file, each line marked: "+" new, "-" removed, " " unchanged.
export function lineDiff(before, after) {
  const a = before ? before.split("\n") : [];
  const b = after.split("\n");
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push(" " + b[j]); i++; j++; }
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) out.push("-" + a[i++]);
    else out.push("+" + b[j++]);
  }
  while (out.length && out[out.length - 1] === " ") out.pop();
  return out.join("\n");
}

// A long diff with only a few changes: keep 3 lines around each change.
function compact(diff, context = 3) {
  const lines = diff.split("\n");
  const keep = lines.map(() => false);
  lines.forEach((l, i) => {
    if (l[0] === "+" || l[0] === "-") for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out = [];
  lines.forEach((l, i) => {
    if (keep[i]) out.push(l);
    else if (i === 0 || keep[i - 1]) out.push(" ...");
  });
  return out.join("\n");
}

// --- The guide -----------------------------------------------------------------------

function sections(md) {
  const out = {};
  let key = null;
  for (const line of md.split("\n")) {
    const h = line.match(/^## (.+)$/);
    if (h) { key = h[1].toLowerCase(); out[key] = []; }
    else if (key) out[key].push(line);
  }
  for (const k of Object.keys(out)) out[k] = out[k].join("\n").trim();
  return out;
}

function fill(text, sel) {
  return text.replaceAll("{{appName}}", sel.appName);
}

function paramTable(params) {
  if (!params.length) return "";
  return ["| Setting | Default | What it does |", "| --- | --- | --- |",
    ...params.map((p) => `| \`${p.name}\` | ${p.default === "" ? "(empty)" : `\`${p.default}\``} | ${p.help ?? ""} |`)].join("\n");
}

function guide(catalogue, sel, steps, resolved) {
  const comps = resolved.ordered;
  const G = [];
  G.push(`# Build it: ${sel.title}`);
  G.push("");
  G.push(`In this guide you build one ACAP app from ${comps.length === 1 ? "a component" : `${comps.length} components`} of the tutorial tracks, one step at a time. After every step you build the app, install it and see what the new part does, before you add the next one.`);
  G.push("");
  G.push("| Component | What it does | From |");
  G.push("| --- | --- | --- |");
  for (const c of comps) G.push(`| ${c.json.title} | ${c.json.summary} | ${c.json.track} track: [${c.json.lesson.title}](${c.json.lesson.url}) |`);
  G.push("");
  // The no-code path: when the lesson apps already send camera events and
  // the only output is MQTT, the camera's own MQTT client can do the job.
  const producers = comps.filter((c) => c.json.role !== "sink");
  const sinks = comps.filter((c) => c.json.role === "sink");
  if (producers.length && producers.every((c) => c.json.lessonEvent) && sinks.length === 1 && sinks[0].json.id === "mqtt-publish") {
    const events = producers.map((c) => `\`${c.json.lessonEvent.app}\` sends a "${c.json.lessonEvent.event}" camera event`).join(", and ");
    G.push("> [!TIP]");
    G.push(`> **You may not need to build this.** The lesson's own app does part of it already: ${events}. The camera's built-in MQTT client can publish camera events to a broker, with no app of yours (IoT track, [Events over MQTT](https://axis.mohome.net/Axis_ACAP_Tutorial_IoT/01-events-mqtt/)). Build it yourself to learn how the parts fit together, or when you need what the camera can't do alone: your own topics and payloads, readings as well as states, or settings in one place.`);
    G.push("");
  }
  G.push("## Before you start");
  G.push("");
  G.push("- Do the [Foundations lessons](https://axis.mohome.net/Axis_ACAP_Tutorials/) first: they set up your computer, `build.sh` and `cam.sh`.");
  G.push("- You don't need to have done the lessons the components come from, but each step links to the lesson that explains its part in detail.");
  G.push(`- Your camera needs AXIS OS ${resolved.compat.os.min} or later${resolved.compat.soc ? `, and one of these chips: ${resolved.compat.soc.map((s) => s.toUpperCase().replace("ARTPEC", "ARTPEC-")).join(", ")}` : ""}.`);
  G.push(`- Make a folder for the app, for example \`${sel.appName}\`. Each step tells you which files to add or change in it. If you get stuck, every step's files are in the reference solution.`);
  G.push("");
  for (const s of steps) {
    const part = s.component ? catalogue.components[s.component] : catalogue.runtime;
    const sec = sections(part.guide);
    G.push(`## Step ${s.n}: ${s.title}`);
    G.push("");
    if (sec["what it does"]) G.push(fill(sec["what it does"], sel), "");
    const added = Object.keys(s.files).filter((f) => !(s.prev && f in s.prev));
    const changed = Object.keys(s.files).filter((f) => s.prev && f in s.prev && s.prev[f] !== s.files[f]);
    G.push("### The files");
    G.push("");
    if (added.length) G.push(`New: ${added.map((f) => `\`${f}\``).join(", ")}.`);
    if (changed.length) G.push(`Changed: ${changed.map((f) => `\`${f}\``).join(", ")}.`);
    G.push("");
    if (s.n > 1) {
      // The change that matters most: main.cpp, or else the manifest.
      const shown = s.diff["app/main.cpp"] ? "app/main.cpp" : s.diff["app/manifest.json"] ? "app/manifest.json" : null;
      if (shown) {
        G.push(`The changes in \`${shown}\` (lines with \`+\` are new):`);
        G.push("");
        G.push("```diff");
        G.push(shown === "app/main.cpp" ? s.diff[shown] : compact(s.diff[shown]));
        G.push("```");
        G.push("");
      }
    }
    if (s.component) {
      const c = catalogue.components[s.component].json;
      const params = s.n === steps.find((x) => x.component && catalogue.components[x.component].json.role === "analyzer")?.n
        ? [CAMERA_PARAM, ...paramsOf(catalogue.components[s.component])] : paramsOf(catalogue.components[s.component]);
      if (params.length) {
        G.push("New settings in `app/manifest.json`:");
        G.push("");
        G.push(paramTable(params));
        G.push("");
      }
      const deps = (c.deps ?? []).filter((d) => !steps.some((x) => x.n < s.n && x.component && (catalogue.components[x.component].json.deps ?? []).includes(d)));
      if (deps.length) {
        G.push(`The \`Dockerfile\` now also builds ${deps.map((d) => catalogue.deps[d].json.title).join(" and ")}, and the \`Makefile\` links ${deps.length === 1 ? "it" : "them"} into the app.`);
        G.push("");
      }
    }
    if (sec["how it works"]) G.push("### How it works", "", fill(sec["how it works"], sel), "");
    if (sec["how it connects"]) G.push("### How it connects", "", fill(sec["how it connects"], sel), "");
    if (sec["try it"]) G.push("### Try it", "", fill(sec["try it"], sel), "");
  }
  // How the parts are connected: the routes and the one-result choices.
  const routed = comps.filter((c) => c.json.route);
  const chosen = comps.filter((c) => c.json.choose);
  if (routed.length || chosen.length) {
    const all = signalsOf(comps);
    const name = (ref) => all.find((sig) => sig.ref === ref)?.label ?? ref;
    const list = (value) => (value === "*" ? "everything" : value ? value.split(",").map((r) => `${name(r.trim())} (\`${r.trim()}\`)`).join(", ") : "nothing");
    G.push("## How the parts are connected");
    G.push("");
    G.push("By default every result goes to every part that passes results on. In this app:");
    G.push("");
    for (const c of routed) G.push(`- **${c.json.route.label}** gets ${list(c.json.route.default ?? "*")}: setting \`${c.json.route.param}\`.`);
    for (const c of chosen) {
      const p = c.json.params.find((x) => x.name === c.json.choose.param);
      G.push(`- **${c.json.choose.label}** ${p?.default ? `${name(p.default)} (\`${p.default}\`)` : "the first one that arrives"}: setting \`${c.json.choose.param}\`.`);
    }
    G.push("");
    G.push("Where this happens in the code: `main.cpp` registers each of these sinks with the setting that is its route, such as `app.add_sink(mqtt, \"Mqtt_Send\")`, and `App::deliver()` (`app.cpp`, section 4) hands a message only to the sinks whose route lets it through. The routes are settings, so you can change them while the app runs, on the settings page or with `cam.sh set`, without building again.");
    G.push("");
  }
  G.push("## Test it all together");
  G.push("");
  const has = (role) => comps.some((c) => c.json.role === role);
  const ids = comps.map((c) => c.json.id);
  G.push("With every part in place:");
  G.push("");
  if (has("analyzer") || has("source")) G.push("- The log shows the results as they change: `cam.sh logs " + sel.appName + "`.");
  if (ids.includes("overlay-text")) G.push("- The live view shows a panel with a row for every reading and state.");
  if (ids.includes("mqtt-publish")) G.push("- `mosquitto_sub -t 'camera1/#' -v` shows the same readings and states arriving at the broker.");
  G.push("");
  G.push("Then check that it copes when things go wrong. These are the cases the app's design is for:");
  G.push("");
  G.push(`- **Change a setting while it runs**, for example with \`cam.sh set ${sel.appName} ...\`. It applies without a restart.`);
  if (ids.includes("mqtt-publish")) G.push("- **Stop the broker** for a minute. The app keeps running and the panel keeps updating; when the broker is back, what you missed arrives.");
  G.push(`- **Stop the app** with \`cam.sh stop ${sel.appName}\`. The log ends with \`Stopped\`${ids.includes("mqtt-publish") ? ", and the broker gets `offline` and the final states first" : ""}.`);
  G.push("");
  G.push("## Where to go next");
  G.push("");
  G.push("- Read the lessons the components come from, linked above: they explain each part in more depth.");
  G.push("- Change a component: for example, make the color check report the area's brightness as well, as a new `Observation`. Every sink shows it without changes.");
  G.push("- Write your own component: copy one of the same role, rename the class, and add it to `main.cpp`, the `Makefile` and the manifest, as in the steps above.");
  G.push("");
  return G.join("\n");
}

// --- Putting it together -----------------------------------------------------------

// A recipe can start some settings at other values than the components'
// defaults, such as the object a hard hat check counts.
function withDefaults(catalogue, defaults) {
  if (!defaults || !Object.keys(defaults).length) return catalogue;
  const components = {};
  for (const [id, c] of Object.entries(catalogue.components)) {
    const params = c.json.params.map((p) => (p.name in defaults ? { ...p, default: String(defaults[p.name]) } : p));
    const route = c.json.route && c.json.route.param in defaults ? { ...c.json.route, default: String(defaults[c.json.route.param]) } : c.json.route;
    components[id] = { ...c, json: { ...c.json, params, route } };
  }
  return { ...catalogue, components };
}

export function generate(baseCatalogue, selection) {
  const catalogue = withDefaults(baseCatalogue, selection.defaults);
  const sel = {
    appName: selection.appName ?? "my_solution",
    title: selection.title ?? "My solution",
    components: selection.components ?? [],
    soc: selection.soc,
    camera: selection.camera,
  };
  const resolved = resolve(catalogue, sel);
  if (resolved.problems.length) return { ok: false, problems: resolved.problems, steps: [], guide: "", project: {} };

  const steps = [];
  let prev = null;
  const included = [];
  const plan = [null, ...resolved.ordered];
  plan.forEach((c, k) => {
    if (c) included.push(c);
    const files = filesFor(catalogue, sel, included, k + 1);
    const diff = {};
    for (const [f, text] of Object.entries(files)) {
      if (!prev || prev[f] !== text) diff[f] = lineDiff(prev?.[f] ?? "", text);
    }
    steps.push({
      n: k + 1,
      title: c ? `add ${lowerFirst(c.json.title)}` : "the app skeleton",
      component: c?.json.id ?? null,
      files,
      prev,
      diff,
    });
    prev = files;
  });
  const text = guide(catalogue, sel, steps, resolved);
  for (const s of steps) delete s.prev;
  return { ok: true, problems: [], steps, guide: text, project: steps[steps.length - 1].files, compat: resolved.compat };
}
