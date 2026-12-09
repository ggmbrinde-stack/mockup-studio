/* Local diagnostics. ES3. report-<id>.json holds only allowlisted fields (no raw exception, status, path or
   document data). details-<id>.json, kept beside it for the automatic Notion report (Brief F), holds the error
   message, export settings and log tails as they are, plus the open documents' names; it is never shown or sent as
   is: agent/bug-reports.js scrubs every text and removes those names before anything leaves this PC. */
$.global.VB = $.global.VB || {};
var VB = $.global.VB;

VB._reportDir = function () { return VB.getBridgeFolderPath() + "/bug-reports"; };
VB._reportUtc = function (date) {
  function pad(n, width) { return ("0000" + n).slice(-width); }
  return date.getUTCFullYear() + "-" + pad(date.getUTCMonth() + 1, 2) + "-" + pad(date.getUTCDate(), 2) + "T" +
    pad(date.getUTCHours(), 2) + ":" + pad(date.getUTCMinutes(), 2) + ":" + pad(date.getUTCSeconds(), 2) + "." + pad(date.getUTCMilliseconds(), 3) + "Z";
};
VB._reportParseUtc = function (text) {
  var m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)\.(\d{3})Z$/.exec(String(text || ""));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])) : 0;
};
VB._reportSafe = function (value, allowed, fallback) {
  return typeof value === "string" && allowed[value] ? value : fallback;
};
VB._reportAtomic = function (dir, name, value) {
  var tmp = new File(dir.fsName + "/." + name + "." + Math.floor(Math.random() * 1000000000) + ".tmp");
  tmp.encoding = "UTF-8";
  if (!tmp.open("w")) return false;
  try { tmp.write(VB.toJSON(value)); } finally { tmp.close(); }
  if (tmp.length < 2 || !tmp.rename(name)) { try { tmp.remove(); } catch (ignore) {} return false; }
  return true;
};
VB._reportFolder = function () {
  var root = VB.ensureBridgeFolder();
  if (!root) return null;
  var dir = new Folder(VB._reportDir());
  return (dir.exists || dir.create()) ? dir : null;
};
VB._reportFiles = function (dir) {
  return dir.getFiles(function (f) { return f instanceof File && /^report-[0-9a-f]{24}\.json$/.test(f.name); });
};
VB._reportConsentState = function (dir) {
  var choices = dir.getFiles(function (f) { return f instanceof File && /^consent-[0-9]{13}-[0-9]{6}\.json$/.test(f.name); });
  choices.sort(function (a, b) { return a.name < b.name ? 1 : -1; });
  try { return choices.length ? VB.fromJSON(VB.readTextFile(choices[0].fsName)) : null; } catch (ignore) { return null; }
};
VB._reportPrune = function (dir) {
  var files = VB._reportFiles(dir), now = new Date().getTime(), kept = [];
  for (var i = 0; i < files.length; i++) {
    var data = null;
    try { data = VB.fromJSON(VB.readTextFile(files[i].fsName)); } catch (ignore) {}
    var t = data && VB._reportParseUtc(data.utc);
    if (!t || t > now + 60000 || now - t > 30 * 86400000) { try { VB._reportRemoveExtras(dir, files[i].name.slice(7, 31)); files[i].remove(); } catch (ignore2) {} }
    else kept.push({ file: files[i], time: t });
  }
  kept.sort(function (a, b) { return b.time - a.time; });
  for (var j = 20; j < kept.length; j++) { try { VB._reportRemoveExtras(dir, kept[j].file.name.slice(7, 31)); kept[j].file.remove(); } catch (ignore3) {} }
};
VB._reportRemoveExtras = function (dir, id) {
  var extras = [dir.fsName + "/delivery/" + id + ".json", dir.fsName + "/details-" + id + ".json"];
  for (var i = 0; i < extras.length; i++) { var f = new File(extras[i]); if (f.exists) f.remove(); }
};
/* Sending is on unless the latest choice says off (the Bug reports switch, default on). */
VB._reportSendingOn = function (dir) {
  var c = VB._reportConsentState(dir);
  return !(c && c.enabled === false);
};
/* The last `max` characters of a text file, or "". */
VB._reportTail = function (path, max) {
  var f = new File(path), text = "";
  if (!f.exists) return "";
  f.encoding = "UTF-8";
  if (!f.open("r")) return "";
  try { if (f.length > max) f.seek(f.length - max); text = f.read(); } catch (ignore) { text = ""; } finally { f.close(); }
  return String(text || "");
};
VB._reportClip = function (value, max) { var t = typeof value === "string" ? value : ""; return t.length > max ? t.slice(0, max) : t; };
/* The details file for one report: free text stays local until the sender scrubs it. */
VB._reportDetails = function (dir, id, source) {
  var d = source && typeof source === "object" ? source : {};
  var lines = [], i;
  if (d.panelLog && d.panelLog.length) for (i = Math.max(0, d.panelLog.length - 100); i < d.panelLog.length; i++) lines.push(VB._reportClip(d.panelLog[i], 400));
  var names = [];
  try { for (i = 0; i < app.documents.length && names.length < 40; i++) { names.push(String(app.documents[i].name)); names.push(String(app.documents[i].name).replace(/\.[^.]*$/, "")); } } catch (ignore) {}
  var agentLog = "";
  try { agentLog = VB._reportTail(VB.agentPaths().log, 8000); } catch (ignore2) {}
  var details = { message: VB._reportClip(d.message, 2000), agentState: /^[A-Za-z]{1,24}$/.test(String(d.agentState || "")) ? String(d.agentState) : "",
    exportSettings: VB._reportClip(d.exportSettings, 1000), panelLog: lines, agentLog: agentLog, scrubNames: names };
  return VB._reportAtomic(dir, "details-" + id + ".json", details);
};
VB.reportConsent = function (enabled) {
  try {
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    if (typeof enabled === "boolean") {
      var prior = VB._reportConsentState(dir);
      /* The Bug reports switch for the automatic Notion reports (default on; noticeVersion 2). */
      var choice = { enabled: enabled, enabledAt: enabled ? (prior && prior.enabled ? prior.enabledAt : VB._reportUtc(new Date())) : "", destination: "notion", noticeVersion: 2 };
      var stamp = new Date().getTime();
      VB._reportConsentSeq = Math.max(stamp, (VB._reportConsentSeq || 0) + 1);
      var name = "consent-" + VB._reportConsentSeq + "-" + ("000000" + Math.floor(Math.random() * 1000000)).slice(-6) + ".json";
      if (!VB._reportAtomic(dir, name, choice)) return VB.toJSON({ ok: false });
    }
    return VB.toJSON({ ok: true, enabled: VB._reportSendingOn(dir) });
  } catch (ignore3) { return VB.toJSON({ ok: false }); }
};
VB.reportEvent = function (encoded) {
  try {
    var source = VB.fromJSON(decodeURIComponent(String(encoded || "")));
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    var features = { vectorize: 1, daemon: 1 }, stages = { "export": 1, bounds: 1, launch: 1, agent: 1, placement: 1, daemon_start: 1, daemon_stop: 1, cancellation: 1 },
      codes = { failed: 1, skipped: 1, empty_bounds: 1, no_status: 1, no_svg: 1, timeout: 1, login_required: 1, doc_changed: 1, cancelled: 1, stop_failed: 1 };
    var feature = VB._reportSafe(source.feature, features, "vectorize"), stage = VB._reportSafe(source.stage, stages, "agent"), code = VB._reportSafe(source.code, codes, "failed");
    if (stage === "cancellation") { code = "cancelled"; feature = "vectorize"; }
    var id = "";
    for (var i = 0; i < 3; i++) id += ("00000000" + Math.floor(Math.random() * 4294967296).toString(16)).slice(-8);
    var version = VB.readTextFile(String(VB.extensionPath).replace(/\\/g, "/") + "/CSXS/manifest.xml");
    var vm = /ExtensionBundleVersion="([0-9]+(?:\.[0-9]+){1,3})"/.exec(version || "");
    var illustrator = /^(\d+(?:\.\d+){0,3})/.exec(String(app.version || ""));
    var windows = /Windows[^0-9]*([0-9]+(?:\.[0-9]+){0,3})/i.exec(String($.os || ""));
    var report = { schemaVersion: 1, reportId: id, utc: VB._reportUtc(new Date()), addonVersion: vm ? vm[1] : "unknown",
      illustratorVersion: illustrator ? illustrator[1] : "unknown", windowsVersion: windows ? windows[1] : "unknown",
      feature: feature, stage: stage, code: code, warmChrome: source.warmChrome === true,
      workers: Math.max(1, Math.min(4, Math.floor(Number(source.workers) || 1))),
      daemonStop: VB._reportSafe(source.daemonStop, { not_requested: 1, stopped: 1, failed: 1, unknown: 1 }, "not_requested"),
      elapsedMs: Math.max(0, Math.min(3600000, Math.floor(Number(source.elapsedMs) || 0))) };
    if (stage === "cancellation") report.daemonStop = VB._reportSafe(source.daemonStop, { stopped: 1, failed: 1, unknown: 1 }, "unknown");
    var metadata = null;
    try { metadata = VB.fromJSON(VB.readTextFile(String(VB.extensionPath).replace(/\\/g, "/") + "/build-info.json")); } catch (ignore) {}
    if (metadata && /^[0-9a-f]{40}$/.test(String(metadata.commit || metadata.sha || ""))) report.commitSha = String(metadata.commit || metadata.sha);
    if (!VB._reportAtomic(dir, "report-" + id + ".json", report)) return VB.toJSON({ ok: false });
    if (stage !== "cancellation" && source.details) { try { VB._reportDetails(dir, id, source.details); } catch (ignore4) {} }
    VB._reportPrune(dir);
    return VB.toJSON({ ok: true, reportId: id });
  } catch (ignore2) { return VB.toJSON({ ok: false }); }
};
VB.reportList = function () {
  try {
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false, reports: [] });
    VB._reportPrune(dir);
    var files = VB._reportFiles(dir), out = [], sending = VB._reportSendingOn(dir);
    for (var i = 0; i < files.length; i++) {
      var r = null, receipt = null;
      try { r = VB.fromJSON(VB.readTextFile(files[i].fsName)); } catch (ignore2) {}
      if (!r || r.reportId !== files[i].name.slice(7, 31)) continue;
      try { receipt = VB.fromJSON(VB.readTextFile(dir.fsName + "/delivery/" + r.reportId + ".json")); } catch (ignore3) {}
      var view = { schemaVersion: r.schemaVersion, reportId: r.reportId, utc: r.utc, addonVersion: r.addonVersion,
        illustratorVersion: r.illustratorVersion, windowsVersion: r.windowsVersion, feature: r.feature, stage: r.stage,
        code: r.code, warmChrome: r.warmChrome, workers: r.workers, daemonStop: r.daemonStop, elapsedMs: r.elapsedMs };
      if (/^[0-9a-f]{40}$/.test(String(r.commitSha || ""))) view.commitSha = r.commitSha;
      out.push({ reportId: r.reportId, utc: r.utc, feature: r.feature, stage: r.stage, code: r.code, report: view,
        delivery: receipt && receipt.delivered ? "sent" : receipt && (receipt.skipped || receipt.failed || receipt.attempts >= 5) ? "local" :
          sending && r.stage !== "cancellation" && new File(dir.fsName + "/details-" + r.reportId + ".json").exists ? "pending" : "local" });
    }
    out.sort(function (a, b) { return a.utc < b.utc ? 1 : a.utc > b.utc ? -1 : 0; });
    return VB.toJSON({ ok: true, reports: out, enabled: sending });
  } catch (ignore4) { return VB.toJSON({ ok: false, reports: [] }); }
};
VB.reportDelete = function (id) {
  try {
    if (!/^[0-9a-f]{24}$/.test(String(id))) return VB.toJSON({ ok: false });
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    var file = new File(dir.fsName + "/report-" + id + ".json");
    if (file.exists && !file.remove()) return VB.toJSON({ ok: false });
    VB._reportRemoveExtras(dir, id);
    return VB.toJSON({ ok: true });
  } catch (ignore) { return VB.toJSON({ ok: false }); }
};
/* Starts the Notion sender in the background (agent/bug-reports.js --send). Never blocks: the panel calls it after
   a failure report, and every 30 min while reports are pending, never at startup. Nothing starts while sending is
   off or the credential file is absent (its existence only: the host never reads it). */
