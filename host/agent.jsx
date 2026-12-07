/* Vectorizer Bridge - launches the Node agent that drives vectorizer.ai.
   Illustrator's ExtendScript has no `system` object, so work is started from launcher
   files instead of a process API. A Windows GUI-subsystem launcher starts PowerShell
   with no console. It does not need VBScript or CEP Node integration.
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
    signinCheck: ext + "/agent/signin-check.js",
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
    // Agent code changed since it started, or an older daemon with no fingerprint: not
    // reusable. The panel then runs daemon-start, and daemon/ctl.js restarts it when idle.
    if (s.stale || !s.fingerprint) return VB.toJSON({ state: "stale", codeUpdated: true, pid: s.pid || 0 });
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
/* Launcher lines for one command. It logs to its own file next to its .cmd, then copies
   that into agent-log.txt. A shared ">> agent-log.txt" failed the whole launch ("being
   used by another process") while another agent process still had the file open; now a
   busy agent-log.txt only leaves the per-launch .log behind. The command's exit code is
   kept for the hidden launcher's log. */
VB._loggedCommand = function (commandLine, cmdPath, sharedLog) {
  var own = VB.quote(String(cmdPath).replace(/\.cmd$/i, "").replace(/\//g, "\\") + ".log");
  var shared = VB.quote(String(sharedLog).replace(/\//g, "\\"));
  return [
    commandLine + " > " + own + " 2>&1",
    "set VB_EXIT=%ERRORLEVEL%",
    "type " + own + " >> " + shared + " 2>nul && del " + own,
    "exit /b %VB_EXIT%"
  ];
};
VB.NODE_MISSING = "Node.js was not found on this PC, so the vectorizer cannot start. Install Node.js LTS from nodejs.org, then run Install-Mockup-Studio.cmd again.";

VB._startHiddenProcess = function (executable, args) {
  return "$start = New-Object System.Diagnostics.ProcessStartInfo\r\n" +
    "$start.FileName = " + executable + "\r\n" +
    "$start.Arguments = '" + args.replace(/'/g, "''") + "'\r\n" +
    "$start.UseShellExecute = $false\r\n$start.CreateNoWindow = $true\r\n" +
    "$start.RedirectStandardError = $true\r\n" +
    "$child = [Diagnostics.Process]::Start($start)\r\n" +
    "[Console]::Error.Write($child.StandardError.ReadToEnd())\r\n$child.WaitForExit()\r\nexit $child.ExitCode";
};

/* A console-free PowerShell process starts this inner CMD without a window. */
VB._startHiddenCmd = function (cmdPath) {
  return VB._startHiddenProcess("[IO.Path]::Combine([Environment]::SystemDirectory, 'cmd.exe')",
    '/d /s /c ""' + String(cmdPath).replace(/\//g, "\\") + '""');
};

/* The GUI executable and its adjacent .ps1 get a unique shared basename. */
VB._psLaunch = function (p, key, psBody) {
  try {
    if (!p || !p.work) return "error: no work folder for launcher";
    VB._launchSeq = (VB._launchSeq || 0) + 1;
    var stem = p.work + "/agent-" + key + "-" + new Date().getTime() + "-" + VB._launchSeq;
    var psPath = stem + ".ps1";
    var launcher = new File(VB.extensionPath + "/agent/hidden-launcher.exe");
    if (!launcher.exists) return "error: hidden launcher is missing. Repair the Mockup Studio installation.";
    var ps = new File(psPath); ps.encoding = "UTF-8";
    if (!ps.open("w")) return "error: cannot write " + psPath;
    ps.write("\uFEFF$ErrorActionPreference = 'Stop'\r\n" + String(psBody) + "\r\n");
    ps.close();
    var psCheck = new File(psPath);
    if (!psCheck.exists || psCheck.length < 10) return "error: launcher not written: " + psPath;
    var exe = new File(stem + ".exe");
    if (!launcher.copy(exe.fsName)) return "error: cannot prepare hidden launcher: " + exe.fsName;
    if (!exe.execute()) return "error: Windows could not start the hidden launcher: " + exe.fsName;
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

VB._signInPaths = function (p, id) {
  return { status: p.work + "/agent-status-signin-" + id + ".json", cancel: p.work + "/signin-cancel-" + id };
};

VB.signInStatus = function (id) {
  if (!/^[a-z0-9-]{1,60}$/.test(id)) return "";
  return VB.readTextFile(VB._signInPaths(VB.agentPaths(), id).status);
};

VB._signInActive = function (pending, now) {
  if (!pending || now >= pending.deadline) return false;
  if (!pending.launched) return true;
  try {
    var status = VB.fromJSON(VB.signInStatus(pending.id));
    if (status && /^(cancelled|done|error|loginClosed|loginRequired|checked)$/.test(status.state)) return false;
    if (status && status.state === "signInStarting" && now - Number(status.time) >= 60000) return false;
  } catch (e) { }
  return true;
};

VB.signInHandover = function (mode, id, polling) {
  if (!/^[a-z0-9-]{1,60}$/.test(id)) return "error: invalid sign-in request";
  var pending = VB._signInHandover;
  var now = new Date().getTime();
  var p = VB.agentPaths();
  if (mode === "cancel") {
    if (pending && pending.id === id) {
      if (!pending.launched) VB._signInHandover = null;
      else {
        var cancelFile = new File(VB._signInPaths(p, id).cancel);
        if (!cancelFile.open("w")) return "error: cannot request sign-in cancellation";
        cancelFile.close();
        pending.cancelled = true;
      }
    }
    return "cancelled";
  }
  if (mode !== "login" && mode !== "autologin") return "error: invalid sign-in mode";
  if (pending && pending.launched && pending.id === id) return pending.cancelled ? "cancelled" : "started";
  if (pending && !VB._signInActive(pending, now)) {
    VB._signInHandover = null;
    if (pending.id === id) return "error: Warm Chrome did not release its profile in time. See the agent log and retry.";
    pending = null;
  }
  if (pending && (pending.id !== id || pending.mode !== mode)) return "error: another sign-in is waiting for Warm Chrome";
  var marker = new File(p.work + "/agent-daemon.json");
  function launch() {
    var started = VB.agentStart(mode, "", id);
    if (started === "started") VB._signInHandover = { id: id, mode: mode, launched: true, deadline: now + 21 * 60 * 1000 };
    return started;
  }
  if (!pending) {
    if (polling) return "cancelled";
    if (!marker.exists) return launch();
    var started = VB.agentStart("daemon-stop", "", id);
    if (started !== "started") return started;
    VB._signInHandover = { id: id, mode: mode, deadline: now + 31000 };
    return "waiting";
  }
  var resultPath = p.work + "/signin-stop-" + id + ".json";
  var raw = VB.readTextFile(resultPath);
  if (!raw) return "waiting";
  var result;
  try { result = VB.fromJSON(raw); } catch (e) { result = null; }
  VB._signInHandover = null;
  (new File(resultPath)).remove();
  if (!result || result.ok !== true || marker.exists) {
    return "error: Warm Chrome could not release its profile (" + (result && result.state || "unverified") + "). See the agent log and retry.";
  }
  return launch();
};

/* Checks, without a window, whether the vectorizer-profile is signed in. Read the result
   with VB.signInStatus(id): {state:"checked", signIn:"signedIn"|"signedOut"|"unknown"}.
   While it runs it counts as a sign-in, so no run or Warm Chrome start can take the profile. */
VB.signInCheck = function (id) {
  if (!/^[a-z0-9-]{1,60}$/.test(id)) return "error: invalid sign-in request";
  var now = new Date().getTime();
  if (VB._signInActive(VB._signInHandover, now)) return "error: another sign-in is in progress";
  var started = VB.agentStart("signin-check", "", id);
  if (started === "started") VB._signInHandover = { id: id, mode: "check", launched: true, deadline: now + 2 * 60 * 1000 };
  return started;
};

/* mode: "run" | "login" | "signin-check" | "daemon-start" | "daemon-stop" | "daemon-status".
   For "run", extra may be a per-job status JSON path (bounded parallel batch).
   For "daemon-start", extra may be worker count ("1"-"4").
   Returns "started" or "error: ...". */
VB.agentStart = function (mode, pngPath, extra) {
  try {
    var now = new Date().getTime();
    if ((mode === "daemon-start" || mode === "run") && VB._signInActive(VB._signInHandover, now)) {
      return "error: sign-in is using or waiting for the Warm Chrome profile";
    }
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
    else if (mode === "signin-check") script = p.signinCheck;
    var scriptFile = new File(script);
    if (!scriptFile.exists) return "error: agent script not found: " + script;

    var statusPath = p.status;
    var signingIn = mode === "login" || mode === "autologin";
    var checking = mode === "signin-check";
    var signPaths = (signingIn || checking) && extra && /^[a-z0-9-]{1,60}$/.test(extra) ? VB._signInPaths(p, extra) : null;
    if (signPaths) statusPath = signPaths.status;
    if (signingIn || mode === "daemon-start" || mode === "run") {
      var sign = null;
      try { sign = VB.fromJSON(VB.readTextFile(p.status)); } catch (eSign) { }
      if (sign && /^(signInStarting|loginWindow|loginOpen|autoSignIn)$/.test(sign.state)) {
        var maxSignAge = sign.state === "signInStarting" ? 60000 : 20 * 60 * 1000;
        if (now - Number(sign.time) < maxSignAge) return "error: sign-in is already in progress";
      }
    }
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
    } else if (mode !== "login" && mode !== "autologin" && !checking && mode.indexOf("daemon-") !== 0) {
      var statusFile0 = new File(p.status);
      try { if (statusFile0.exists) statusFile0.remove(); } catch (eS0) {}
    }

    if (signingIn) {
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
      args.push(VB.quote(script)); args.push("--profile " + VB.quote(p.profile)); args.push("--status " + VB.quote(statusPath)); args.push("--window app");
    } else if (mode === "autologin") {
      args.push(VB.quote(script)); args.push("--profile " + VB.quote(p.profile)); args.push("--status " + VB.quote(statusPath));
      args.push("--config " + VB.quote(p.adminConfig));
    } else if (checking) {
      if (!signPaths) return "error: invalid sign-in request";
      args.push(VB.quote(script)); args.push("--profile " + VB.quote(p.profile)); args.push("--work " + VB.quote(p.work)); args.push("--status " + VB.quote(statusPath));
    } else if (mode === "daemon-start" || mode === "daemon-stop" || mode === "daemon-status") {
      var ctl = p.agent + "/daemon-ctl.js"; var ctlFile = new File(ctl);
      if (!ctlFile.exists) return "error: daemon-ctl not found: " + ctl;
      args.push(VB.quote(ctl)); args.push(mode === "daemon-start" ? "start" : (mode === "daemon-stop" ? "stop" : "status"));
      args.push("--profile " + VB.quote(p.profile)); args.push("--work " + VB.quote(p.work));
      if (mode === "daemon-start" && extra) { var wn = parseInt(extra, 10); if (isFinite(wn) && wn > 0) args.push("--workers " + wn); }
      if (mode === "daemon-stop" && extra && /^[a-z0-9-]{1,60}$/.test(extra)) args.push("--result " + VB.quote(p.work + "/signin-stop-" + extra + ".json"));
    } else {
      args.push(VB.quote(script)); args.push("--png " + VB.quote(pngPath)); args.push("--out " + VB.quote(p.out));
      args.push("--profile " + VB.quote(p.profile)); args.push("--status " + VB.quote(statusPath));
      args.push("--debug " + VB.quote(p.debug)); args.push("--work " + VB.quote(p.work)); args.push("--timeout 300000");
    }

    if (signPaths && !checking) args.push("--cancel " + VB.quote(signPaths.cancel));
    var launchKey = (mode === "run" && customStatus) ? VB._statusKey(statusPath) : (checking ? "signin-check" : "run");
    // Every attempt gets its own launcher files. Rewriting the same file while Windows
    // is still opening the previous copy is one of the ways a launch disappears with
    // no trace at all, which is what a batch item stuck at "starting" means.
    VB._launchSeq = (VB._launchSeq || 0) + 1;
    var attempt = String(VB._launchSeq);
    var cmdPath = p.work + "/agent-" + launchKey + "-" + attempt + ".cmd";
    var cmd = new File(cmdPath); cmd.encoding = "ASCII";
    if (!cmd.open("w")) return "error: cannot write " + cmdPath;
    cmd.writeln("@echo off"); cmd.writeln("cd /d " + VB.quote(p.agent));
    var runLines = VB._loggedCommand(VB.quote(node) + " " + args.join(" "), cmdPath, p.log);
    for (var rl = 0; rl < runLines.length; rl++) cmd.writeln(runLines[rl]);
    cmd.close();
    var cmdCheck = new File(cmdPath);
    if (!cmdCheck.exists || cmdCheck.length < 10) return "error: launcher not written: " + cmdPath;
    if (signingIn || checking) {
      var signStatus = new File(statusPath);
      signStatus.encoding = "UTF-8";
      if (!signStatus.open("w")) return "error: cannot initialize sign-in status";
      signStatus.write(VB.toJSON({ state: "signInStarting", time: now }));
      signStatus.close();
    }
    var started = VB._psLaunch(p, launchKey, VB._startHiddenCmd(cmdPath));
    if (started !== "ok") {
      if (signingIn || checking) (new File(statusPath)).remove();
      return started;
    }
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

/* Stops one run by its status file. once: optional {daemonStop:false}, shared by agentStopAll so a
   Stop launches daemon-stop once. maxAgeMs: ignore statuses older than this (default 30 min).
   Ownership is positive only: a status marked viaDaemon by the current daemon gets a daemon-stop;
   one marked oneShot gets its run.js process tree ended, found by command line (status path), never
   by a pid read from the file. Anything else (unmarked, or written by an earlier daemon) is a
   leftover: it is marked cancelled and no process is touched. Never taskkill a daemon pid. */
VB._agentStopPath = function (statusPath, once, maxAgeMs) {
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
    var maxAge = maxAgeMs > 0 ? maxAgeMs : 30 * 60 * 1000;
    if (finished || !(age >= 0 && age < maxAge)) return "ok";

    var markCancelled = function (message) {
      try {
        var sf = new File(sp); sf.encoding = "UTF-8";
        if (sf.open("w")) { sf.write('{"time":' + (new Date().getTime()) + ',"state":"cancelled"' + (message ? ',"message":' + VB.toJSON(String(message)) : '') + '}'); sf.close(); }
      } catch (eC) { }
    };
    var key = VB._statusKey(sp);
    var agentPid = parseInt(status.pid, 10); var browserPid = parseInt(status.browserPid, 10);

    var daemonPid = 0;
    try { var di2 = VB.readTextFile(p.work + "/agent-daemon.json"); if (di2) { var ds2 = VB.fromJSON(di2); daemonPid = ds2 ? parseInt(ds2.pid, 10) : 0; } } catch (eDp) { daemonPid = 0; }
    if (status.daemon === true || status.viaDaemon === true || (daemonPid > 0 && (agentPid === daemonPid || browserPid === daemonPid))) {
      if (daemonPid > 0) {
        if (agentPid > 0 && agentPid !== daemonPid) {
          // Served by an earlier Warm Chrome that is gone: a leftover, not this daemon's run.
          markCancelled("Cancelled (left over from an earlier Warm Chrome).");
          VB.log("agentStop: leftover from an earlier Warm Chrome, nothing to stop key=" + key);
          return "ok";
        }
        if (!once || !once.daemonStop) {
          var stopStarted = VB.agentStart("daemon-stop", "");
          if (stopStarted !== "started") return stopStarted;
          if (once) once.daemonStop = true;
        }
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
      markCancelled("Cancelled (warm daemon stop requested).");
      VB.log("agentStop: cancelled daemon-served run (waiting for verified daemon stop)");
      return "ok";
    }
    var statusNeedle = String(sp).replace(/\\/g, "/").toLowerCase();
    if (status.oneShot === true) {
      // The run.js started for this status file, matched by its command line at stop time; /T
      // takes its own Chrome with it (a plain Stop-Process would leave that Chrome on the profile).
      var oneShotBody = "$statusNeedle = '" + statusNeedle.replace(/'/g, "''") + "'\r\n" +
        "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $cl = ([string]$_.CommandLine).Replace('\\','/').ToLower(); ($cl -like '*run.js*') -and ($cl -like ('*' + $statusNeedle + '*')) } | ForEach-Object { & taskkill.exe /PID $_.ProcessId /T /F 2>&1 | Out-Null }";
      VB._psLaunch(p, "stop-" + key, oneShotBody);
      markCancelled("");
      VB.log("agentStop: ended the one-shot run.js for key=" + key + " (matched by command line)");
      return "ok";
    }
    if (status.state === "starting" || status.state === "launching") {
      var profileNeedle = String(p.profile).replace(/\\/g, "/").toLowerCase();
      var psBody = "$profileNeedle = '" + profileNeedle.replace(/'/g, "''") + "'\r\n" +
        "$statusNeedle = '" + statusNeedle.replace(/'/g, "''") + "'\r\n" +
        "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $c = [string]$_.CommandLine; $cl = $c.ToLower(); ($cl -like '*agent*run.js*' -or $cl -like '*agent/run.js*') -and ($cl -like ('*' + $profileNeedle + '*') -or $cl -like ('*' + $statusNeedle + '*')) } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }";
      if (VB._psLaunch(p, "stop-" + key, psBody) === "ok") {
        VB.log("agentStop: targeted kill for early starting state key=" + key);
      }
      markCancelled("");
      return "ok";
    }
    // No ownership marker (an older agent, or a leftover such as a 'result' from a closed page).
    markCancelled("Cancelled (no running owner).");
    VB.log("agentStop: no ownership marker, nothing stopped key=" + key);
    return "ok";
  } catch (e) { VB.log("agentStop error: " + e); return "error: " + e; }
};

/* Stop a specific run (statusPath) or default run. Also kills daemon-served runs cleanly. */
VB.agentStop = function (statusPath) { return VB._agentStopPath(statusPath); };

/* Stop the current batch: pathList is encodeURIComponent(JSON array of its status paths), sent by
   the panel. Without a list (an older panel, a single run) only statuses from the last 10 minutes
   are considered; leftovers from an earlier Warm Chrome are skipped either way (see above). */
VB.agentStopAll = function (pathList) {
  try {
    var p = VB.agentPaths();
    var once = { daemonStop: false };
    if (pathList) {
      var paths = null;
      try { paths = VB.fromJSON(decodeURIComponent(String(pathList))); } catch (eL) { paths = null; }
      if (paths && typeof paths.length === "number") {
        for (var j = 0; j < paths.length; j++) {
          var one = paths[j] ? String(paths[j]) : "";
          if (one && VB._isSafeStatusPath(p, one)) { try { VB._agentStopPath(one, once); } catch (e2) {} }
        }
        return "ok";
      }
    }
    var f = new Folder(p.work);
    if (f.exists) {
      // Sign-in runs have their own cancel (signin-cancel-<id>); Stop never touches them.
      var files = f.getFiles(function (x) { try { return /agent-status.*\.json$/i.test(x.name) && !/^agent-status-signin-/i.test(x.name); } catch (e) { return false; } });
      for (var i = 0; i < files.length; i++) { try { VB._agentStopPath(files[i].fsName, once, 10 * 60 * 1000); } catch (e1) {} }
    } else { VB._agentStopPath(p.status, once, 10 * 60 * 1000); }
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

VB.updateStatus = function (id) {
  try {
    var u = VB.updatePaths();
    if (!id) return VB.readTextFile(VB._updateJob ? VB._updateJob.status : u.status);
    if (!/^[a-z0-9-]{1,60}$/.test(id)) return "";
    return VB.readTextFile(VB.agentPaths().work + "/agent-update-" + id + ".json");
  } catch (e) { return ""; }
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
VB.startUpdate = function (action, channel, targetId, id) {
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
    var now = new Date().getTime();
    if (!id) id = "legacy-" + now;
    if (!/^[a-z0-9-]{1,60}$/.test(id)) return "error: invalid update request";
    if (!(new File(u.script)).exists) return "error: update script not found: " + u.script;
    VB.ensureFolder(p.work);
    var previous = VB._updateJob;
    if (previous && now <= previous.startBefore) {
      var state = null;
      try { state = VB.fromJSON(VB.readTextFile(previous.status)); } catch (eStatus) { }
      if (!state || /^(checking|downloading|installing)$/.test(state.state)) return "error: another update request is still active";
    }
    var status = p.work + "/agent-update-" + id + ".json";
    if ((new File(status)).exists || (previous && previous.id === id)) return "error: update request was already used";
    var startBefore = now + 30000;
    var node = VB.getNodeExe();
    VB._launchSeq = (VB._launchSeq || 0) + 1;
    var cmdPath = p.work + "/agent-update-" + new Date().getTime() + "-" + VB._launchSeq + ".cmd";
    var updateArgs = [
      VB.quote(u.script),
      "--action " + a,
      "--work " + VB.quote(p.work),
      "--install " + VB.quote(String(VB.extensionPath).replace(/\\/g, "/")),
      "--status " + VB.quote(status),
      "--start-before " + startBefore
    ].join(" ");
    updateArgs += " --channel " + ch;
    if (a === "apply") updateArgs += " --target " + VB.quote(target);
    if (a === "restore") updateArgs += " --backup " + VB.quote(target);
    var cmd = new File(cmdPath); cmd.encoding = "ASCII";
    if (!cmd.open("w")) return "error: cannot write " + cmdPath;
    cmd.writeln("@echo off");
    cmd.writeln("cd /d " + VB.quote(p.agent));
    var updateLines = VB._loggedCommand(VB.quote(node) + " " + updateArgs, cmdPath, p.log);
    for (var ul = 0; ul < updateLines.length; ul++) cmd.writeln(updateLines[ul]);
    cmd.close();
    var cmdCheck = new File(cmdPath);
    if (!cmdCheck.exists || cmdCheck.length < 10) return "error: launcher not written: " + cmdPath;
    var launched = VB._psLaunch(p, "update", VB._startHiddenCmd(cmdPath));
    if (launched !== "ok") return launched;
    VB._updateJob = { id: id, status: status, startBefore: startBefore };
    VB.log("update " + a + " started");
    return "started";
  } catch (e) { VB.log("startUpdate error: " + e); return "error: " + e; }
};
