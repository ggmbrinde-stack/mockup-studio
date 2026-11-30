/* Vectorizer Bridge - launches the Node agent that drives vectorizer.ai.
   Illustrator's ExtendScript has no `system` object, so work is started from launcher
   files instead of a process API. The launcher is PowerShell: Windows 11 ships without
   VBScript and managed PCs block .vbs outright, which made every agent start vanish with
   no trace and left the panel waiting for a status that never came.
   v2: per-job status paths + unique launchers for bounded parallel batch
   (same profile; never concurrent Chrome). */

var VB = $.global.VB;

VB.agentPaths = function () {
  var ext = String(VB.extensionPath).replace(/\\/g, "/");
  var bridge = VB.getBridgeFolderPath();
  return {
    agent: ext + "/agent",
    run: ext + "/agent/run.js",
    login: ext + "/agent/login.js",
    autologin: ext + "/agent/autologin.js",
    adminConfig: ext + "/js/admin-config.js",
    profile: bridge + "/vectorizer-profile",
    out: bridge + "/agent-downloads",
    status: bridge + "/agent-status.json",
    debug: bridge + "/agent-debug",
    log: bridge + "/agent-log.txt",
    work: bridge
  };
};

VB.agentStatusPath = function () { return VB.agentPaths().status; };

VB.daemonStatus = function () {
  try {
    var p = VB.agentPaths();
    var text = VB.readTextFile(p.work + "/agent-daemon.json");
    if (!text) return VB.toJSON({ state: "stopped" });
    var s = null; try { s = VB.fromJSON(text); } catch (e0) { s = null; }
    if (!s) return VB.toJSON({ state: "stopped" });
    if (s.state === "stopping") return VB.toJSON({ state: "stopping", pid: s.pid || 0 });
    if (!s.port) return VB.toJSON({ state: s.state === "stopping" ? "stopping" : "starting", pid: s.pid || 0 });
    var age = new Date().getTime() - Number(s.time || 0);
    // The daemon heartbeats agent-daemon.json every minute: 3 min of silence = gone.
    if (!(age >= 0 && age < 3 * 60 * 1000)) return VB.toJSON({ state: "stale" });
    return VB.toJSON({ state: "running", port: s.port, pid: s.pid, browserPid: s.browserPid, workers: s.workers || 1, token: s.token || "" });
  } catch (e) { return VB.toJSON({ state: "stopped" }); }
};

