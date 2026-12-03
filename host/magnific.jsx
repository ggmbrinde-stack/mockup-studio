/* Magnific upscale bridge. ES3; never receives or stores the API key. */
var VB = $.global.VB;
VB._magnificJobs = VB._magnificJobs || {};
VB.magnificPaths = function () {
  var root = VB.getBridgeFolderPath() + '/magnific';
  return { root: root, source: root + '/source', results: root + '/results', status: root + '/status' };
};
VB._magnificId = function (id) { return /^[0-9a-f]{24}$/.test(String(id || '')); };
VB._magnificQuote = function (s) { return "'" + String(s).replace(/'/g, "''") + "'"; };
VB.magnificPrepare = function (scale, mode) {
  try {
    if (mode !== 'upscale' && mode !== 'restore') return VB.toJSON({ ok: false, error: 'badMode' });
    if (scale !== '2x' && scale !== '4x') return VB.toJSON({ ok: false, error: 'badScale' });
    var p = VB.magnificPaths();
    VB.ensureBridgeFolder();
    VB.ensureFolder(p.root); VB.ensureFolder(p.source); VB.ensureFolder(p.results); VB.ensureFolder(p.status);
    var id = '';
    for (var i = 0; i < 3; i++) id += ('00000000' + Math.floor(Math.random() * 4294967296).toString(16)).slice(-8);
    var png = p.source + '/' + id + '.png';
    /* Leave the vectorizer's 2 MP default intact. Magnific's output limit is 25.3 MP;
       a 4x upscale uses at most ~1.5 MP input, and a 2x/Precision run at most 6 MP. */
    var limit = mode === 'upscale' && scale === '4x' ? 1500000 : 6000000;
    var exported = VB.fromJSON(VB.exportSelection(mode === 'upscale' && scale === '4x' ? 1200 : 2400, png, limit));
    if (!exported || !exported.ok || !(new File(png)).exists) return VB.toJSON({ ok: false, error: exported && exported.error || 'exportFailed' });
    VB._magnificJobs[id] = { union: exported.union, docRef: app.activeDocument, docFullName: exported.docFullName || '', docName: exported.docName || '' };
    return VB.toJSON({ ok: true, id: id });
  } catch (e) { return VB.toJSON({ ok: false, error: 'exportFailed' }); }
};
VB._magnificLaunch = function (id, mode, scale) {
  try {
    if (!VB._magnificId(id)) return VB.toJSON({ ok: false, error: 'badJob' });
    var p = VB.magnificPaths(), node = VB.getNodeExe();
    var script = String(VB.extensionPath).replace(/\\/g, '/') + '/agent/magnific.js';
    if (!(new File(node)).exists || !(new File(script)).exists) return VB.toJSON({ ok: false, error: 'noAgent' });
    if ((mode === 'upscale' || mode === 'restore') && (!VB._magnificJobs[id] || !(new File(p.source + '/' + id + '.png')).exists)) return VB.toJSON({ ok: false, error: 'badJob' });
    if (mode !== 'self-test' && VB._magnificJobs[id].launched) return VB.toJSON({ ok: false, error: 'alreadyStarted' });
    var args = VB.quote(script) + ' --work ' + VB.quote(VB.getBridgeFolderPath()) +
      ' --job ' + VB.quote(id) + ' --mode ' + VB.quote(mode);
    if (mode === 'upscale' || mode === 'restore') args += ' --scale ' + VB.quote(scale);
    var body = VB._startHiddenProcess(VB._magnificQuote(node), args);
    if (mode !== 'self-test') VB._magnificJobs[id].launched = true;
    var launched = VB._psLaunch(VB.agentPaths(), 'magnific-' + id, body);
    if (launched !== 'ok' && mode !== 'self-test') VB._magnificJobs[id].launched = false;
    return launched === 'ok' ? VB.toJSON({ ok: true, id: id }) : VB.toJSON({ ok: false, error: 'launchFailed' });
  } catch (e) { return VB.toJSON({ ok: false, error: 'launchFailed' }); }
};
VB.magnificStart = function (id, scale, mode) {
  if (scale !== '2x' && scale !== '4x') return VB.toJSON({ ok: false, error: 'badScale' });
  if (mode !== 'upscale' && mode !== 'restore') return VB.toJSON({ ok: false, error: 'badMode' });
  return VB._magnificLaunch(id, mode, scale);
};
VB.magnificSelfTest = function () {
  VB.ensureBridgeFolder();
  var p = VB.magnificPaths(); VB.ensureFolder(p.root); VB.ensureFolder(p.status);
  var id = '';
  for (var i = 0; i < 3; i++) id += ('00000000' + Math.floor(Math.random() * 4294967296).toString(16)).slice(-8);
  return VB._magnificLaunch(id, 'self-test', '');
};
VB.magnificStatus = function (id) {
  try {
    if (!VB._magnificId(id)) return VB.toJSON({ state: 'error', code: 'badJob' });
    var file = new File(VB.magnificPaths().status + '/' + id + '.json');
    return file.exists ? VB.readTextFile(file.fsName) : VB.toJSON({ state: 'starting' });
  } catch (e) { return VB.toJSON({ state: 'error', code: 'statusFailed' }); }
};
/* Place only the output of the current source job, in its original document and bounds. */
VB.magnificPlace = function (id) {
  var layer = null, placed = null, created = false;
  try {
    if (!VB._magnificId(id) || !VB._magnificJobs[id]) return VB.toJSON({ ok: false, error: 'badJob' });
    var original = VB._magnificJobs[id], p = VB.magnificPaths();
    var status = VB.fromJSON(VB.magnificStatus(id));
    if (!status || status.state !== 'done' || status.mode === 'self-test') return VB.toJSON({ ok: false, error: 'badResult' });
    var filePath = String(status.file || '').replace(/\\/g, '/');
    if (filePath.indexOf(p.results + '/magnific-') !== 0 || !/^magnific-[0-9a-f]{24}\.(png|jpg|webp)$/.test(filePath.slice(p.results.length + 1))) return VB.toJSON({ ok: false, error: 'badResult' });
    var file = new File(filePath); if (!file.exists || file.length < 8) return VB.toJSON({ ok: false, error: 'fileNotFound' });
    if (app.documents.length === 0) return VB.toJSON({ ok: false, error: 'noDocument' });
    var doc = app.activeDocument;
    if (!VB.isDocEditable(doc)) return VB.toJSON({ ok: false, error: 'documentLocked' });
    var same = false;
    try { same = original.docFullName ? String(doc.fullName) === original.docFullName : String(doc.name) === original.docName; } catch (e0) { same = false; }
    if (!same || doc !== original.docRef) return VB.toJSON({ ok: false, error: 'docChanged' });
    var b = original.union;
    if (!b || !(b.width > 0) || !(b.height > 0)) return VB.toJSON({ ok: false, error: 'emptyBounds' });
    for (var i = 0; i < doc.layers.length; i++) if (doc.layers[i].name === 'Magnific') { layer = doc.layers[i]; break; }
    if (!layer) { layer = doc.layers.add(); layer.name = 'Magnific'; created = true; }
    if (layer.locked) return VB.toJSON({ ok: false, error: 'layerLocked' });
    if (!layer.visible) layer.visible = true;
    placed = layer.placedItems.add(); placed.file = file;
    var item = placed, embedded = true;
    try { var embeddedItem = placed.embed(); if (embeddedItem && embeddedItem.typename) item = embeddedItem;
      else if (layer.pageItems.length) item = layer.pageItems[layer.pageItems.length - 1]; }
    catch (e1) { embedded = false; item = placed; }
    var ratio = item.width / item.height;
    if (!(ratio > 0)) throw new Error('invalid image dimensions');
    if (ratio > b.width / b.height) { item.width = b.width; item.height = b.width / ratio; }
    else { item.height = b.height; item.width = b.height * ratio; }
    item.left = b.left + (b.width - item.width) / 2;
    item.top = b.top - (b.height - item.height) / 2;
    return VB.toJSON({ ok: true, embedded: embedded });
  } catch (e) {
    try { if (placed) placed.remove(); } catch (ignore) {}
    try { if (created && layer && !layer.pageItems.length) layer.remove(); } catch (ignore2) {}
    return VB.toJSON({ ok: false, error: 'placeFailed' });
  }
};
