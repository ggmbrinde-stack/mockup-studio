/* Local diagnostics. ES3: no raw exception, status, path or document data crosses this boundary. */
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
    if (!t || t > now + 60000 || now - t > 30 * 86400000) { try { new File(dir.fsName + "/delivery/" + files[i].name.slice(7, 31) + ".json").remove(); files[i].remove(); } catch (ignore2) {} }
    else kept.push({ file: files[i], time: t });
  }
  kept.sort(function (a, b) { return b.time - a.time; });
  for (var j = 20; j < kept.length; j++) { try { new File(dir.fsName + "/delivery/" + kept[j].file.name.slice(7, 31) + ".json").remove(); kept[j].file.remove(); } catch (ignore3) {} }
};
VB.reportConsent = function (enabled) {
  try {
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    if (typeof enabled === "boolean") {
      var prior = VB._reportConsentState(dir);
      /* No endpoint exists yet. Consent for local-only reporting cannot authorize an unknown future destination. */
      var choice = { enabled: enabled, enabledAt: enabled ? (prior && prior.enabled ? prior.enabledAt : VB._reportUtc(new Date())) : "", destination: "", noticeVersion: 0 };
      var stamp = new Date().getTime();
      VB._reportConsentSeq = Math.max(stamp, (VB._reportConsentSeq || 0) + 1);
      var name = "consent-" + VB._reportConsentSeq + "-" + ("000000" + Math.floor(Math.random() * 1000000)).slice(-6) + ".json";
      if (!VB._reportAtomic(dir, name, choice)) return VB.toJSON({ ok: false });
    }
    var current = VB._reportConsentState(dir);
    return VB.toJSON({ ok: true, enabled: !!(current && current.enabled) });
  } catch (ignore3) { return VB.toJSON({ ok: false }); }
};
VB.reportEvent = function (encoded) {
  try {
    var source = VB.fromJSON(decodeURIComponent(String(encoded || "")));
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    var features = { vectorize: 1, daemon: 1 }, stages = { export: 1, bounds: 1, launch: 1, agent: 1, placement: 1, daemon_start: 1, daemon_stop: 1, cancellation: 1 },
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
    VB._reportPrune(dir);
    return VB.toJSON({ ok: true, reportId: id });
  } catch (ignore2) { return VB.toJSON({ ok: false }); }
};
VB.reportList = function () {
  try {
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false, reports: [] });
    VB._reportPrune(dir);
    var files = VB._reportFiles(dir), out = [], consent = VB._reportConsentState(dir);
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
        delivery: receipt && receipt.delivered ? "sent" : consent && consent.enabled && consent.noticeVersion === 1 && consent.destination && r.utc > consent.enabledAt ? "pending" : "local" });
    }
    out.sort(function (a, b) { return a.utc < b.utc ? 1 : a.utc > b.utc ? -1 : 0; });
    return VB.toJSON({ ok: true, reports: out, enabled: !!(consent && consent.enabled) });
  } catch (ignore4) { return VB.toJSON({ ok: false, reports: [] }); }
};
VB.reportDelete = function (id) {
  try {
    if (!/^[0-9a-f]{24}$/.test(String(id))) return VB.toJSON({ ok: false });
    var dir = VB._reportFolder(); if (!dir) return VB.toJSON({ ok: false });
    var file = new File(dir.fsName + "/report-" + id + ".json");
    if (file.exists && !file.remove()) return VB.toJSON({ ok: false });
    var receipt = new File(dir.fsName + "/delivery/" + id + ".json");
    if (receipt.exists) receipt.remove();
    return VB.toJSON({ ok: true });
  } catch (ignore) { return VB.toJSON({ ok: false }); }
};