VB.getNodeExe = function () {
  var candidates = [];
  try { candidates.push(String($.getenv("ProgramFiles")).replace(/\\/g, "/") + "/nodejs/node.exe"); } catch (e) { }
  try { candidates.push(String($.getenv("ProgramW6432")).replace(/\\/g, "/") + "/nodejs/node.exe"); } catch (e2) { }
  try { candidates.push(String($.getenv("LOCALAPPDATA")).replace(/\\/g, "/") + "/Programs/nodejs/node.exe"); } catch (e2b) { }
  try {
    var user = String($.getenv("USERPROFILE")).replace(/\\/g, "/");
    candidates.push(user + "/scoop/apps/nodejs-lts/current/node.exe");
    candidates.push(user + "/scoop/apps/nodejs/current/node.exe");
    candidates.push(user + "/AppData/Roaming/nvm/current/node.exe");
    candidates.push(user + "/AppData/Local/Volta/bin/node.exe");
  } catch (e2c) { }
  candidates.push("C:/Program Files/nodejs/node.exe");
  for (var i = 0; i < candidates.length; i++) {
    try { var f = new File(candidates[i]); if (f.exists) return f.fsName; } catch (e3) { }
  }
  // Anywhere else on PATH (nvm-windows, Chocolatey, a custom folder).
  try {
    var parts = String($.getenv("PATH") || "").split(";");
    for (var j = 0; j < parts.length; j++) {
      var dir = parts[j].replace(/"/g, "").replace(/\\/g, "/").replace(/\/+$/, "");
      if (!dir) continue;
      try { var g = new File(dir + "/node.exe"); if (g.exists) return g.fsName; } catch (e4) { }
    }
  } catch (ePath) { }
  return "node";
};

VB.ensureFolder = function (path) {
  try { var f = new Folder(path); if (!f.exists) f.create(); return true; } catch (e) { return false; }
};
VB.quote = function (value) { return '"' + String(value).replace(/"/g, "") + '"'; };
VB.NODE_MISSING = "Node.js was not found on this PC, so the vectorizer cannot start. Install Node.js LTS from nodejs.org, then run Install-Mockup-Studio.cmd again.";

/* PowerShell body that starts a written .cmd hidden. ExtendScript cannot start a process
   itself, so the .ps1 is started by a one-line .cmd trampoline (see _psLaunch). */
VB._startHiddenCmd = function (cmdPath) {
  return "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','" + String(cmdPath).replace(/\//g, "\\") + "' -WindowStyle Hidden";
};

/* Launch a PowerShell script hidden. VBScript used to do this; Windows 11 no longer
   ships it by default and some managed PCs block .vbs, so a start could disappear
   silently. The .ps1 holds the work; a .cmd trampoline starts PowerShell with
   -WindowStyle Hidden and returns at once, so nothing stays on screen.
   Returns "ok" or "error: ...". */
VB._psLaunch = function (p, key, psBody) {
  try {
    if (!p || !p.work) return "error: no work folder for launcher";
    VB._launchSeq = (VB._launchSeq || 0) + 1;
    var seq = String(VB._launchSeq);
    var psPath = p.work + "/agent-" + key + "-" + seq + ".ps1";
    var ps = new File(psPath); ps.encoding = "UTF-8";
    if (!ps.open("w")) return "error: cannot write " + psPath;
    ps.write("$ErrorActionPreference = 'Continue'\r\n" + String(psBody) + "\r\n");
    ps.close();
    var psCheck = new File(psPath);
    if (!psCheck.exists || psCheck.length < 10) return "error: launcher not written: " + psPath;
    var cmdPath = p.work + "/agent-" + key + "-" + seq + ".cmd";
    var cmd = new File(cmdPath); cmd.encoding = "ASCII";
    if (!cmd.open("w")) return "error: cannot write " + cmdPath;
    cmd.writeln("@echo off");
    cmd.writeln('start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + String(psPath).replace(/\//g, "\\") + '"');
    cmd.writeln("exit /b 0");
    cmd.close();
    var cmdCheck = new File(cmdPath);
    if (!cmdCheck.exists || cmdCheck.length < 12) return "error: launcher not written: " + cmdPath;
    cmdCheck.execute();
    VB.log("psLaunch " + key + " (" + psPath + ")");
    return "ok";
  } catch (e) { return "error: " + e; }
};

VB._agentStatusDefault = function () {
  try { var p = VB.agentPaths(); return p.status; } catch (e) { return ""; }
};
VB._isSafeStatusPath = function (p, statusPath) {
  try {
    if (!statusPath) return true;
    var s = String(statusPath).replace(/\\/g, "/").toLowerCase();
    var w = String(p.work).replace(/\\/g, "/").toLowerCase();
    return s.indexOf(w) === 0 && s.indexOf("agent-status") >= 0 && /\.json$/i.test(s);
  } catch (e) { return false; }
};
VB._statusKey = function (statusPath) {
  try {
    var n = String(statusPath).replace(/^.*[\\\/]/, "").replace(/[^A-Za-z0-9_-]+/g, "_");
    return n || "run";
  } catch (e) { return "run"; }
};

/* mode: "run" | "login" | "daemon-start" | "daemon-stop" | "daemon-status".
   For "run", extra may be a per-job status JSON path (bounded parallel batch).
   For "daemon-start", extra may be worker count ("1"-"4").
   Returns "started" or "error: ...". */
VB.agentStart = function (mode, pngPath, extra) {
  try {
    var p = VB.agentPaths();
    VB.ensureFolder(p.profile); VB.ensureFolder(p.out); VB.ensureFolder(p.debug); VB.ensureFolder(p.work);

    var node = VB.getNodeExe();
    // Refuse loudly instead of writing a launcher that fails inside cmd.exe and leaves
    // the panel waiting for a status file that will never appear.
    if (!(new File(node)).exists) {
      VB.log("agentStart blocked: node.exe not found");
      return "error: " + VB.NODE_MISSING;
    }
    var script = p.run;
    if (mode === "login") script = p.login;
    else if (mode === "autologin") script = p.autologin;
    var scriptFile = new File(script);
    if (!scriptFile.exists) return "error: agent script not found: " + script;

    var statusPath = p.status;
    var customStatus = false;
    if (mode === "run" && extra && String(extra).length > 5) {
      if (VB._isSafeStatusPath(p, extra)) { statusPath = String(extra).replace(/\\/g, "/"); customStatus = (statusPath.toLowerCase() !== String(p.status).replace(/\\/g, "/").toLowerCase()); }
    }

    if (mode === "run") {
      var statusFile = new File(statusPath);
      try {
        if (statusFile.exists) {
          try {
            var prevRaw = VB.readTextFile(statusPath);
            var prev = prevRaw ? VB.fromJSON(prevRaw) : null;
            var prevAge = prev ? (new Date().getTime() - Number(prev.time || 0)) : 9999999;
            var prevBusy = prev && prev.state && prev.state !== "done" && prev.state !== "error" && prev.state !== "loginClosed" && prev.state !== "cancelled";
            var prevHasPid = !!(prev && (parseInt(prev.pid, 10) > 0 || parseInt(prev.browserPid, 10) > 0 || prev.viaDaemon === true || prev.daemon === true));
            // Allow takeover of a stale pre-launch "starting" marker with no evidence of a live process.
            var staleLaunch = (prev && prev.state === "starting" && !prevHasPid && prevAge >= 12000);
            if (prevBusy && prevAge >= 0 && prevAge < 120000 && !staleLaunch) {
              VB.log("agentStart blocked: previous run still active (" + prev.state + ") status=" + statusPath);
              return "error: previous run is still starting or using this profile. Cancel it and wait a moment, then try again.";
            }
          } catch (ePrev) {}
        }
        statusFile.encoding = "UTF-8";
        if (statusFile.open("w")) { statusFile.write('{"time":' + (new Date().getTime()) + ',"state":"starting"}'); statusFile.close(); }
        else if (statusFile.exists) { statusFile.remove(); }
      } catch (eStatus) { try { if (statusFile.exists) statusFile.remove(); } catch (eStatus2) { } }
    } else if (mode !== "login" && mode !== "autologin" && mode.indexOf("daemon-") !== 0) {
      var statusFile0 = new File(p.status);
      try { if (statusFile0.exists) statusFile0.remove(); } catch (eS0) {}
    }

    if (mode === "login" || mode === "autologin") {
      try {
        if ((new File(p.work + "/agent-daemon.json")).exists) {
          var loginStop = VB.agentStart("daemon-stop", "");
          if (loginStop !== "started") return loginStop;
          return "error: warm Chrome is stopping. Wait for it to close, then retry sign-in.";
        }
      } catch (eDaemonStop) { return "error: could not confirm warm Chrome stopped."; }
    }

    var args = [];
    if (mode === "login") {
      args.push(VB.quote(script)); args.push("--profile " + VB.quote(p.profile)); args.push("--status " + VB.quote(p.status)); args.push("--window app");
    } else if (mode === "autologin") {
      args.push(VB.quote(script)); args.push("--profile " + VB.quote(p.profile)); args.push("--status " + VB.quote(p.status));
      args.push("--config " + VB.quote(p.adminConfig));
    } else if (mode === "daemon-start" || mode === "daemon-stop" || mode === "daemon-status") {
      var ctl = p.agent + "/daemon-ctl.js"; var ctlFile = new File(ctl);
      if (!ctlFile.exists) return "error: daemon-ctl not found: " + ctl;
      args.push(VB.quote(ctl)); args.push(mode === "daemon-start" ? "start" : (mode === "daemon-stop" ? "stop" : "status"));
      args.push("--profile " + VB.quote(p.profile)); args.push("--work " + VB.quote(p.work));
      if (mode === "daemon-start" && extra) { var wn = parseInt(extra, 10); if (isFinite(wn) && wn > 0) args.push("--workers " + wn); }
    } else {
      args.push(VB.quote(script)); args.push("--png " + VB.quote(pngPath)); args.push("--out " + VB.quote(p.out));
      args.push("--profile " + VB.quote(p.profile)); args.push("--status " + VB.quote(statusPath));
      args.push("--debug " + VB.quote(p.debug)); args.push("--work " + VB.quote(p.work)); args.push("--timeout 300000");
    }

    var launchKey = (mode === "run" && customStatus) ? VB._statusKey(statusPath) : "run";
    // Every attempt gets its own launcher files. Rewriting the same file while Windows
    // is still opening the previous copy is one of the ways a launch disappears with
    // no trace at all, which is what a batch item stuck at "starting" means.
    VB._launchSeq = (VB._launchSeq || 0) + 1;
    var attempt = String(VB._launchSeq);
    var cmdPath = p.work + "/agent-" + launchKey + "-" + attempt + ".cmd";
    var cmd = new File(cmdPath); cmd.encoding = "ASCII";
    if (!cmd.open("w")) return "error: cannot write " + cmdPath;
    cmd.writeln("@echo off"); cmd.writeln("cd /d " + VB.quote(p.agent));
    cmd.writeln(VB.quote(node) + " " + args.join(" ") + " >> " + VB.quote(p.log) + " 2>&1");
    cmd.close();
    var cmdCheck = new File(cmdPath);
    if (!cmdCheck.exists || cmdCheck.length < 10) return "error: launcher not written: " + cmdPath;
    var started = VB._psLaunch(p, launchKey, VB._startHiddenCmd(cmdPath));
    if (started !== "ok") return started;
    if (mode === "run") { try { $.sleep(300); } catch (eSleep) {} }

    VB.log("agentStart " + mode + (customStatus ? (" job=" + launchKey) : "") + " (node=" + node + ")");
    return "started";
  } catch (e) { VB.log("agentStart error: " + e); return "error: " + e; }
};

VB.agentStatus = function (statusPath) {
  try {
    var p = VB.agentPaths();
    var sp = statusPath;
    if (!sp || !VB._isSafeStatusPath(p, sp)) sp = p.status;
    return VB.readTextFile(sp);
  } catch (e) { return ""; }
};

VB._agentStopPath = function (statusPath) {
  try {
    var p = VB.agentPaths();
    var sp = statusPath;
    if (!sp || !VB._isSafeStatusPath(p, sp)) sp = p.status;
    var text = VB.readTextFile(sp);
    if (!text) return "ok";
    var status = null; try { status = VB.fromJSON(text); } catch (e0) { status = null; }
    if (!status) return "ok";
    var finished = status.state === "done" || status.state === "error" || status.state === "loginClosed" || status.state === "cancelled";
    var age = new Date().getTime() - Number(status.time || 0);
    if (finished || !(age >= 0 && age < 30 * 60 * 1000)) return "ok";

    var pids = []; var agentPid = parseInt(status.pid, 10); var browserPid = parseInt(status.browserPid, 10);
    if (agentPid > 0) pids.push(agentPid);
    if (browserPid > 0 && browserPid !== agentPid) pids.push(browserPid);

    var daemonPid = 0;
    try { var di2 = VB.readTextFile(p.work + "/agent-daemon.json"); if (di2) { var ds2 = VB.fromJSON(di2); daemonPid = ds2 ? parseInt(ds2.pid, 10) : 0; } } catch (eDp) { daemonPid = 0; }
    if (status.daemon === true || status.viaDaemon === true || (pids.length > 0 && daemonPid > 0 && (agentPid === daemonPid || browserPid === daemonPid))) {
      if (daemonPid > 0) {
        var stopStarted = VB.agentStart("daemon-stop", "");
        if (stopStarted !== "started") return stopStarted;
      } else {
        // Legacy cancellation may already have removed the pointer. Retain the known
        // process identities as a profile guard; never taskkill an unverified PID.
        if (agentPid > 0) {
          try {
            var guard = new File(p.work + "/agent-daemon.json"); guard.encoding = "UTF-8";
            if (guard.open("w")) { guard.write(VB.toJSON({ state: "stopping", time: new Date().getTime(), pid: agentPid, browserPid: browserPid > 0 ? browserPid : 0, profile: p.profile })); guard.close(); }
          } catch (eGuard) { }
        }
        return "error: warm Chrome record was missing; wait until its profile is free before retrying.";
      }
      try { var sfD = new File(sp); sfD.encoding = "UTF-8"; if (sfD.open("w")) { sfD.write('{"time":' + (new Date().getTime()) + ',"state":"cancelled","message":"Cancelled (warm daemon stop requested)."}'); sfD.close(); } } catch (eCd) {}
      VB.log("agentStop: cancelled daemon-served run (waiting for verified daemon stop)");
      return "ok";
    }
    var key = VB._statusKey(sp);
    if (pids.length > 0) {
      var killLines = [];
      for (var i = 0; i < pids.length; i++) killLines.push("& taskkill.exe /PID " + pids[i] + " /T /F 2>&1 | Out-Null");
      VB._psLaunch(p, "stop-" + key, killLines.join("\r\n"));
      try { var sf = new File(sp); sf.encoding = "UTF-8"; if (sf.open("w")) { sf.write('{"time":' + (new Date().getTime()) + ',"state":"cancelled"}'); sf.close(); } } catch (eC) {}
      VB.log("agentStop: taskkill /PID " + pids.join(" /PID") + " key=" + key);
      return "ok";
    }
    if (status.state === "starting" || status.state === "launching") {
      var profileNeedle = String(p.profile).replace(/\\/g, "/").toLowerCase();
      var statusNeedle = String(sp).replace(/\\/g, "/").toLowerCase();
      var psBody = "$profileNeedle = '" + profileNeedle.replace(/'/g, "''") + "'\r\n" +
        "$statusNeedle = '" + statusNeedle.replace(/'/g, "''") + "'\r\n" +
        "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $c = [string]$_.CommandLine; $cl = $c.ToLower(); ($cl -like '*agent*run.js*' -or $cl -like '*agent/run.js*') -and ($cl -like ('*' + $profileNeedle + '*') -or $cl -like ('*' + $statusNeedle + '*')) } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }";
      if (VB._psLaunch(p, "stop-" + key, psBody) === "ok") {
        VB.log("agentStop: targeted kill for early starting state key=" + key);
      }
      try { var sf2 = new File(sp); sf2.encoding = "UTF-8"; if (sf2.open("w")) { sf2.write('{"time":' + (new Date().getTime()) + ',"state":"cancelled"}'); sf2.close(); } } catch (eC2) {}
    }
    return "ok";
  } catch (e) { VB.log("agentStop error: " + e); return "error: " + e; }
};

/* Stop a specific run (statusPath) or default run. Also kills daemon-served runs cleanly. */
VB.agentStop = function (statusPath) { return VB._agentStopPath(statusPath); };

/* Stop all active Vectorizer runs for this work dir (bounded parallel batch cancel). */
VB.agentStopAll = function () {
  try {
    var p = VB.agentPaths();
    var f = new Folder(p.work);
    if (f.exists) {
      var files = f.getFiles(function (x) { try { return /agent-status.*\.json$/i.test(x.name); } catch (e) { return false; } });
      for (var i = 0; i < files.length; i++) { try { VB._agentStopPath(files[i].fsName); } catch (e1) {} }
    } else { VB._agentStopPath(p.status); }
    // best-effort: also stop warm daemon only if caller explicitly wants full stop? keep it; daemon-stop is cheap if not running.
    return "ok";
  } catch (e) { VB.log("agentStopAll error: " + e); return VB._agentStopPath(""); }
};

/* --- Safe updater bridge -------------------------------------------------
   Nothing here runs at startup. update.js checks GitHub over HTTPS, verifies
   the release's SHA-256, stages and validates the archive, backs up the
   current install, and swaps files only after the updater process exits. */
VB.updatePaths = function () {
  var p = VB.agentPaths();
  return { script: p.agent + "/update.js", status: p.work + "/agent-update.json", backups: p.work + "/backups" };
};

VB.updateStatus = function () {
  try { return VB.readTextFile(VB.updatePaths().status); } catch (e) { return ""; }
};

VB.updateBackups = function () {
  try {
    var d = new Folder(VB.updatePaths().backups);
    if (!d.exists) return VB.toJSON({ ok: true, backups: [] });
    var entries = d.getFiles(function (f) { try { return f instanceof Folder; } catch (e) { return false; } }) || [];
    var out = [];
    for (var i = 0; i < entries.length; i++) out.push(String(entries[i].name));
    out.sort();
    out.reverse();
    return VB.toJSON({ ok: true, backups: out });
  } catch (e) { return VB.toJSON({ ok: false, backups: [] }); }
};

/* Explicit channel/target selection; never interpolate unchecked launcher arguments. */
VB.startUpdate = function (action, channel, targetId) {
  try {
    var a = String(action || "");
    if (a !== "check" && a !== "apply" && a !== "restore") return "error: unknown action";
    var ch = String(channel || "stable");
    if (ch !== "stable" && ch !== "commits") return "error: unknown channel";
    var target = String(targetId || "");
    if (a === "apply" && !/^(stable:v?[0-9]+\.[0-9]+\.[0-9]+|commit:[0-9a-f]{40})$/.test(target)) return "error: invalid target";
    if (a === "restore" && !/^[A-Za-z0-9_.-]+$/.test(target)) return "error: invalid backup";
    var p = VB.agentPaths();
    var u = VB.updatePaths();
    if (!(new File(u.script)).exists) return "error: update script not found: " + u.script;
    VB.ensureFolder(p.work);
    var node = VB.getNodeExe();
    var cmdPath = p.work + "/agent-update.cmd";
    var updateArgs = [
      VB.quote(u.script),
      "--action " + a,
      "--work " + VB.quote(p.work),
      "--install " + VB.quote(String(VB.extensionPath).replace(/\\/g, "/")),
      "--status " + VB.quote(u.status)
    ].join(" ");
    updateArgs += " --channel " + ch;
    if (a === "apply") updateArgs += " --target " + VB.quote(target);
    if (a === "restore") updateArgs += " --backup " + VB.quote(target);
    var cmd = new File(cmdPath); cmd.encoding = "ASCII";
    if (!cmd.open("w")) return "error: cannot write " + cmdPath;
    cmd.writeln("@echo off");
    cmd.writeln("cd /d " + VB.quote(p.agent));
    cmd.writeln(VB.quote(node) + " " + updateArgs + " >> " + VB.quote(p.log) + " 2>&1");
    cmd.close();
    var cmdCheck = new File(cmdPath);
    if (!cmdCheck.exists || cmdCheck.length < 10) return "error: launcher not written: " + cmdPath;
    var launched = VB._psLaunch(p, "update", VB._startHiddenCmd(cmdPath));
    if (launched !== "ok") return launched;
    VB.log("update " + a + " started");
    return "started";
  } catch (e) { VB.log("startUpdate error: " + e); return "error: " + e; }
};
