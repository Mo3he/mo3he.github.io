// Fictional recording metadata for the offline UI; refresh the copied UI and sample XML from the app's camera-facing screen/API when it changes.
// clips/ (see clips/CREDITS.txt) and the sample video code below belong to the preview only: keep them.
"use strict";

// The sample video each recording plays.
const CLIPS = { "sample-0003": "entrance", "sample-0002": "parking", "sample-0001": "front_door" };

const recordingsXml = `<?xml version="1.0" encoding="UTF-8"?>
<root><recordinglist>
  <recording recordingid="sample-0003" diskid="SD_DISK" starttime="2026-01-11T09:18:00Z" starttimelocal="2026-01-11T10:18:00+01:00" stoptime="2026-01-11T09:31:42Z" recordingtype="triggered" eventtrigger="Sample motion event" recordingstatus="completed"><video mimetype="video/x-h264" resolution="1920x1080"/></recording>
  <recording recordingid="sample-0002" diskid="SD_DISK" starttime="2026-01-11T08:42:15Z" starttimelocal="2026-01-11T09:42:15+01:00" stoptime="2026-01-11T08:57:15Z" recordingtype="continuous" eventtrigger="Scheduled sample" recordingstatus="completed"><video mimetype="video/x-h265" resolution="1920x1080"/></recording>
  <recording recordingid="sample-0001" diskid="SD_DISK" starttime="2026-01-10T18:05:00Z" starttimelocal="2026-01-10T19:05:00+01:00" stoptime="2026-01-10T18:06:28Z" recordingtype="triggered" eventtrigger="Sample door contact" recordingstatus="completed"><video mimetype="video/x-h264" resolution="1280x720"/></recording>
</recordinglist></root>`;

const disksXml = `<?xml version="1.0" encoding="UTF-8"?><root><disklist><disk diskid="SD_DISK" status="OK"/></disklist></root>`;
const cameraValues = {
  "root.Network.HostName": "camera-sample.example.invalid",
  "root.Brand.ProdShortName": "Sample Camera Model",
  "root.Properties.System.SerialNumber": "SAMPLE-000000",
};

function response(body, status = 200, type = "text/plain") {
  return new Response(body, { status, headers: { "Content-Type": type } });
}

window.fetch = async (input) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  if (url.origin !== location.origin) return response("Offline preview blocks external requests.", 403);
  if (url.pathname.endsWith("/axis-cgi/disks/list.cgi")) return response(disksXml, 200, "application/xml");
  if (url.pathname.endsWith("/axis-cgi/record/list.cgi")) return response(recordingsXml, 200, "application/xml");
  if (url.pathname.endsWith("/axis-cgi/param.cgi")) {
    const group = url.searchParams.get("group") || "";
    return response(`${group}=${cameraValues[group] || "Fictional sample"}\n`);
  }
  if (url.pathname.endsWith("/axis-cgi/record/export/exportrecording.cgi"))
    return response("Offline preview: no recording media is available or generated.", 403);
  return response("Offline preview: this endpoint is not available.", 404);
};

// The player: whatever part of a recording is asked for, it gets the recording's
// sample clip, over and over. A codec this browser cannot play stays unplayed,
// as on a camera, and the app says why.
const sample = document.getElementById("video");
const mediaSrc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
Object.defineProperty(sample, "src", {
  configurable: true,
  get() {
    return mediaSrc.get.call(this);
  },
  set(url) {
    const id = new URL(url, location.href).searchParams.get("recordingid");
    // browserDecodes, CODECS and state are the app's own, from app.js
    const rec = state.recordings.find((item) => item.id === id);
    if (!rec || !CLIPS[id] || !browserDecodes(rec.mime)) {
      this.removeAttribute("src");
      this.removeAttribute("poster");
      this.load();
      return;
    }
    this.loop = true;
    this.muted = true;
    this.poster = `clips/${CLIPS[id]}.webp`;
    mediaSrc.set.call(this, `clips/${CLIPS[id]}.mp4`);
  },
});

const stage = document.createElement("div");
stage.className = "sample-stage";
sample.replaceWith(stage);
// The label on the picture is also the credit that the clips' license asks for;
// it links to the rest, in clips/CREDITS.txt.
stage.append(sample, Object.assign(document.createElement("a"), {
  className: "sample-label", href: "clips/CREDITS.txt", target: "_blank", rel: "noopener",
  textContent: "Demo: sample video \u00b7 MEVA, CC BY 4.0",
}));
const css = document.createElement("style");
css.textContent =
  ".sample-stage { position: relative; } .sample-label { position: absolute; top: 6px; left: 6px; padding: 1px 6px; " +
  "border-radius: 3px; background: rgba(0,0,0,.55); color: #fff; font-size: 11px; text-decoration: none; }";
document.head.append(css);

const exportButton = document.getElementById("export");
const disableExport = () => {
  if (!exportButton.disabled) exportButton.disabled = true;
  exportButton.title = "Offline preview: recording export is disabled.";
};
new MutationObserver(disableExport).observe(exportButton, { attributes: true, attributeFilter: ["disabled"] });
disableExport();

document.addEventListener(
  "click",
  (event) => {
    const target = event.target.closest("#export, #retry, #report");
    if (!target) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    document.getElementById("status").textContent =
      target.id === "report" ? "Offline preview: reports are disabled." : "Offline preview: export is disabled.";
  },
  true,
);
