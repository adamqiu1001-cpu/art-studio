// psd-lib.jsx - building blocks for assembling editable game-UI PSDs in Photoshop.
//
// Keep this file ASCII only: ExtendScript reads a file without a BOM in the system
// code page, so non-ASCII literals break on some machines. Use \uXXXX escapes.
//
// Load from another script:
//   $.evalFile(new File(new File($.fileName).parent.fsName + "/psd-lib.jsx"));
//   PSD.run(function () { ... });
//
// Conventions
//   - All coordinates are document pixels. Boxes are [left, top, right, bottom).
//   - Colors are "#RRGGBB" or [r, g, b].
//   - Functions that create a layer return it and accept common options:
//       name, group ("Page/Module/Component" or a LayerSet), opacity, fillOpacity,
//       clip (clip to the layer below), style (see setStyle).
//   - Build back to front: a new layer lands on top of its group.

(function () {
    function c2t(s) { return charIDToTypeID(s); }
    function s2t(s) { return stringIDToTypeID(s); }
    var PX = c2t("#Pxl"), PRC = c2t("#Prc"), ANG = c2t("#Ang"), PNT = c2t("#Pnt");
    var KAPPA = 0.5522847498;
    var TMP_PATH = "__psd_lib_tmp_path";

    var api = {
        version: "0.3.0",
        // leftIsOut: whether PathPointInfo.leftDirection is the outgoing handle.
        // selftest.jsx checks this on the running Photoshop and reports the right value.
        // liveCombine: try to cut holes into live shapes; switches itself off on the
        // first refusal, after which shapes with holes are built as regular paths.
        config: { leftIsOut: true, liveCombine: true },
        lastRoute: null
    };

    function fail(message) { throw new Error("PSD: " + message); }

    // ---------------------------------------------------------------- basics

    function rgb(c) {
        if (typeof c == "string") {
            var m = /^#?([0-9a-fA-F]{6})$/.exec(c);
            if (!m) fail("bad color " + c);
            var n = parseInt(m[1], 16);
            return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        }
        if (c instanceof Array && c.length == 3) return c;
        fail("bad color " + c);
    }
    function colorDesc(c) {
        c = rgb(c);
        var d = new ActionDescriptor();
        d.putDouble(c2t("Rd  "), c[0]);
        d.putDouble(c2t("Grn "), c[1]);
        d.putDouble(c2t("Bl  "), c[2]);
        return d;
    }
    function solid(c) {
        c = rgb(c);
        var s = new SolidColor();
        s.rgb.red = c[0]; s.rgb.green = c[1]; s.rgb.blue = c[2];
        return s;
    }
    function toFile(f) { return f instanceof File ? f : new File(f); }
    function docOf(layer) {
        var p = layer.parent;
        while (p && p.typename != "Document") p = p.parent;
        if (!p) fail("layer has no document");
        return p;
    }
    function activate(doc) { if (app.activeDocument != doc) app.activeDocument = doc; }
    function select(layer) {
        var doc = docOf(layer);
        activate(doc);
        doc.activeLayer = layer;
        return doc;
    }
    function layerDesc(layer) {
        activate(docOf(layer));
        var r = new ActionReference();
        r.putIdentifier(c2t("Lyr "), layer.id);
        return executeActionGet(r);
    }
    function checkBox(b) {
        if (!(b instanceof Array) || b.length != 4 || !(b[0] < b[2]) || !(b[1] < b[3])) {
            fail("bad box " + b + ", expected [left, top, right, bottom)");
        }
        return b;
    }

    // Run fn with pixel units and no dialogs, then restore the user's settings.
    api.run = function (fn) {
        var ru = app.preferences.rulerUnits, tu = app.preferences.typeUnits, dd = app.displayDialogs;
        app.preferences.rulerUnits = Units.PIXELS;
        app.preferences.typeUnits = TypeUnits.PIXELS;
        app.displayDialogs = DialogModes.NO;
        try { return fn(); }
        finally {
            app.preferences.rulerUnits = ru;
            app.preferences.typeUnits = tu;
            app.displayDialogs = dd;
        }
    };

    // opts: resolution (default 72), fill ("transparent" default, or "white")
    api.newDocument = function (width, height, name, opts) {
        opts = opts || {};
        return app.documents.add(new UnitValue(width, "px"), new UnitValue(height, "px"),
            opts.resolution || 72, name || "Untitled", NewDocumentMode.RGB,
            opts.fill == "white" ? DocumentFill.WHITE : DocumentFill.TRANSPARENT);
    };

    // ---------------------------------------------------------------- groups

    // Find or create nested groups from "A/B/C" (a full-width slash also splits).
    api.group = function (doc, path) {
        var parts = String(path).replace(/\uFF0F/g, "/").split("/"), cur = doc;
        for (var i = 0; i < parts.length; i++) {
            if (!parts[i]) continue;
            var found = null;
            for (var j = 0; j < cur.layerSets.length; j++) {
                if (cur.layerSets[j].name == parts[i]) { found = cur.layerSets[j]; break; }
            }
            if (!found) { found = cur.layerSets.add(); found.name = parts[i]; }
            cur = found;
        }
        if (cur == doc) fail("empty group path");
        return cur;
    };

    // Move an art layer to the top of a group. Returns the layer.
    api.moveInto = function (layer, group) {
        var doc = select(layer);
        layer.move(group, ElementPlacement.INSIDE);
        return doc.activeLayer;
    };

    api.find = function (container, name) {
        for (var i = 0; i < container.layers.length; i++) {
            var l = container.layers[i];
            if (l.name == name) return l;
            if (l.typename == "LayerSet") {
                var hit = api.find(l, name);
                if (hit) return hit;
            }
        }
        return null;
    };

    function finish(doc, opts) {
        var layer = doc.activeLayer;
        if (opts.name) layer.name = opts.name;
        if (opts.group) {
            layer = api.moveInto(layer, typeof opts.group == "string" ? api.group(doc, opts.group) : opts.group);
        }
        if (opts.opacity != null) layer.opacity = opts.opacity;
        if (opts.fillOpacity != null) layer.fillOpacity = opts.fillOpacity;
        if (opts.clip) layer.grouped = true;
        if (opts.style) api.setStyle(layer, opts.style);
        return layer;
    }

    // ---------------------------------------------------------------- shapes

    function radii(r) {
        if (r == null) return [0, 0, 0, 0];
        if (r instanceof Array) {
            if (r.length != 4) fail("radius array must be [topLeft, topRight, bottomRight, bottomLeft]");
            return r;
        }
        return [r, r, r, r];
    }
    function rectDesc(box, radius) {
        checkBox(box);
        var rr = radii(radius), d = new ActionDescriptor();
        d.putInteger(s2t("unitValueQuadVersion"), 1);
        d.putUnitDouble(c2t("Top "), PX, box[1]);
        d.putUnitDouble(c2t("Left"), PX, box[0]);
        d.putUnitDouble(c2t("Btom"), PX, box[3]);
        d.putUnitDouble(c2t("Rght"), PX, box[2]);
        d.putUnitDouble(s2t("topRight"), PX, rr[1]);
        d.putUnitDouble(s2t("topLeft"), PX, rr[0]);
        d.putUnitDouble(s2t("bottomLeft"), PX, rr[3]);
        d.putUnitDouble(s2t("bottomRight"), PX, rr[2]);
        return d;
    }
    function ellipseDesc(box) {
        checkBox(box);
        var d = new ActionDescriptor();
        d.putInteger(s2t("unitValueQuadVersion"), 1);
        d.putUnitDouble(c2t("Top "), PX, box[1]);
        d.putUnitDouble(c2t("Left"), PX, box[0]);
        d.putUnitDouble(c2t("Btom"), PX, box[3]);
        d.putUnitDouble(c2t("Rght"), PX, box[2]);
        return d;
    }

    var ALIGN = { inside: "strokeStyleAlignInside", center: "strokeStyleAlignCenter", outside: "strokeStyleAlignOutside" };
    var JOIN = { miter: "strokeStyleMiterJoin", round: "strokeStyleRoundJoin", bevel: "strokeStyleBevelJoin" };
    var CAP = { butt: "strokeStyleButtCap", round: "strokeStyleRoundCap", square: "strokeStyleSquareCap" };

    // st: { width, color, align: inside|center|outside, join: miter|round|bevel,
    //       cap: butt|round|square, opacity, enabled }
    function strokeDesc(st, fillEnabled, resolution) {
        st = st || {};
        var on = st.width > 0 && st.enabled !== false;
        var align = ALIGN[st.align || "inside"], join = JOIN[st.join || "miter"], cap = CAP[st.cap || "butt"];
        if (!align) fail("bad stroke align " + st.align);
        if (!join) fail("bad stroke join " + st.join);
        if (!cap) fail("bad stroke cap " + st.cap);
        var d = new ActionDescriptor();
        d.putInteger(s2t("strokeStyleVersion"), 2);
        d.putBoolean(s2t("strokeEnabled"), on);
        d.putBoolean(s2t("fillEnabled"), fillEnabled);
        d.putUnitDouble(s2t("strokeStyleLineWidth"), PX, st.width > 0 ? st.width : 1);
        d.putUnitDouble(s2t("strokeStyleLineDashOffset"), PNT, 0);
        d.putDouble(s2t("strokeStyleMiterLimit"), 100);
        d.putEnumerated(s2t("strokeStyleLineCapType"), s2t("strokeStyleLineCapType"), s2t(cap));
        d.putEnumerated(s2t("strokeStyleLineJoinType"), s2t("strokeStyleLineJoinType"), s2t(join));
        d.putEnumerated(s2t("strokeStyleLineAlignment"), s2t("strokeStyleLineAlignment"), s2t(align));
        d.putBoolean(s2t("strokeStyleScaleLock"), false);
        d.putBoolean(s2t("strokeStyleStrokeAdjust"), false);
        d.putList(s2t("strokeStyleLineDashSet"), new ActionList());
        d.putEnumerated(s2t("strokeStyleBlendMode"), c2t("BlnM"), c2t("Nrml"));
        d.putUnitDouble(s2t("strokeStyleOpacity"), PRC, st.opacity == null ? 100 : st.opacity);
        var content = new ActionDescriptor();
        content.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(st.color || "#000000"));
        d.putObject(s2t("strokeStyleContent"), s2t("solidColorLayer"), content);
        d.putDouble(s2t("strokeStyleResolution"), resolution);
        return d;
    }

    // shapeClass/shapeDesc null: the selected path in the Paths panel becomes the shape.
    function makeContentLayer(doc, shapeClass, shapeDesc, opts) {
        activate(doc);
        var d = new ActionDescriptor(), ref = new ActionReference();
        ref.putClass(s2t("contentLayer"));
        d.putReference(c2t("null"), ref);
        var layer = new ActionDescriptor(), fill = new ActionDescriptor();
        fill.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(opts.fill == null ? "#808080" : opts.fill));
        layer.putObject(c2t("Type"), s2t("solidColorLayer"), fill);
        if (shapeDesc) layer.putObject(c2t("Shp "), shapeClass, shapeDesc);
        layer.putObject(s2t("strokeStyle"), s2t("strokeStyle"),
            strokeDesc(opts.stroke, opts.fill !== null, doc.resolution));
        d.putObject(c2t("Usng"), s2t("contentLayer"), layer);
        executeAction(c2t("Mk  "), d, DialogModes.NO);
    }

    var COMBINE = { add: "addTo", subtract: "subtractFrom", intersect: "intersectWith" };
    function combineArgs(shape) {
        if (shape.ellipse) return { cls: c2t("Elps"), desc: ellipseDesc(shape.ellipse) };
        if (shape.rect) return { cls: c2t("Rctn"), desc: rectDesc(shape.rect, shape.radius) };
        fail("combine needs { ellipse: box } or { rect: box, radius: n }");
    }
    function combineSubpath(shape, op) {
        if (shape.ellipse) return api.pathEllipse(shape.ellipse, op);
        if (shape.rect) return api.pathRect(shape.rect, shape.radius, op);
        fail("combine needs { ellipse: box } or { rect: box, radius: n }");
    }
    // Combine into the path of the active shape layer. Throws when Photoshop refuses.
    function combineActive(op, shape) {
        if (!COMBINE[op]) fail("bad combine op " + op);
        var a = combineArgs(shape);
        function run() {
            var d = new ActionDescriptor(), ref = new ActionReference();
            ref.putEnumerated(c2t("Path"), c2t("Ordn"), c2t("Trgt"));
            d.putReference(c2t("null"), ref);
            d.putObject(c2t("T   "), a.cls, a.desc);
            executeAction(s2t(COMBINE[op]), d, DialogModes.NO);
        }
        try { run(); }
        catch (first) {
            // The command needs the layer's vector mask path to be the target path.
            var d = new ActionDescriptor(), ref = new ActionReference();
            ref.putEnumerated(c2t("Path"), c2t("Path"), s2t("vectorMask"));
            ref.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("Trgt"));
            d.putReference(c2t("null"), ref);
            executeAction(c2t("slct"), d, DialogModes.NO);
            run();
        }
    }

    // A live shape, or a path-based shape when it has holes that the live route cannot cut.
    function basicShape(doc, cls, desc, basePath, opts) {
        var cuts = opts.combine || [], i;
        if (cuts.length && api.config.liveCombine) {
            makeContentLayer(doc, cls, desc, opts);
            try {
                for (i = 0; i < cuts.length; i++) combineActive(cuts[i].op || "subtract", cuts[i]);
                api.lastRoute = "live";
                return finish(doc, opts);
            } catch (e) {
                api.config.liveCombine = false;   // not available here: use paths from now on
                doc.activeLayer.remove();
            }
        }
        if (cuts.length) {
            var subs = [basePath];
            for (i = 0; i < cuts.length; i++) subs.push(combineSubpath(cuts[i], cuts[i].op || "subtract"));
            api.lastRoute = "path";
            return api.shape(doc, subs, opts);
        }
        makeContentLayer(doc, cls, desc, opts);
        api.lastRoute = "live";
        return finish(doc, opts);
    }

    // Rectangle or rounded rectangle.
    // opts: fill ("#RRGGBB"; null = no fill), radius (number or [tl, tr, br, bl]),
    //       stroke (see strokeDesc),
    //       combine: [{ op: subtract (default) | add | intersect, ellipse: box }
    //                 or { op, rect: box, radius }]  - holes, notches, added parts,
    //       plus the common options.
    // Without combine the result is a live shape. With combine it is a live shape where
    // Photoshop allows it, otherwise a regular vector path with the same outline;
    // PSD.lastRoute says which ("live" or "path").
    api.rect = function (doc, box, opts) {
        opts = opts || {};
        return basicShape(doc, c2t("Rctn"), rectDesc(box, opts.radius), api.pathRect(box, opts.radius), opts);
    };

    // Ellipse. Same options as rect, without radius.
    api.ellipse = function (doc, box, opts) {
        opts = opts || {};
        return basicShape(doc, c2t("Elps"), ellipseDesc(box), api.pathEllipse(box), opts);
    };

    // Combine a shape into an existing shape layer.
    // op: "add" | "subtract" | "intersect"; shape: { ellipse: box } or { rect: box, radius: n }
    // Photoshop only allows this in some states ("command not available" otherwise).
    // Prefer the combine option of rect/ellipse, or PSD.shape with several subpaths.
    api.combine = function (layer, op, shape) {
        select(layer);
        combineActive(op, shape);
        return layer;
    };

    // Subpath builders for api.shape. op: "add" (default) | "subtract" | "intersect" | "xor"
    api.pathEllipse = function (box, op) {
        checkBox(box);
        var l = box[0], t = box[1], r = box[2], b = box[3];
        var cx = (l + r) / 2, cy = (t + b) / 2, kx = (r - l) / 2 * KAPPA, ky = (b - t) / 2 * KAPPA;
        return { closed: true, op: op || "add", points: [
            { anchor: [cx, t], inHandle: [cx - kx, t], outHandle: [cx + kx, t], smooth: true },
            { anchor: [r, cy], inHandle: [r, cy - ky], outHandle: [r, cy + ky], smooth: true },
            { anchor: [cx, b], inHandle: [cx + kx, b], outHandle: [cx - kx, b], smooth: true },
            { anchor: [l, cy], inHandle: [l, cy + ky], outHandle: [l, cy - ky], smooth: true }
        ] };
    };
    // radius: number or [topLeft, topRight, bottomRight, bottomLeft]
    api.pathRect = function (box, radius, op) {
        checkBox(box);
        var l = box[0], t = box[1], r = box[2], b = box[3];
        var rr = radii(radius), q = [], k = [], limit = Math.min((r - l) / 2, (b - t) / 2);
        for (var i = 0; i < 4; i++) {
            q[i] = Math.max(0, Math.min(rr[i], limit));
            k[i] = q[i] * KAPPA;
        }
        var pts = [];
        if (q[0] > 0) pts.push({ anchor: [l + q[0], t], inHandle: [l + q[0] - k[0], t] });
        else pts.push([l, t]);
        if (q[1] > 0) {
            pts.push({ anchor: [r - q[1], t], outHandle: [r - q[1] + k[1], t] });
            pts.push({ anchor: [r, t + q[1]], inHandle: [r, t + q[1] - k[1]] });
        } else pts.push([r, t]);
        if (q[2] > 0) {
            pts.push({ anchor: [r, b - q[2]], outHandle: [r, b - q[2] + k[2]] });
            pts.push({ anchor: [r - q[2], b], inHandle: [r - q[2] + k[2], b] });
        } else pts.push([r, b]);
        if (q[3] > 0) {
            pts.push({ anchor: [l + q[3], b], outHandle: [l + q[3] - k[3], b] });
            pts.push({ anchor: [l, b - q[3]], inHandle: [l, b - q[3] + k[3]] });
        } else pts.push([l, b]);
        if (q[0] > 0) pts.push({ anchor: [l, t + q[0]], outHandle: [l, t + q[0] - k[0]] });
        return { closed: true, op: op || "add", points: pts };
    };

    // Shape layer from free-form subpaths (regular vector path, not a live shape).
    // subpaths: [{ points, closed (default true), op }]
    //   point: [x, y] for a corner, or { anchor, inHandle, outHandle, smooth }.
    //   List the points of a closed subpath clockwise.
    // opts: fill, stroke, plus the common options.
    api.shape = function (doc, subpaths, opts) {
        opts = opts || {};
        activate(doc);
        var scale = 72 / doc.resolution;   // pathItems.add takes points, not pixels
        var ops = { add: ShapeOperation.SHAPEADD, subtract: ShapeOperation.SHAPESUBTRACT,
                    intersect: ShapeOperation.SHAPEINTERSECT, xor: ShapeOperation.SHAPEXOR };
        function xy(p) { return [p[0] * scale, p[1] * scale]; }
        var infos = [];
        for (var i = 0; i < subpaths.length; i++) {
            var sp = subpaths[i], pts = [];
            if (!sp.points || sp.points.length < 2) fail("subpath " + i + " needs at least two points");
            for (var j = 0; j < sp.points.length; j++) {
                var p = sp.points[j], info = new PathPointInfo();
                var anchor = p instanceof Array ? p : p.anchor;
                if (!anchor) fail("subpath " + i + " point " + j + " has no anchor");
                var inH = (p instanceof Array ? null : p.inHandle) || anchor;
                var outH = (p instanceof Array ? null : p.outHandle) || anchor;
                info.kind = (!(p instanceof Array) && p.smooth) ? PointKind.SMOOTHPOINT : PointKind.CORNERPOINT;
                info.anchor = xy(anchor);
                info.leftDirection = xy(api.config.leftIsOut ? outH : inH);
                info.rightDirection = xy(api.config.leftIsOut ? inH : outH);
                pts.push(info);
            }
            var spi = new SubPathInfo();
            spi.closed = sp.closed !== false;
            spi.operation = ops[sp.op || "add"];
            if (!spi.operation) fail("bad subpath op " + sp.op);
            spi.entireSubPath = pts;
            infos.push(spi);
        }
        try { doc.pathItems.getByName(TMP_PATH).remove(); } catch (ignore) {}
        var item = doc.pathItems.add(TMP_PATH, infos);
        item.select();
        try { makeContentLayer(doc, null, null, opts); }
        finally { try { doc.pathItems.getByName(TMP_PATH).remove(); } catch (ignore2) {} }
        return finish(doc, opts);
    };

    function setShapeStyle(layer, stroke) {
        select(layer);
        var d = new ActionDescriptor(), ref = new ActionReference();
        ref.putEnumerated(s2t("contentLayer"), c2t("Ordn"), c2t("Trgt"));
        d.putReference(c2t("null"), ref);
        var style = new ActionDescriptor();
        style.putObject(s2t("strokeStyle"), s2t("strokeStyle"), stroke);
        d.putObject(c2t("T   "), s2t("shapeStyle"), style);
        executeAction(c2t("setd"), d, DialogModes.NO);
    }

    // Set the native shape stroke (see strokeDesc for the fields).
    // Pass fillEnabled: false to make the shape outline-only.
    api.setStroke = function (layer, st) {
        st = st || {};
        setShapeStyle(layer, strokeDesc(st, st.fillEnabled !== false, docOf(layer).resolution));
        return layer;
    };

    // Switch the native shape stroke on or off without changing its settings.
    api.setStrokeEnabled = function (layer, on) {
        var d = new ActionDescriptor();
        d.putInteger(s2t("strokeStyleVersion"), 2);
        d.putBoolean(s2t("strokeEnabled"), !!on);
        setShapeStyle(layer, d);
        return layer;
    };

    // ---------------------------------------------------------- layer styles

    var BLEND = { normal: "normal", multiply: "multiply", screen: "screen", overlay: "overlay",
                  softLight: "softLight", hardLight: "hardLight", colorDodge: "colorDodge",
                  linearDodge: "linearDodge", colorBurn: "colorBurn", linearBurn: "linearBurn",
                  darken: "darken", lighten: "lighten", color: "color", luminosity: "luminosity" };
    var FX_KEYS = { dropShadow: "DrSh", innerShadow: "IrSh", outerGlow: "OrGl", innerGlow: "IrGl",
                    bevel: "ebbl", colorOverlay: "SoFi", gradient: "GrFl", stroke: "FrFX" };

    function num(v, fallback) { return v == null ? fallback : v; }
    function putBlend(d, key, name, fallback) {
        var id = BLEND[name || fallback];
        if (!id) fail("bad blend mode " + name);
        d.putEnumerated(c2t(key), c2t("BlnM"), s2t(id));
    }
    function fxBase() {
        var d = new ActionDescriptor();
        d.putBoolean(c2t("enab"), true);
        d.putBoolean(s2t("present"), true);
        d.putBoolean(s2t("showInDialog"), true);
        return d;
    }
    function putAngle(d, o) {
        d.putBoolean(c2t("uglg"), o.angle == null);
        d.putUnitDouble(c2t("lagl"), ANG, num(o.angle, 120));
    }
    function shadowDesc(o, defaultBlend) {
        var d = fxBase();
        putBlend(d, "Md  ", o.blend, defaultBlend);
        d.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(o.color || "#000000"));
        d.putUnitDouble(c2t("Opct"), PRC, num(o.opacity, 75));
        putAngle(d, o);
        d.putUnitDouble(c2t("Dstn"), PX, num(o.distance, 4));
        d.putUnitDouble(c2t("Ckmt"), PX, num(o.spread, 0));
        d.putUnitDouble(c2t("blur"), PX, num(o.size, 4));
        d.putUnitDouble(c2t("Nose"), PRC, 0);
        d.putBoolean(c2t("AntA"), false);
        return d;
    }
    function glowDesc(o, inner) {
        var d = fxBase();
        putBlend(d, "Md  ", o.blend, "screen");
        d.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(o.color || "#FFFFFF"));
        d.putUnitDouble(c2t("Opct"), PRC, num(o.opacity, 75));
        d.putEnumerated(c2t("GlwT"), c2t("BETE"), c2t("SfBL"));
        d.putUnitDouble(c2t("Ckmt"), PX, num(o.spread, 0));
        d.putUnitDouble(c2t("blur"), PX, num(o.size, 5));
        d.putUnitDouble(c2t("Nose"), PRC, 0);
        d.putUnitDouble(c2t("ShdN"), PRC, 0);
        d.putBoolean(c2t("AntA"), false);
        if (inner) d.putEnumerated(c2t("glwS"), c2t("IGSr"), c2t(o.source == "center" ? "SrcC" : "SrcE"));
        d.putUnitDouble(c2t("Inpr"), PRC, 50);
        return d;
    }
    // stops: [{ at: 0..100, color, opacity (default 100) }]
    function gradientDesc(stops) {
        if (!(stops instanceof Array) || stops.length < 2) fail("gradient needs at least two stops");
        var g = new ActionDescriptor(), colors = new ActionList(), alphas = new ActionList();
        g.putString(c2t("Nm  "), "Custom");
        g.putEnumerated(c2t("GrdF"), c2t("GrdF"), c2t("CstS"));
        g.putDouble(c2t("Intr"), 4096);
        for (var i = 0; i < stops.length; i++) {
            var at = Math.round(stops[i].at * 40.96);
            var c = new ActionDescriptor();
            c.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(stops[i].color));
            c.putEnumerated(c2t("Type"), c2t("Clry"), c2t("UsrS"));
            c.putInteger(c2t("Lctn"), at);
            c.putInteger(c2t("Mdpn"), 50);
            colors.putObject(c2t("Clrt"), c);
            var a = new ActionDescriptor();
            a.putUnitDouble(c2t("Opct"), PRC, num(stops[i].opacity, 100));
            a.putInteger(c2t("Lctn"), at);
            a.putInteger(c2t("Mdpn"), 50);
            alphas.putObject(c2t("TrnS"), a);
        }
        g.putList(c2t("Clrs"), colors);
        g.putList(c2t("Trns"), alphas);
        return g;
    }

    function effectsDesc(fx) {
        var e = new ActionDescriptor(), o, d;
        e.putUnitDouble(c2t("Scl "), PRC, 100);
        for (var name in fx) {
            if (fx.hasOwnProperty(name) && !FX_KEYS[name]) fail("unknown effect " + name);
        }
        if (fx.dropShadow) {
            d = shadowDesc(fx.dropShadow, "multiply");
            d.putBoolean(s2t("layerConceals"), true);
            e.putObject(c2t("DrSh"), c2t("DrSh"), d);
        }
        if (fx.innerShadow) e.putObject(c2t("IrSh"), c2t("IrSh"), shadowDesc(fx.innerShadow, "multiply"));
        if (fx.outerGlow) e.putObject(c2t("OrGl"), c2t("OrGl"), glowDesc(fx.outerGlow, false));
        if (fx.innerGlow) e.putObject(c2t("IrGl"), c2t("IrGl"), glowDesc(fx.innerGlow, true));
        if (fx.bevel) {
            o = fx.bevel; d = fxBase();
            var styles = { inner: "InrB", outer: "OtrB", emboss: "Embs", pillow: "PlEb" };
            var techniques = { smooth: "SfBL", chiselHard: "PrBL", chiselSoft: "Slmt" };
            if (!styles[o.style || "inner"]) fail("bad bevel style " + o.style);
            if (!techniques[o.technique || "smooth"]) fail("bad bevel technique " + o.technique);
            putBlend(d, "hglM", o.highlightBlend, "screen");
            d.putObject(c2t("hglC"), c2t("RGBC"), colorDesc(o.highlight || "#FFFFFF"));
            d.putUnitDouble(c2t("hglO"), PRC, num(o.highlightOpacity, 75));
            putBlend(d, "sdwM", o.shadowBlend, "multiply");
            d.putObject(c2t("sdwC"), c2t("RGBC"), colorDesc(o.shadow || "#000000"));
            d.putUnitDouble(c2t("sdwO"), PRC, num(o.shadowOpacity, 75));
            d.putEnumerated(c2t("bvlT"), c2t("bvlT"), c2t(techniques[o.technique || "smooth"]));
            d.putEnumerated(c2t("bvlS"), c2t("BESl"), c2t(styles[o.style || "inner"]));
            putAngle(d, o);
            d.putUnitDouble(c2t("Lald"), ANG, num(o.altitude, 30));
            d.putUnitDouble(c2t("srgR"), PRC, num(o.depth, 100));
            d.putUnitDouble(c2t("blur"), PX, num(o.size, 5));
            d.putEnumerated(c2t("bvlD"), c2t("BESs"), c2t(o.direction == "down" ? "Out " : "In  "));
            d.putUnitDouble(c2t("Sftn"), PX, num(o.soften, 0));
            d.putBoolean(s2t("useShape"), false);
            d.putBoolean(s2t("useTexture"), false);
            e.putObject(c2t("ebbl"), c2t("ebbl"), d);
        }
        if (fx.colorOverlay) {
            o = fx.colorOverlay; d = fxBase();
            putBlend(d, "Md  ", o.blend, "normal");
            d.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(o.color || "#FFFFFF"));
            d.putUnitDouble(c2t("Opct"), PRC, num(o.opacity, 100));
            e.putObject(c2t("SoFi"), c2t("SoFi"), d);
        }
        if (fx.gradient) {
            o = fx.gradient; d = fxBase();
            var types = { linear: "Lnr ", radial: "Rdl ", angle: "Angl", reflected: "Rflc", diamond: "Dmnd" };
            if (!types[o.type || "linear"]) fail("bad gradient type " + o.type);
            putBlend(d, "Md  ", o.blend, "normal");
            d.putUnitDouble(c2t("Opct"), PRC, num(o.opacity, 100));
            d.putObject(c2t("Grad"), c2t("Grdn"), gradientDesc(o.stops));
            d.putUnitDouble(c2t("Angl"), ANG, num(o.angle, 90));
            d.putEnumerated(c2t("Type"), c2t("GrdT"), c2t(types[o.type || "linear"]));
            d.putBoolean(c2t("Rvrs"), !!o.reverse);
            d.putBoolean(c2t("Dthr"), false);
            d.putBoolean(c2t("Algn"), true);
            d.putUnitDouble(c2t("Scl "), PRC, num(o.scale, 100));
            e.putObject(c2t("GrFl"), c2t("GrFl"), d);
        }
        if (fx.stroke) {
            o = fx.stroke; d = fxBase();
            var positions = { outside: "OutF", inside: "InsF", center: "CtrF" };
            if (!positions[o.position || "outside"]) fail("bad stroke position " + o.position);
            d.putEnumerated(c2t("Styl"), c2t("FStl"), c2t(positions[o.position || "outside"]));
            d.putEnumerated(c2t("PntT"), c2t("FrFl"), c2t("SClr"));
            putBlend(d, "Md  ", o.blend, "normal");
            d.putUnitDouble(c2t("Opct"), PRC, num(o.opacity, 100));
            d.putUnitDouble(c2t("Sz  "), PX, num(o.size, 1));
            d.putObject(c2t("Clr "), c2t("RGBC"), colorDesc(o.color || "#000000"));
            e.putObject(c2t("FrFX"), c2t("FrFX"), d);
        }
        return e;
    }

    // Replace the layer's effects. Give every effect the layer should have in one call.
    //   dropShadow / innerShadow: { color, opacity, angle, distance, spread, size, blend }
    //   outerGlow / innerGlow:    { color, opacity, size, spread, blend, source: edge|center }
    //   bevel:        { style: inner|outer|emboss|pillow, technique: smooth|chiselHard|chiselSoft,
    //                   depth, size, soften, angle, altitude, direction: up|down,
    //                   highlight, highlightOpacity, shadow, shadowOpacity }
    //   colorOverlay: { color, opacity, blend }
    //   gradient:     { stops: [{ at: 0..100, color, opacity }], angle, type, scale, reverse, opacity, blend }
    //   stroke:       { size, color, position: outside|inside|center, opacity, blend }
    // Leave angle out to follow the document's global light.
    api.setStyle = function (layer, fx) {
        select(layer);
        var d = new ActionDescriptor(), ref = new ActionReference();
        ref.putProperty(c2t("Prpr"), c2t("Lefx"));
        ref.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("Trgt"));
        d.putReference(c2t("null"), ref);
        d.putObject(c2t("T   "), c2t("Lefx"), effectsDesc(fx));
        executeAction(c2t("setd"), d, DialogModes.NO);
        return layer;
    };

    // Show or hide all effects of a layer (the eye next to "Effects").
    api.setEffectsVisible = function (layer, visible) {
        select(layer);
        var d = new ActionDescriptor(), list = new ActionList(), ref = new ActionReference();
        ref.putClass(c2t("Lefx"));
        ref.putEnumerated(c2t("Lyr "), c2t("Ordn"), c2t("Trgt"));
        list.putReference(ref);
        d.putList(c2t("null"), list);
        executeAction(c2t(visible ? "Shw " : "Hd  "), d, DialogModes.NO);
        return layer;
    };

    // ------------------------------------------------------------------ text

    var fontCache = null;
    // [{ postScriptName, family, style, name }] for every installed font.
    api.fonts = function () {
        if (!fontCache) {
            fontCache = [];
            for (var i = 0; i < app.fonts.length; i++) {
                var f = app.fonts[i];
                fontCache.push({ postScriptName: f.postScriptName, family: f.family, style: f.style, name: f.name });
            }
        }
        return fontCache;
    };
    api.hasFont = function (postScriptName) {
        var list = api.fonts();
        for (var i = 0; i < list.length; i++) if (list[i].postScriptName == postScriptName) return true;
        return false;
    };
    // First installed font from a list of PostScript names, or null.
    api.pickFont = function (candidates) {
        for (var i = 0; i < candidates.length; i++) if (api.hasFont(candidates[i])) return candidates[i];
        return null;
    };

    // Point text. x, y is the baseline origin (the centre of the line for align "center").
    // opts: font (PostScript name, required), size (px), color, align: left|center|right,
    //       tracking, bold/italic via the font name, plus the common options.
    // Throws when the font is not installed, so a substitute is never silent.
    api.text = function (doc, contents, opts) {
        opts = opts || {};
        if (!opts.font) fail("text needs opts.font (PostScript name, see PSD.fonts())");
        if (!api.hasFont(opts.font)) fail("font not installed: " + opts.font);
        activate(doc);
        var layer = doc.artLayers.add();
        layer.kind = LayerKind.TEXT;
        var t = layer.textItem;
        t.contents = contents;
        t.font = opts.font;
        t.size = new UnitValue(num(opts.size, 24) * 72 / doc.resolution, "pt");
        t.color = solid(opts.color || "#000000");
        var just = { left: Justification.LEFT, center: Justification.CENTER, right: Justification.RIGHT };
        if (!just[opts.align || "left"]) fail("bad text align " + opts.align);
        t.justification = just[opts.align || "left"];
        if (opts.tracking != null) t.tracking = opts.tracking;
        t.position = [new UnitValue(num(opts.x, 0), "px"), new UnitValue(num(opts.y, 0), "px")];
        doc.activeLayer = layer;
        return finish(doc, opts);
    };

    // -------------------------------------------------------- smart objects

    // Frame of a smart object as [left, top, right, bottom], or null if unavailable.
    // Unlike layer.bounds this includes transparent margins of the placed file.
    api.frame = function (layer) {
        try {
            var d = layerDesc(layer);
            if (!d.hasKey(s2t("smartObjectMore"))) return null;
            var more = d.getObjectValue(s2t("smartObjectMore"));
            if (!more.hasKey(s2t("transform"))) return null;
            var t = more.getList(s2t("transform"));
            var xs = [], ys = [];
            for (var i = 0; i + 1 < t.count; i += 2) { xs.push(t.getDouble(i)); ys.push(t.getDouble(i + 1)); }
            return [Math.min.apply(null, xs), Math.min.apply(null, ys),
                    Math.max.apply(null, xs), Math.max.apply(null, ys)];
        } catch (e) { return null; }
    };

    function pixelSize(file, doc) {
        var t = app.open(file);
        try { return [t.width.as("px"), t.height.as("px")]; }
        finally { t.close(SaveOptions.DONOTSAVECHANGES); activate(doc); }
    }

    // Place a file as an embedded smart object.
    // opts: x, y (top-left of the file's frame, default 0, 0),
    //       size ([w, h] in pixels: the size the object should have in the document;
    //       omit it to keep the file at 100% of its own pixel size),
    //       plus the common options.
    // To use the same image in several places, place it once and call PSD.instance.
    api.place = function (doc, file, opts) {
        opts = opts || {};
        file = toFile(file);
        if (!file.exists) fail("missing file " + file.fsName);
        var size = opts.size || pixelSize(file, doc);
        activate(doc);
        var d = new ActionDescriptor();
        d.putPath(c2t("null"), file);
        d.putEnumerated(c2t("FTcs"), c2t("QCSt"), c2t("Qcsa"));
        var off = new ActionDescriptor();
        off.putUnitDouble(c2t("Hrzn"), PX, 0);
        off.putUnitDouble(c2t("Vrtc"), PX, 0);
        d.putObject(c2t("Ofst"), c2t("Ofst"), off);
        executeAction(c2t("Plc "), d, DialogModes.NO);
        var layer = doc.activeLayer;
        var f = api.frame(layer);
        if (f) {
            // Photoshop may scale on place (fit to canvas, or a file with another ppi).
            var sx = size[0] / (f[2] - f[0]) * 100, sy = size[1] / (f[3] - f[1]) * 100;
            if (Math.abs(sx - 100) > 0.01 || Math.abs(sy - 100) > 0.01) {
                layer.resize(sx, sy, AnchorPosition.MIDDLECENTER);
                f = api.frame(layer) || f;
            }
        } else {
            var w = doc.width.as("px"), h = doc.height.as("px");
            f = [(w - size[0]) / 2, (h - size[1]) / 2, (w + size[0]) / 2, (h + size[1]) / 2];
        }
        layer.translate(num(opts.x, 0) - f[0], num(opts.y, 0) - f[1]);
        return finish(doc, opts);
    };

    // Convert a layer or a group into an embedded smart object (a master).
    // opts: the common options (name, group, ...). Returns the new smart object layer.
    api.toSmartObject = function (layer, opts) {
        var doc = select(layer);
        executeAction(s2t("newPlacedLayer"), undefined, DialogModes.NO);
        return finish(doc, opts || {});
    };

    // Duplicate a layer. A duplicated smart object shares its contents with the
    // original: edit one and every instance updates.
    // opts: dx, dy (move the copy by this many pixels), plus the common options.
    api.instance = function (layer, opts) {
        opts = opts || {};
        var doc = select(layer);
        var copy = layer.duplicate();
        doc.activeLayer = copy;
        if (opts.dx || opts.dy) copy.translate(num(opts.dx, 0), num(opts.dy, 0));
        return finish(doc, opts);
    };

    // Identifier of a smart object's contents, or null. Instances that share
    // their contents return the same value.
    api.smartObjectId = function (layer) {
        try {
            var d = layerDesc(layer);
            if (!d.hasKey(s2t("smartObjectMore"))) return null;
            var more = d.getObjectValue(s2t("smartObjectMore"));
            return more.hasKey(s2t("ID")) ? more.getString(s2t("ID")) : null;
        } catch (e) { return null; }
    };

    // ------------------------------------------------- visibility and comps

    // Show only the given layers or groups (their ancestors become visible, everything
    // else is hidden). Returns { restore: function } to put visibility back.
    api.solo = function (doc, targets) {
        var saved = [];
        function isTarget(l) {
            for (var i = 0; i < targets.length; i++) if (targets[i].id == l.id) return true;
            return false;
        }
        function has(container) {
            for (var i = 0; i < container.layers.length; i++) {
                var l = container.layers[i];
                if (isTarget(l) || (l.typename == "LayerSet" && has(l))) return true;
            }
            return false;
        }
        function setVisible(l, v) {
            if (l.visible != v) { saved.push([l, l.visible]); l.visible = v; }
        }
        function walk(container) {
            for (var i = 0; i < container.layers.length; i++) {
                var l = container.layers[i];
                if (isTarget(l)) setVisible(l, true);
                else if (l.typename == "LayerSet" && has(l)) { setVisible(l, true); walk(l); }
                else setVisible(l, false);
            }
        }
        activate(doc);
        walk(doc);
        return { restore: function () {
            activate(doc);
            for (var i = saved.length - 1; i >= 0; i--) saved[i][0].visible = saved[i][1];
        } };
    };

    // Capture the current visibility, position and appearance as a layer comp.
    // Name comps "QA@name", "CUT@name" or "FULL@name" for export-comps.jsx.
    api.comp = function (doc, name) {
        activate(doc);
        return doc.layerComps.add(name, "", true, true, true);
    };

    // ------------------------------------------------------- pixels and files

    // Read real alpha from the current view of an RGB document.
    //   var probe = PSD.alphaProbe(doc);
    //   probe.range([l, t, r, b])  -> [minAlpha, maxAlpha] (0..255)
    //   probe.close();
    // Hide strokes, effects and neighbours first: the probe sees what is visible.
    api.alphaProbe = function (doc) {
        if (doc.mode != DocumentMode.RGB) fail("alphaProbe needs an RGB document");
        activate(doc);
        var dup = doc.duplicate("psd-lib alpha probe", true);
        try {
            var any = true;
            if (dup.activeLayer.isBackgroundLayer) {
                dup.selection.selectAll();
            } else {
                try {
                    var d = new ActionDescriptor(), r1 = new ActionReference(), r2 = new ActionReference();
                    r1.putProperty(c2t("Chnl"), c2t("fsel"));
                    d.putReference(c2t("null"), r1);
                    r2.putEnumerated(c2t("Chnl"), c2t("Chnl"), c2t("Trsp"));
                    d.putReference(c2t("T   "), r2);
                    executeAction(c2t("setd"), d, DialogModes.NO);
                    var check = dup.selection.bounds;   // throws when nothing is selected
                } catch (empty) { any = false; }
            }
            var old = dup.activeLayer;
            var mask = dup.artLayers.add();
            if (any) { dup.selection.fill(solid("#000000")); dup.selection.deselect(); }
            if (old.isBackgroundLayer) old.isBackgroundLayer = false;
            old.remove();
            dup.flatten();   // transparent becomes white, so level = 255 - alpha
        } catch (e) {
            dup.close(SaveOptions.DONOTSAVECHANGES);
            activate(doc);
            throw e;
        }
        return {
            range: function (box) {
                checkBox(box);
                activate(dup);
                dup.selection.select([[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]]);
                var h = dup.histogram, lo = -1, hi = -1;
                for (var i = 0; i < 256; i++) if (h[i] > 0) { if (lo < 0) lo = i; hi = i; }
                dup.selection.deselect();
                if (lo < 0) fail("alphaProbe read no pixels in " + box);
                return [255 - hi, 255 - lo];
            },
            close: function () {
                dup.close(SaveOptions.DONOTSAVECHANGES);
                activate(doc);
            }
        };
    };

    // Save the current view as a PNG (transparency kept when there is no background layer).
    api.exportPng = function (doc, file) {
        file = toFile(file);
        activate(doc);
        var dup = doc.duplicate("psd-lib export", true);
        try {
            var o = new PNGSaveOptions();
            o.compression = 6;
            dup.saveAs(file, o, true, Extension.LOWERCASE);
        } finally {
            dup.close(SaveOptions.DONOTSAVECHANGES);
            activate(doc);
        }
        if (!file.exists) fail("PNG was not written: " + file.fsName);
        return file;
    };

    // Save as PSD, close, and open the saved file again. Returns the reopened document.
    api.saveAndReopen = function (doc, file) {
        file = toFile(file);
        activate(doc);
        var o = new PhotoshopSaveOptions();
        o.layers = true;
        o.embedColorProfile = true;
        o.alphaChannels = true;
        o.spotColors = true;
        doc.saveAs(file, o, false, Extension.LOWERCASE);
        doc.close(SaveOptions.DONOTSAVECHANGES);
        if (!file.exists) fail("PSD was not written: " + file.fsName);
        return app.open(file);
    };

    // ------------------------------------------------------------- read back

    // What a layer really is after it was built or reopened.
    // { name, kind: group|shape|text|smartObject|pixel|other, clipped, visible,
    //   stroke: { enabled, width } | null, effects: [names], effectsVisible,
    //   text: { contents, font } | null, frame }
    api.info = function (layer) {
        var out = { name: layer.name, visible: layer.visible, clipped: false, stroke: null,
                    effects: [], effectsVisible: true, text: null, frame: null };
        if (layer.typename == "LayerSet") { out.kind = "group"; return out; }
        out.clipped = layer.grouped;
        var d = layerDesc(layer);
        var vector = d.hasKey(s2t("hasVectorMask")) && d.getBoolean(s2t("hasVectorMask"));
        if (layer.kind == LayerKind.TEXT) {
            out.kind = "text";
            out.text = { contents: layer.textItem.contents, font: layer.textItem.font };
        } else if (layer.kind == LayerKind.SMARTOBJECT) {
            out.kind = "smartObject";
            out.frame = api.frame(layer);
        } else if (layer.kind == LayerKind.SOLIDFILL && vector) {
            out.kind = "shape";
        } else if (layer.kind == LayerKind.NORMAL) {
            out.kind = "pixel";
        } else {
            out.kind = "other";
        }
        if (d.hasKey(s2t("AGMStrokeStyleInfo"))) {
            var s = d.getObjectValue(s2t("AGMStrokeStyleInfo"));
            out.stroke = {
                enabled: s.hasKey(s2t("strokeEnabled")) && s.getBoolean(s2t("strokeEnabled")),
                width: s.hasKey(s2t("strokeStyleLineWidth")) ? s.getUnitDoubleValue(s2t("strokeStyleLineWidth")) : null
            };
        }
        if (d.hasKey(c2t("Lefx"))) {
            var fx = d.getObjectValue(c2t("Lefx"));
            for (var name in FX_KEYS) {
                if (!FX_KEYS.hasOwnProperty(name)) continue;
                var key = c2t(FX_KEYS[name]);
                if (fx.hasKey(key) && fx.getObjectValue(key).getBoolean(c2t("enab"))) out.effects.push(name);
            }
        }
        if (d.hasKey(s2t("layerFXVisible"))) out.effectsVisible = d.getBoolean(s2t("layerFXVisible"));
        return out;
    };

    $.global.PSD = api;
}());