/* True when the unlocked key file is usable: a small file shaped like {"token": "<20-200 safe characters>"}, as the
   sender requires. Size and shape only; the value never leaves this function. */
VB._reportKeyUsable = function (path) {
  var f = new File(path);
  if (!f.exists || f.length < 20 || f.length > 4096) return false;
  var text = VB.readTextFile(path).replace(/^\uFEFF/, "").replace(/^\s+|\s+$/g, "");
  return text.charAt(0) === "{" && text.charAt(text.length - 1) === "}" && /"token"\s*:\s*"[A-Za-z0-9_\-]{20,200}"/.test(text);
};
/* Brief G: is the Notion key unlocked on this PC? "active" (a usable notion-report.local.json), "locked" (the shipped
   notion-report.enc.json, and no usable unlocked file), or "none". The encrypted file is only checked for existence.
   For "locked" it also returns what the panel needs to start `node bug-reports.js --unlock` itself (the password
   goes on stdin). */
VB.reportKeyState = function () {
  try {
    var ext = String(VB.extensionPath).replace(/\\/g, "/");
    if (VB._reportKeyUsable(ext + "/agent/notion-report.local.json")) return VB.toJSON({ ok: true, state: "active" });
    if (!(new File(ext + "/agent/notion-report.enc.json")).exists) return VB.toJSON({ ok: true, state: "none" });
    var node = VB.getNodeExe(), script = new File(ext + "/agent/bug-reports.js");
    var nodeFile = node && node !== "node" ? new File(node) : null;
    return VB.toJSON({ ok: true, state: "locked", node: nodeFile && nodeFile.exists ? nodeFile.fsName : "",
      script: script.exists ? script.fsName : "" });
  } catch (e) { return VB.toJSON({ ok: false }); }
};
VB.reportSend = function () {
  try {
    var now = new Date().getTime();
    if (VB._reportSendAt && now - VB._reportSendAt < 20000) return VB.toJSON({ ok: true, skipped: "recent" });
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    if (!VB._reportSendingOn(dir)) return VB.toJSON({ ok: true, skipped: "off" });
    var ext = String(VB.extensionPath).replace(/\\/g, "/");
    if (!VB._reportKeyUsable(ext + "/agent/notion-report.local.json")) return VB.toJSON({ ok: true, skipped: "noCredential" });
    var node = VB.getNodeExe(), script = ext + "/agent/bug-reports.js";
    if (!node || !(new File(node)).exists || !(new File(script)).exists) return VB.toJSON({ ok: false });
    var args = VB.quote(script) + " --send --folder " + VB.quote(dir.fsName);
    VB._reportSendAt = now;
    var launched = VB._psLaunch(VB.agentPaths(), "reports", VB._startHiddenProcess("'" + String(node).replace(/'/g, "''") + "'", args));
    return VB.toJSON({ ok: launched === "ok" });
  } catch (e) { return VB.toJSON({ ok: false }); }
};
