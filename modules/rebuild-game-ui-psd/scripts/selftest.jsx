// selftest.jsx - checks every psd-lib.jsx function on the running Photoshop.
//
// It builds a small PSD, reads real pixels, saves, reopens, and reads everything back.
// Output: a new folder with selftest-report.txt, fonts.txt, selftest.psd and PNGs.
//
// Run by hand:  File > Scripts > Browse, pick this file, then pick an output folder.
// Run from a tool (Windows):
//   powershell -NoProfile -ExecutionPolicy Bypass -File run-jsx.ps1 selftest.jsx <output folder>
// macOS: osascript -l JavaScript run-jsx-mac.js selftest.jsx <output folder>
//
// ASCII only (see psd-lib.jsx).

(function () {
    var here = new File($.fileName).parent;
    $.evalFile(new File(here.fsName + "/psd-lib.jsx"));

    var args = (typeof __jsxArgs != "undefined" && __jsxArgs) ? __jsxArgs : null;
    var interactive = !args || !args.length;
    var parent = interactive ? Folder.selectDialog("Choose a folder for the selftest output") : new Folder(args[0]);
    if (!parent) return "cancelled";
    if (!parent.exists) throw new Error("output folder does not exist: " + parent.fsName);
    var out = new Folder(parent.fsName + "/psd-selftest-" + (+new Date()));
    if (!out.create()) throw new Error("cannot create " + out.fsName);

    var lines = [], passed = 0, failed = 0;
    function log(s) { lines.push(s); }
    function writeText(name, text) {
        var f = new File(out.fsName + "/" + name);
        f.encoding = "UTF8";
        if (!f.open("w")) throw new Error("cannot write " + f.fsName);
        try { f.write(text); } finally { f.close(); }
        return f;
    }
    function flush() { return writeText("selftest-report.txt", lines.join("\r\n") + "\r\n"); }
    function step(name, fn) {
        try {
            var note = fn();
            log("[PASS] " + name + (note ? " : " + note : ""));
            passed++;
            return true;
        } catch (e) {
            log("[FAIL] " + name + " : " + e + (e.line ? " (line " + e.line + ")" : ""));
            failed++;
            return false;
        } finally { flush(); }
    }
    function check(ok, message) { if (!ok) throw new Error(message); }
    function need(value, what) { if (!value) throw new Error("skipped, needs " + what); return value; }
    function has(list, item) {
        for (var i = 0; i < list.length; i++) if (list[i] == item) return true;
        return false;
    }

    var SOLID = { test: function (r) { return r[0] >= 250; }, want: "solid" };
    var EMPTY = { test: function (r) { return r[1] == 0; }, want: "empty" };
    var SOME = { test: function (r) { return r[1] > 0; }, want: "not empty" };
    // layers: solo these first; null reads the document as it is shown.
    // checks: [[label, box, SOLID | EMPTY | SOME]]
    function alphaChecks(doc, layers, checks) {
        var s = layers ? PSD.solo(doc, layers) : null, probe = null, bad = [];
        try {
            probe = PSD.alphaProbe(doc);
            for (var i = 0; i < checks.length; i++) {
                var r = probe.range(checks[i][1]);
                if (!checks[i][2].test(r)) {
                    bad.push(checks[i][0] + " is alpha " + r[0] + ".." + r[1] + ", want " + checks[i][2].want);
                }
            }
        } finally {
            if (probe) probe.close();
            if (s) s.restore();
        }
        if (bad.length) throw new Error(bad.join("; "));
    }

    var RING_LIVE = [["wall", [44, 84, 60, 96], SOLID], ["hole", [80, 80, 100, 100], EMPTY],
                     ["outside", [40, 40, 48, 48], EMPTY]];
    var RING_PATH = [["wall 45deg", [249, 56, 254, 61], SOLID], ["wall left", [174, 86, 190, 94], SOLID],
                     ["hole", [210, 80, 230, 100], EMPTY], ["outside", [170, 40, 176, 46], EMPTY]];
    var BUTTON_BARE = [["face", [60, 190, 220, 230], SOLID], ["round corner", [40, 180, 44, 184], EMPTY],
                       ["below", [100, 241, 180, 245], EMPTY]];
    var SO_PIXELS = [["centre", [330, 60, 390, 100], SOLID], ["edge", [311, 51, 315, 55], SOLID],
                     ["margin corner", [300, 40, 308, 48], EMPTY], ["margin left", [302, 60, 308, 100], EMPTY]];
    var FX = [
        ["dropShadow", { color: "#000000", opacity: 60, angle: 90, distance: 3, size: 3 }],
        ["innerShadow", { color: "#000000", opacity: 60, angle: 90, distance: 2, size: 2 }],
        ["outerGlow", { color: "#FFE066", opacity: 80, size: 4 }],
        ["innerGlow", { color: "#FFFFFF", opacity: 80, size: 4 }],
        ["bevel", { style: "inner", depth: 120, size: 4, angle: 120, altitude: 30 }],
        ["colorOverlay", { color: "#27AE60", opacity: 100 }],
        ["gradient", { angle: 90, stops: [{ at: 0, color: "#1B4F72" }, { at: 100, color: "#85C1E9" }] }],
        ["stroke", { size: 2, color: "#F1C40F", position: "inside" }]
    ];
    var TEXT = "Aa123 \u91D1\u989D";
    var GROUP_ROOT = "Selftest \u6D4B\u8BD5";

    var doc = null, ringLive = null, ringPath = null, button = null, shine = null,
        textLayer = null, so = null, master = null, font = null, swatches = [], psdFile = null;

    log("rebuild-game-ui-psd selftest, psd-lib " + PSD.version);
    log("Photoshop " + app.version + " | " + $.os + " | locale " + app.locale);
    log("Output " + out.fsName);
    log("");

    PSD.run(function () {
        step("fonts.list", function () {
            var list = PSD.fonts(), rows = ["postScriptName\tfamily\tstyle\tname"];
            for (var i = 0; i < list.length; i++) {
                rows.push([list[i].postScriptName, list[i].family, list[i].style, list[i].name].join("\t"));
            }
            writeText("fonts.txt", rows.join("\r\n") + "\r\n");
            font = PSD.pickFont(["MicrosoftYaHei", "MicrosoftYaHeiUI", "PingFangSC-Regular",
                                 "SourceHanSansSC-Regular", "SimHei", "ArialMT"]);
            if (!font && list.length) font = list[0].postScriptName;
            check(font, "no fonts found");
            return list.length + " fonts, using " + font;
        });

        step("document.create", function () {
            doc = PSD.newDocument(480, 360, "psd-selftest");
            check(doc.width.as("px") == 480 && doc.height.as("px") == 360, "wrong canvas size");
        });

        // ---- plain live ellipse, then an ellipse with a hole
        step("shape.ellipse", function () {
            var dot = PSD.ellipse(need(doc, "document"), [148, 150, 160, 162], { name: "dot_live", fill: "#C0392B" });
            check(PSD.info(dot).kind == "shape", "kind is " + PSD.info(dot).kind);
            alphaChecks(doc, [dot], [["centre", [152, 154, 156, 158], SOLID], ["outside", [140, 142, 146, 148], EMPTY]]);
        });
        step("shape.ellipse.hole", function () {
            ringLive = PSD.ellipse(need(doc, "document"), [40, 40, 140, 140],
                                   { name: "ring_live", fill: "#C0392B",
                                     combine: [{ op: "subtract", ellipse: [65, 65, 115, 115] }] });
            check(PSD.info(ringLive).kind == "shape", "kind is " + PSD.info(ringLive).kind);
            return "built as " + PSD.lastRoute + (PSD.lastRoute == "path" ? " (live combine is not available here)" : "");
        });
        step("shape.ring_live.pixels", function () {
            alphaChecks(doc, [need(ringLive, "ring_live")], RING_LIVE);
        });
        step("shape.rect.hole", function () {
            var plate = PSD.rect(need(doc, "document"), [290, 220, 390, 260],
                                 { name: "plate", fill: "#34495E", radius: [12, 12, 0, 12],
                                   stroke: { width: 2, color: "#F1C40F", align: "inside" },
                                   combine: [{ rect: [310, 230, 330, 250] }] });
            var info = PSD.info(plate);
            check(info.kind == "shape", "kind is " + info.kind);
            check(info.stroke && info.stroke.enabled, "stroke lost on a shape with a hole");
            alphaChecks(doc, [plate], [["face", [336, 226, 384, 254], SOLID], ["hole", [314, 234, 326, 246], EMPTY],
                                       ["round corner", [290, 220, 293, 223], EMPTY],
                                       ["square corner", [386, 256, 390, 260], SOLID]]);
            return "built as " + PSD.lastRoute;
        });

        // ---- free-form path with a hole; also finds the handle convention
        step("shape.path", function () {
            need(doc, "document");
            function build() {
                return PSD.shape(doc, [PSD.pathEllipse([170, 40, 270, 140]),
                                       PSD.pathEllipse([195, 65, 245, 115], "subtract")],
                                 { name: "ring_path", fill: "#2980B9" });
            }
            var first = PSD.config.leftIsOut;
            ringPath = build();
            try {
                alphaChecks(doc, [ringPath], RING_PATH);
                return "handles: leftIsOut=" + first;
            } catch (e) {
                ringPath.remove();
                ringPath = null;
                PSD.config.leftIsOut = !first;
                ringPath = build();
                try { alphaChecks(doc, [ringPath], RING_PATH); }
                catch (e2) {
                    PSD.config.leftIsOut = first;
                    throw new Error("neither handle convention draws a circle. leftIsOut=" + first + ": " + e +
                                    " | leftIsOut=" + !first + ": " + e2);
                }
                return "ACTION NEEDED: set config.leftIsOut to " + !first + " in psd-lib.jsx";
            }
        });
        step("shape.path.kind", function () {
            check(PSD.info(need(ringPath, "ring_path")).kind == "shape", "kind is " + PSD.info(ringPath).kind);
        });

        // ---- rounded button: bare shape, then stroke, effects and their switches
        step("shape.rect.rounded", function () {
            button = PSD.rect(need(doc, "document"), [40, 180, 240, 240],
                              { name: "button_face", fill: "#8E44AD", radius: 16 });
            check(PSD.info(button).kind == "shape", "kind is " + PSD.info(button).kind);
        });
        step("shape.rect.pixels", function () {
            alphaChecks(doc, [need(button, "button_face")], BUTTON_BARE);
        });
        step("stroke.set", function () {
            PSD.setStroke(need(button, "button_face"), { width: 4, color: "#F1C40F", align: "inside" });
            var s = PSD.info(button).stroke;
            check(s, "no stroke info on the layer");
            check(s.enabled, "stroke is not enabled");
            check(Math.abs(s.width - 4) < 0.01, "stroke width is " + s.width);
        });
        step("style.set.combined", function () {
            PSD.setStyle(need(button, "button_face"), {
                gradient: { angle: 90, stops: [{ at: 0, color: "#5B2C6F" }, { at: 100, color: "#BB8FCE" }] },
                innerShadow: { color: "#FFFFFF", opacity: 50, angle: 90, distance: 2, size: 2, blend: "screen" },
                dropShadow: { color: "#000000", opacity: 75, angle: 90, distance: 6, size: 4 }
            });
            var fx = PSD.info(button).effects;
            check(has(fx, "gradient") && has(fx, "innerShadow") && has(fx, "dropShadow"),
                  "effects read back as [" + fx.join(", ") + "]");
        });
        step("style.shadow.pixels", function () {
            alphaChecks(doc, [need(button, "button_face")], [["shadow below", [100, 241, 180, 245], SOME]]);
        });
        step("style.hide", function () {
            PSD.setEffectsVisible(need(button, "button_face"), false);
            PSD.setStrokeEnabled(button, false);
            check(!PSD.info(button).stroke.enabled, "stroke still enabled");
            alphaChecks(doc, [button], BUTTON_BARE);
        });
        step("style.show", function () {
            PSD.setEffectsVisible(need(button, "button_face"), true);
            PSD.setStrokeEnabled(button, true);
            check(PSD.info(button).stroke.enabled, "stroke not enabled again");
            alphaChecks(doc, [button], [["shadow below", [100, 241, 180, 245], SOME]]);
        });

        // ---- every effect on its own, so one bad descriptor is easy to find
        for (var i = 0; i < FX.length; i++) {
            (function (index, name, settings) {
                step("style." + name, function () {
                    var x = 290 + index * 22;
                    var layer = PSD.rect(need(doc, "document"), [x, 180, x + 18, 198],
                                         { name: "fx_" + name, fill: "#7F8C8D" });
                    swatches.push(layer);
                    var style = {};
                    style[name] = settings;
                    PSD.setStyle(layer, style);
                    var fx = PSD.info(layer).effects;
                    check(fx.length == 1 && fx[0] == name, "effects read back as [" + fx.join(", ") + "]");
                });
            }(i, FX[i][0], FX[i][1]));
        }

        // ---- text
        step("text.create", function () {
            textLayer = PSD.text(need(doc, "document"), TEXT,
                                 { name: "label", font: need(font, "a font"), size: 24, color: "#2C3E50", x: 40, y: 300 });
            var info = PSD.info(textLayer);
            check(info.kind == "text", "kind is " + info.kind);
            check(info.text.contents == TEXT, "contents read back as " + info.text.contents);
            check(info.text.font == font, "font read back as " + info.text.font);
            var size = textLayer.textItem.size.as("px");
            check(Math.abs(size - 24) < 0.5, "size read back as " + size + " px");
        });
        step("text.missingFont", function () {
            var threw = false;
            try { PSD.text(need(doc, "document"), "x", { font: "NoSuchFont-ForSelftest" }); }
            catch (e) { threw = true; }
            check(threw, "a missing font did not raise an error");
        });

        // ---- embedded smart object at an exact position and 100% scale
        step("smartObject.place", function () {
            need(doc, "document");
            var asset = new File(out.fsName + "/asset_120x80.png");
            var tmp = PSD.newDocument(120, 80, "selftest asset");
            try {
                tmp.selection.select([[10, 10], [110, 10], [110, 70], [10, 70]]);
                var c = new SolidColor();
                c.rgb.red = 22; c.rgb.green = 160; c.rgb.blue = 133;
                tmp.selection.fill(c);
                tmp.selection.deselect();
                PSD.exportPng(tmp, asset);
            } finally { tmp.close(SaveOptions.DONOTSAVECHANGES); }
            app.activeDocument = doc;
            so = PSD.place(doc, asset, { name: "so_asset", x: 300, y: 40 });
            var info = PSD.info(so);
            check(info.kind == "smartObject", "kind is " + info.kind);
            return info.frame ? "frame " + info.frame.join(",") : "frame not readable, used the centred fallback";
        });
        step("smartObject.pixels", function () {
            alphaChecks(doc, [need(so, "so_asset")], SO_PIXELS);
        });

        step("smartObject.scaled", function () {
            var asset = new File(out.fsName + "/asset_120x80.png");
            check(asset.exists, "skipped, needs the asset from smartObject.place");
            var half = PSD.place(need(doc, "document"), asset, { name: "so_scaled", x: 300, y: 130, size: [60, 40] });
            var f = PSD.info(half).frame;
            check(f, "frame not readable, cannot confirm the scale");
            check(Math.abs((f[2] - f[0]) - 60) < 1 && Math.abs((f[3] - f[1]) - 40) < 1, "frame is " + f.join(","));
            alphaChecks(doc, [half], [["centre", [315, 145, 345, 155], SOLID], ["margin", [300, 130, 303, 133], EMPTY],
                                      ["beyond", [362, 172, 370, 180], EMPTY]]);
        });
        step("smartObject.convert", function () {
            var chip = PSD.rect(need(doc, "document"), [300, 275, 340, 295], { name: "chip", fill: "#E67E22", radius: 6 });
            master = PSD.toSmartObject(chip, { name: "chip_master" });
            check(PSD.info(master).kind == "smartObject", "kind is " + PSD.info(master).kind);
            alphaChecks(doc, [master], [["chip", [306, 280, 334, 290], SOLID], ["right of it", [350, 275, 400, 295], EMPTY]]);
        });
        step("smartObject.instance", function () {
            var copy = PSD.instance(need(master, "chip_master"), { name: "chip_copy", dx: 60 });
            check(PSD.info(copy).kind == "smartObject", "kind is " + PSD.info(copy).kind);
            check(copy.name == "chip_copy" && master.name == "chip_master", "names are " + master.name + " / " + copy.name);
            alphaChecks(doc, [copy], [["copy", [366, 280, 394, 290], SOLID], ["original place", [306, 280, 334, 290], EMPTY]]);
            var a = PSD.smartObjectId(master), b = PSD.smartObjectId(copy);
            if (!a || !b) return "contents id not readable: confirm by hand that editing one updates the other";
            check(a == b, "the copy has its own contents (" + a + " / " + b + ")");
            return "shared contents";
        });

        // ---- groups, clipping, layer comps
        step("group.create+move", function () {
            need(doc, "document");
            var shapes = PSD.group(doc, GROUP_ROOT + "/Shapes");
            if (ringLive) ringLive = PSD.moveInto(ringLive, shapes);
            if (ringPath) ringPath = PSD.moveInto(ringPath, shapes);
            var fxGroup = PSD.group(doc, GROUP_ROOT + "\uFF0FFx");   // full-width slash
            for (var k = 0; k < swatches.length; k++) swatches[k] = PSD.moveInto(swatches[k], fxGroup);
            var content = PSD.group(doc, GROUP_ROOT + "/Content");
            if (textLayer) textLayer = PSD.moveInto(textLayer, content);
            if (so) so = PSD.moveInto(so, content);
            button = PSD.moveInto(need(button, "button_face"), PSD.group(doc, GROUP_ROOT + "/Button"));
            check(button.parent.name == "Button", "button parent is " + button.parent.name);
            check(button.parent.parent.name == GROUP_ROOT, "group root is " + button.parent.parent.name);
            check(fxGroup.parent.name == GROUP_ROOT, "full-width slash did not split the path");
            check(doc.layerSets.length == 1, "expected one top-level group, found " + doc.layerSets.length);
        });
        step("clip", function () {
            shine = PSD.rect(need(doc, "document"), [30, 170, 250, 205],
                             { name: "button_shine", fill: "#FFFFFF", opacity: 40,
                               group: GROUP_ROOT + "/Button", clip: true });
            check(PSD.info(shine).clipped, "layer is not clipped");
            check(shine.parent.name == "Button", "shine parent is " + shine.parent.name);
            alphaChecks(doc, [shine, need(button, "button_face")],
                        [["clipped away above the button", [60, 171, 220, 178], EMPTY]]);
        });
        step("comps.create", function () {
            need(doc, "document");
            PSD.comp(doc, "QA@default");
            var s = PSD.solo(doc, [need(ringLive, "ring_live")]);
            try { PSD.comp(doc, "QA@ring_live"); } finally { s.restore(); }
            s = PSD.solo(doc, [need(so, "so_asset")]);
            try { PSD.comp(doc, "CUT@so_asset"); } finally { s.restore(); }
            check(doc.layerComps.length == 3, "comps: " + doc.layerComps.length);
            check(ringLive.visible && button.visible, "solo did not restore visibility");
        });

        // ---- the part that matters: does it survive save, close and reopen
        step("save+reopen", function () {
            need(doc, "document");
            psdFile = new File(out.fsName + "/selftest.psd");
            doc = PSD.saveAndReopen(doc, psdFile);
            check(doc.layerComps.length == 3, "comps after reopen: " + doc.layerComps.length);
        });
        function reopened(name) { return need(PSD.find(need(psdFile && doc, "the reopened PSD"), name), "layer " + name); }
        step("reopen.shapes", function () {
            check(PSD.info(reopened("ring_live")).kind == "shape", "ring_live kind");
            check(PSD.info(reopened("ring_path")).kind == "shape", "ring_path kind");
            var b = PSD.info(reopened("button_face"));
            check(b.kind == "shape", "button kind is " + b.kind);
            check(b.stroke && b.stroke.enabled && Math.abs(b.stroke.width - 4) < 0.01, "button stroke lost");
            check(has(b.effects, "gradient") && has(b.effects, "innerShadow") && has(b.effects, "dropShadow"),
                  "button effects are [" + b.effects.join(", ") + "]");
            check(PSD.info(reopened("button_shine")).clipped, "clip lost");
            check(reopened("button_face").parent.name == "Button", "group lost");
        });
        step("reopen.effects", function () {
            var bad = [];
            for (var k = 0; k < FX.length; k++) {
                var layer = PSD.find(need(psdFile && doc, "the reopened PSD"), "fx_" + FX[k][0]);
                var fx = layer ? PSD.info(layer).effects : [];
                if (fx.length != 1 || fx[0] != FX[k][0]) bad.push(FX[k][0]);
            }
            check(!bad.length, "missing after reopen: " + bad.join(", "));
        });
        step("reopen.text", function () {
            var t = PSD.info(reopened("label"));
            check(t.kind == "text", "kind is " + t.kind);
            check(t.text.contents == TEXT, "contents are " + t.text.contents);
            check(t.text.font == font, "font is " + t.text.font);
        });
        step("reopen.smartObject", function () {
            check(PSD.info(reopened("so_asset")).kind == "smartObject", "kind");
            alphaChecks(doc, [reopened("so_asset")], SO_PIXELS);
        });
        step("reopen.comp.pixels", function () {
            need(psdFile && doc, "the reopened PSD");
            doc.layerComps.getByName("QA@ring_live").apply();
            alphaChecks(doc, null, RING_LIVE.concat([["other layers hidden", [60, 190, 220, 230], EMPTY],
                                                      ["ring_path hidden", [174, 86, 190, 94], EMPTY]]));
        });
        step("export.png", function () {
            need(psdFile && doc, "the reopened PSD");
            var names = [];
            for (var k = 0; k < doc.layerComps.length; k++) {
                var comp = doc.layerComps[k];
                comp.apply();
                var name = comp.name.replace(/[^A-Za-z0-9_\-]/g, "_") + ".png";
                PSD.exportPng(doc, new File(out.fsName + "/" + name));
                names.push(name);
            }
            doc.layerComps.getByName("QA@default").apply();
            return names.join(", ");
        });
    });

    log("");
    log("config.leftIsOut = " + PSD.config.leftIsOut);
    log("SUMMARY pass=" + passed + " fail=" + failed);
    var report = flush();
    if (interactive) {
        alert("Selftest finished: " + passed + " passed, " + failed + " failed.\n" + report.fsName +
              "\nThe test PSD stays open so you can inspect it.");
    } else if (doc) {
        try { doc.close(SaveOptions.DONOTSAVECHANGES); } catch (ignore) {}
    }
    if (!interactive && failed) throw new Error(failed + " failed checks. See " + report.fsName);
    return report.fsName;
}());
