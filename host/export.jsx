/* Vectorizer Bridge — export current selection as one PNG (single/legacy path). */
var VB = $.global.VB;

VB.exportSelection = function (pngLongSide, outPath, pixelLimit) {
  var tempDoc = null;
  var doc = null;
  var docFullName = "";
  var docName = "";
  try {
    pngLongSide = parseInt(pngLongSide, 10);
    if (!isFinite(pngLongSide)) pngLongSide = 1700;
    if (pngLongSide !== 0) {
      if (pngLongSide < 100) pngLongSide = 1700;
      if (pngLongSide > 5000) pngLongSide = 5000;
    }

    VB.log("exportSelection start (longSide=" + (pngLongSide === 0 ? "original" : pngLongSide) + ")");

    if (app.documents.length === 0) return VB.toJSON({ ok: false, error: "noDocument" });
    doc = app.activeDocument;
    try { docFullName = String(doc.fullName); } catch (e0) { docFullName = ""; }
    try { docName = String(doc.name); } catch (e1) { docName = ""; }
    if (!VB.isDocEditable(doc)) return VB.toJSON({ ok: false, error: "documentLocked" });
    var sel = doc.selection;
    if (!sel || sel.length === 0) return VB.toJSON({ ok: false, error: "noSelection" });

    VB.ensureBridgeFolder();
    var bf = new Folder(VB.getBridgeFolderPath());
    if (!bf.exists) bf.create();
    // A caller may name the output (the Gemini workflow keeps one file per
    // request); everything else keeps the single default name.
    var pngTarget = (outPath && String(outPath).length) ? String(outPath) : (bf.fsName + "/vectorizer_export.png");
    var pngFile = new File(pngTarget);
    if (pngFile.exists) pngFile.remove();

    var bounds = [];
    for (var i = 0; i < sel.length; i++) {
      try {
        var box = VB.itemBox(sel[i]);
        if (box && box.width > 0.01 && box.height > 0.01) { box.typename = sel[i].typename; bounds.push(box); }
      } catch (e) { VB.log("capture bound error item " + i + ": " + e); }
    }
    if (bounds.length === 0) {
      // Diagnostic
      try {
        var diag = [];
        for (var di = 0; di < sel.length && di < 8; di++) {
          var dit = sel[di]; var info = (dit && dit.typename ? dit.typename : '?');
          try { info += ' w=' + dit.width + ' h=' + dit.height + ' L=' + dit.left + ' T=' + dit.top; } catch (die) {}
          try { if (dit.visibleBounds) info += ' vb=' + dit.visibleBounds.join(','); } catch (dve) {}
          try { if (dit.geometricBounds) info += ' gb=' + dit.geometricBounds.join(','); } catch (dge) {}
          try { info += ' hidden=' + dit.hidden + ' layer=' + (dit.layer ? dit.layer.name : '?'); } catch (dle) {}
          diag.push(info);
        }
        VB.log("exportSelection emptyBounds sel=" + sel.length + ": " + diag.join(' || '));
      } catch (dlog) {}
      return VB.toJSON({ ok: false, error: "emptyBounds" });
    }
    var union = VB.unionBounds(bounds);
    if (!union || union.width <= 0.01 || union.height <= 0.01) return VB.toJSON({ ok: false, error: "emptyBounds" });

    tempDoc = app.documents.add();
    if (!tempDoc) return VB.toJSON({ ok: false, error: "duplicateFailed" });
    var items = sel;
    try { app.activeDocument = doc; if (doc.selection && doc.selection.length > 0) items = doc.selection; } catch (reactivateErr) {}
    for (var j = 0; j < items.length; j++) { try { items[j].duplicate(tempDoc); } catch (dupErr) { VB.log("duplicate error item " + j + ": " + dupErr); } }
    if (tempDoc.pageItems.length === 0) return VB.toJSON({ ok: false, error: "duplicateFailed" });
    try { app.activeDocument = tempDoc; } catch (activateErr) {}

    var tempBounds = [];
    for (var k = 0; k < tempDoc.pageItems.length; k++) { try { tempBounds.push(VB.itemBox(tempDoc.pageItems[k])); } catch (tbe) {} }
    var tempUnion = VB.unionBounds(tempBounds);
    if (!tempUnion || !(tempUnion.width > 0.01) || !(tempUnion.height > 0.01)) tempUnion = union;
    if (!VB.fitArtboard(tempDoc, tempUnion)) return VB.toJSON({ ok: false, error: "artboardFailed" });

    var exportOpts = new ExportOptionsPNG24();
    exportOpts.antiAliasing = true; exportOpts.transparency = true; exportOpts.artBoardClipping = true;
    // Same pixel budget as the batch export: never hand vectorizer.ai more than it accepts.
    var fit = VB.exportResolution(pngLongSide, tempUnion.width, tempUnion.height, pixelLimit);
    exportOpts.resolution = fit.resolution;
    tempDoc.exportFile(pngFile, ExportType.PNG24, exportOpts);
    if (!pngFile.exists || pngFile.length < 10) return VB.toJSON({ ok: false, error: "exportFailed" });
    VB.log("exportSelection resolution=" + fit.resolution + " px=" + fit.pixels + (fit.capped ? " (capped)" : ""));

    VB._originalItems = sel;
    VB._exportDocFullName = docFullName;
    VB._exportDocName = docName;
    VB.log("exportSelection done: " + pngFile.fsName);
    return VB.toJSON({ ok: true, pngPath: pngFile.fsName, bounds: bounds, union: union, docFullName: docFullName, docName: docName, width: union.width, height: union.height, resolution: fit.resolution, megapixels: fit.megapixels || 0, pixelCapped: !!fit.capped });
  } catch (e) {
    VB.log("exportSelection error: " + e);
    return VB.toJSON({ ok: false, error: String(e) });
  } finally {
    if (tempDoc) { try { tempDoc.close(SaveOptions.DONOTSAVECHANGES); } catch (closeErr) {} }
    try { if (doc) app.activeDocument = doc; } catch (activeErr) { }
  }
};
