// export-comps.jsx - export the layer comps of a PSD as PNG evidence and slices.
//
// Comp names decide what is exported:
//   QA@name    full canvas check image        -> qa/name.png
//   CUT@name   trimmed to non-transparent     -> cut/name.png  (offset in manifest.tsv)
//   FULL@name  full canvas, for shared canvas -> full/name.png
//   other      treated as QA                  -> qa/<comp name>.png
// Output: a new folder with preview.png (default view), the PNGs and manifest.tsv.
// A folder that still holds INCOMPLETE.txt did not finish.
//
// Run by hand:  File > Scripts > Browse, pick this file, then pick an output folder.
// Run from a tool (Windows):
//   powershell -NoProfile -ExecutionPolicy Bypass -File run-jsx.ps1 export-comps.jsx <output folder> [psd file]
//   No dialogs; returns the export folder. Without [psd file] the active document is used.
//
// ASCII only: text shown to the user is written as \uXXXX escapes (see psd-lib.jsx).

(function () {
    function fail(message) { throw new Error(message); }
    function safeName(value) {
        return value.replace(/[<>:"\/\\|?*\x00-\x1f]/g, "_")
                    .replace(/^\s+|[.\s]+$/g, "");
    }
    function writeFile(file, content) {
        file.encoding = "UTF8";
        if (!file.open("w")) fail("\u65E0\u6CD5\u5199\u5165 " + file.fsName);
        try {
            if (!file.write(content)) fail("\u5199\u5165\u5931\u8D25 " + file.fsName);
        } finally { file.close(); }
    }
    function pixels(value) { return Math.round(value.as("px")); }
    function units(value) { return new UnitValue(value, "px"); }

    function exportComps(source, parentFolder) {
        var used = {};
        var entries = [];
        function entry(name, index, mode, label) {
            var clean = safeName(name);
            if (!clean || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(clean)) {
                fail("\u65E0\u6548\u7684\u56FE\u5C42\u590D\u5408\u6587\u4EF6\u540D " + name);
            }
            var folder = index < 0 ? "" : mode.toLowerCase();
            var path = (folder ? folder + "/" : "") + clean + ".png";
            var key = "file_" + path.toLowerCase();
            if (used[key]) fail("\u5BFC\u51FA\u6587\u4EF6\u91CD\u540D " + path);
            used[key] = true;
            entries.push({ index: index, mode: mode, label: label, folder: folder, path: path });
        }
        entry("preview", -1, "QA", "\u9ED8\u8BA4\u89C6\u56FE");
        for (var i = 0; i < source.layerComps.length; i++) {
            var name = source.layerComps[i].name;
            var match = /^(QA|CUT|FULL)@(.+)$/.exec(name);
            entry(match ? match[2] : name, i, match ? match[1] : "QA", name);
        }
        var stem = safeName(source.name.replace(/\.[^.]+$/, "")) + "-export-" + (+new Date());
        var dest = new Folder(parentFolder.fsName + "/" + stem);
        if (dest.exists || !dest.create()) fail("\u65E0\u6CD5\u65B0\u5EFA\u5BFC\u51FA\u76EE\u5F55 " + dest.fsName);
        var flag = new File(dest.fsName + "/INCOMPLETE.txt");
        writeFile(flag, "\u5C1A\u672A\u5B8C\u6210\u672C\u6B21\u5BFC\u51FA\u3002\n");
        var previous = app.activeDocument;
        var dialogs = app.displayDialogs;
        var copy = null;
        var made = {};
        var rows = ["comp\tmode\tfile\tx\ty\twidth\theight\tcanvasWidth\tcanvasHeight\tscale"];
        var width = pixels(source.width), height = pixels(source.height);
        try {
            app.displayDialogs = DialogModes.NO;
            app.activeDocument = source;
            copy = source.duplicate();
            var options = new PNGSaveOptions();
            options.compression = 6;
            for (var n = 0; n < entries.length; n++) {
                var item = entries[n];
                if (item.folder && !made[item.folder]) {
                    var sub = new Folder(dest.fsName + "/" + item.folder);
                    if (!sub.exists && !sub.create()) fail("\u65E0\u6CD5\u65B0\u5EFA\u76EE\u5F55 " + sub.fsName);
                    made[item.folder] = true;
                }
                app.activeDocument = copy;
                if (item.index >= 0) copy.layerComps[item.index].apply();
                var snapshot = null;
                try {
                    snapshot = copy.duplicate("UI export snapshot", true);
                    var x = 0, y = 0, w = width, h = height;
                    if (item.mode == "CUT") {
                        var bounds = snapshot.activeLayer.bounds;
                        x = Math.max(0, Math.floor(bounds[0].as("px")));
                        y = Math.max(0, Math.floor(bounds[1].as("px")));
                        var right = Math.min(width, Math.ceil(bounds[2].as("px")));
                        var bottom = Math.min(height, Math.ceil(bounds[3].as("px")));
                        w = right - x;
                        h = bottom - y;
                        if (w <= 0 || h <= 0) fail("\u5207\u56FE\u590D\u5408\u4E3A\u7A7A " + item.label);
                        snapshot.crop([units(x), units(y), units(right), units(bottom)]);
                    }
                    // PNG cannot hold 32-bit or non-RGB colour: convert the merged copy only.
                    if (snapshot.bitsPerChannel == BitsPerChannelType.THIRTYTWO) {
                        snapshot.bitsPerChannel = BitsPerChannelType.SIXTEEN;
                    }
                    if (snapshot.mode != DocumentMode.RGB && snapshot.mode != DocumentMode.GRAYSCALE) {
                        snapshot.changeMode(ChangeMode.RGB);
                    }
                    var file = new File(dest.fsName + "/" + item.path);
                    snapshot.saveAs(file, options, true, Extension.LOWERCASE);
                    if (!file.exists) fail("\u672A\u751F\u6210 " + file.fsName);
                    rows.push([item.label.replace(/[\r\n\t]/g, " "), item.mode, item.path,
                               x, y, w, h, width, height, 1].join("\t"));
                } finally {
                    if (snapshot) snapshot.close(SaveOptions.DONOTSAVECHANGES);
                }
            }
            writeFile(new File(dest.fsName + "/manifest.tsv"), rows.join("\r\n") + "\r\n");
            if (!flag.remove()) fail("\u65E0\u6CD5\u6E05\u9664\u672A\u5B8C\u6210\u6807\u8BB0 " + flag.fsName);
            return dest.fsName;
        } catch (error) {
            try { writeFile(flag, String(error)); } catch (ignore) {}
            throw error;
        } finally {
            if (copy) copy.close(SaveOptions.DONOTSAVECHANGES);
            try { app.activeDocument = previous; } catch (ignore2) {}
            app.displayDialogs = dialogs;
        }
    }

    var args = (typeof __jsxArgs != "undefined" && __jsxArgs) ? __jsxArgs : null;
    var interactive = !args || !args.length;
    var source;
    if (!interactive && args.length > 1) {
        var psd = new File(args[1]);
        if (!psd.exists) fail("\u627E\u4E0D\u5230 PSD " + psd.fsName);
        source = app.open(psd);
    } else if (!app.documents.length) {
        if (!interactive) fail("\u6CA1\u6709\u6253\u5F00\u7684\u6587\u6863");
        alert("\u8BF7\u5148\u6253\u5F00\u8981\u5BFC\u51FA\u7684 PSD\u3002");
        return "no document";
    } else {
        source = app.activeDocument;
    }
    var folder = interactive ? Folder.selectDialog("\u9009\u62E9\u5BFC\u51FA\u7236\u76EE\u5F55") : new Folder(args[0]);
    if (!folder) return "cancelled";
    if (!folder.exists) fail("\u8F93\u51FA\u76EE\u5F55\u4E0D\u5B58\u5728 " + folder.fsName);
    var dest = exportComps(source, folder);
    if (interactive) {
        alert((source.layerComps.length ? "\u5BFC\u51FA\u5B8C\u6210" : "\u672A\u8BBE\u7F6E\u56FE\u5C42\u590D\u5408\uFF0C\u4EC5\u5BFC\u51FA\u9ED8\u8BA4\u89C6\u56FE") + "\n" + dest);
    }
    return dest;
}());
