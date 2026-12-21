// Executed inside the bridge closure. Only prevalidated parameters reach here.
var c = charIDToTypeID, s = stringIDToTypeID, before = app.documents.length ? app.activeDocument : null;
var done = 0, closed = false;
function fail(code) { throw new Error(code); }
function encode(v) {
    if (v === null || v === undefined) return "null";
    if (typeof v == "string") return '"' + v.replace(/["\\\x00-\x1f\u2028\u2029]/g, function(ch) {
        return "\\u" + ("000" + ch.charCodeAt(0).toString(16)).slice(-4);
    }) + '"';
    if (typeof v != "object") return String(v);
    var out = [], i;
    if (v instanceof Array) {
        for (i=0;i<v.length;i++) out.push(encode(v[i]));
        return "[" + out.join(",") + "]";
    }
    for (i in v) if (v.hasOwnProperty(i)) out.push(encode(i)+":"+encode(v[i]));
    return "{" + out.join(",") + "}";
}
function findDoc(id) {
    for (var i=0;i<app.documents.length;i++) if (app.documents[i].id == id) return app.documents[i];
    fail("DOCUMENT_GONE");
}
function historyId() {
    var r = new ActionReference();
    r.putEnumerated(c("HstS"),c("Ordn"),c("Trgt"));
    var d = executeActionGet(r);
    return d.getInteger(s("ID"));
}
function walk(doc) {
    var rows=[], map={};
    function recurse(container, parent, path) {
        for (var i=0;i<container.layers.length;i++) {
            var l=container.layers[i], info=PSD.info(l), b=l.bounds, r=new ActionReference();
            r.putIdentifier(c("Lyr "),l.id);
            var desc=executeActionGet(r);
            if (desc.hasKey(s("smartObject"))) {
                var so=desc.getObjectValue(s("smartObject"));
                if (so.hasKey(s("linked")) && so.getBoolean(s("linked"))) fail("LINKED_OBJECT");
            }
            info.id=l.id;
            info.parent=parent;
            info.path=path.concat([l.name]);
            info.bounds=[b[0].as("px"),b[1].as("px"),b[2].as("px"),b[3].as("px")];
            info.mask=desc.hasKey(s("hasUserMask")) && desc.getBoolean(s("hasUserMask"));
            info.opacity=l.opacity;
            info.blend=String(l.blendMode);
            info.locked=l.allLocked;
            map[l.id]=l;
            rows.push(info);
            if (info.kind=="group") recurse(l,l.id,info.path);
        }
    }
    recurse(doc,null,[]);
    return {rows:rows,map:map};
}
function inspect(doc) {
    app.activeDocument=doc;
    return {document_id:doc.id,history:historyId(),width:doc.width.as("px"),height:doc.height.as("px"),
        mode:String(doc.mode),depth:String(doc.bitsPerChannel),layers:walk(doc).rows};
}
function save(doc,path,copy) {
    var file=new File(path), opt=new PhotoshopSaveOptions();
    if(file.exists) fail("EXISTS");
    opt.layers=true; opt.embedColorProfile=true; opt.alphaChannels=true; opt.spotColors=true;
    doc.saveAs(file,opt,copy,Extension.LOWERCASE);
    if(!file.exists || file.length<1) fail("SAVE_FAILED");
}
function closeTemp(d) { d.close(SaveOptions.DONOTSAVECHANGES); }
function preview(doc, id, path) {
    var index=-1,i,rows=walk(doc).rows;
    if(id) {
        for(i=0;i<rows.length;i++) if(rows[i].id==id) index=i;
        if(index<0) fail("LAYER_GONE");
    }
    var t=doc.duplicate("ps_design_preview");
    try {
        if(id) {
            var tree=walk(t);
            PSD.solo(t,[tree.map[tree.rows[index].id]]);
        }
        if(t.mode!=DocumentMode.RGB) t.changeMode(ChangeMode.RGB);
        t.bitsPerChannel=BitsPerChannelType.EIGHT;
        PSD.exportPng(t,new File(path));
    } finally { closeTemp(t); app.activeDocument=doc; }
}
function addMask(doc,layer,path) {
    var t=app.open(new File(path)), ch;
    try {
        if(t.mode!=DocumentMode.GRAYSCALE) t.changeMode(ChangeMode.GRAYSCALE);
        ch=t.channels[0].duplicate(doc);
    } finally {closeTemp(t); app.activeDocument=doc;}
    doc.activeLayer=layer;
    doc.selection.load(ch);
    ch.remove();
    var d=new ActionDescriptor(),r=new ActionReference();
    d.putClass(c("Nw  "),c("Chnl"));
    r.putEnumerated(c("Chnl"),c("Chnl"),c("Msk "));
    d.putReference(c("At  "),r);
    d.putEnumerated(c("Usng"),c("UsrM"),c("RvlS"));
    executeAction(c("Mk  "),d,DialogModes.NO);
    doc.selection.deselect();
    doc.activeChannels=doc.componentChannels;
}
function edit(doc,ops) {
    var map=walk(doc).map,i,o,l,g;
    for(i=0;i<ops.length;i++) {
        o=ops[i]; l=map[o.layer_id]; g=map[o.group_id];
        if(o.layer_id && !l) fail("LAYER_GONE");
        if(o.group_id && (!g || g.typename!="LayerSet")) fail("GROUP_GONE");
        if((l && l.allLocked) || (g && g.allLocked)) fail("LOCKED");
        if(o.op=="text") {
            if(l.typename!="ArtLayer" || l.kind!=LayerKind.TEXT) fail("NOT_TEXT");
            if(!PSD.hasFont(l.textItem.font)) fail("MISSING_FONT");
        }
        if(o.op=="replace_smart" && l.kind!=LayerKind.SMARTOBJECT) fail("NOT_SMART_OBJECT");
        if(o.op=="move") for(var a=g;a && a.typename!="Document";a=a.parent)
            if(a.id==l.id) fail("GROUP_CYCLE");
    }
    for(i=0;i<ops.length;i++) {
        o=ops[i]; l=map[o.layer_id]; g=map[o.group_id];
        if(!g && /^(create_layer|create_group|fill)$/.test(o.op)) doc.activeLayer=doc.layers[0];
        switch(o.op) {
            case "create_layer": l=(g||doc).artLayers.add(); break;
            case "create_group": l=(g||doc).layerSets.add(); break;
            case "fill":
                l=PSD.rect(doc,[0,0,doc.width.as("px"),doc.height.as("px")],{fill:o.color,group:g});break;
            case "duplicate": l=l.duplicate(); if(g) l.move(g,ElementPlacement.INSIDE);break;
            case "move": l.move(g,ElementPlacement.INSIDE); break;
            case "translate": l.translate(o.dx,o.dy);break;
            case "text": l.textItem.contents=o.text.replace(/\r?\n/g,"\r");break;
            case "replace_smart":
                doc.activeLayer=l;
                var d=new ActionDescriptor();
                d.putPath(c("null"),new File(o.file));
                executeAction(s("placedLayerReplaceContents"),d,DialogModes.NO); break;
            case "set": break;
            default: fail("BAD_OPERATION");
        }
        if(!g && /^(create_layer|create_group|fill)$/.test(o.op) && l.parent.typename!="Document")
            l.move(doc.layers[0],ElementPlacement.PLACEBEFORE);
        if(o.name!==undefined) l.name=o.name;
        if(o.visible!==undefined) l.visible=o.visible;
        if(o.opacity_pct!==undefined) l.opacity=o.opacity_pct;
        if(o.blend_mode) l.blendMode=BlendMode[o.blend_mode.toUpperCase()];
        done++;
    }
}
function start() {
    var doc, i, list=[], t, state, g, l;
    if(p.action=="documents") {
        for(i=0;i<app.documents.length;i++) {
            doc=app.documents[i];
            if(!p.active_only || doc.id==before.id) list.push({id:doc.id,name:doc.name,active:doc.id==before.id,saved:doc.saved});
        }
        return {documents:list};
    }
    if(p.action=="fixture") {
        doc=PSD.newDocument(1024,1024,"ps_design_fixture");
        try {
            PSD.rect(doc,[0,0,1024,1024],{name:"Background",fill:"#20314B"});
            PSD.rect(doc,[128,192,384,448],{name:"Tile",group:"A",fill:"#4275B1"});
            PSD.rect(doc,[512,192,768,448],{name:"Tile",group:"B",fill:"#587060"});
            doc.activeLayer=doc.artLayers[doc.artLayers.length-1];
            PSD.rect(doc,[120,512,904,516],{name:"Line",fill:"#FAF9EF"});
            PSD.rect(doc,[256,600,768,856],{name:"Icon",fill:"#FFB244"});
            PSD.text(doc,"2026",{name:"Title",x:124,y:132,size:72,color:"#FFFFFF",font:PSD.pickFont(["MicrosoftYaHei","ArialMT"])});
            save(doc,p.path,false);
            return {created:true};
        } finally {closeTemp(doc);}
    }
    if(p.action=="begin") {
        if(p.source_id) {
            var original=findDoc(p.source_id);
            app.activeDocument=original;
            if(original.cloudDocument) fail("CLOUD_DOCUMENT");
            doc=original.duplicate(p.label,false);
        } else {
            doc=app.open(new File(p.source));
        }
        try {
            walk(doc);
            save(doc,p.work,false);
            state=inspect(doc);state.active_id=before ? before.id : doc.id;return state;
        } catch(e) {closeTemp(doc);throw e;}
    }
    if(p.active_id!==undefined && (before ? before.id : 0)!=p.active_id) fail("ACTIVE_CHANGED");
    doc=findDoc(p.document_id);
    if(doc.fullName.fsName.toLowerCase()!=new File(p.work).fsName.toLowerCase()) fail("IDENTITY_CHANGED");
    app.activeDocument=doc;
    if(p.history!==undefined && historyId()!=p.history) fail("HISTORY_CHANGED");
    if(p.action=="layers") {
        state=inspect(doc);state.active_id=before ? before.id : 0;return state;
    }
    if(p.action=="end") {
        closeTemp(doc);closed=true;return {ended:true};
    }
    if(p.action=="preview") {preview(doc,p.layer_id,p.path);return {rendered:true};}
    if(p.action=="edit") edit(doc,p.operations);
    else if(p.action=="import") {
        g=p.group_id ? walk(doc).map[p.group_id] : null;
        if(p.group_id && (!g || g.typename!="LayerSet")) fail("GROUP_GONE");
        if(!g) {g=doc.layerSets.add();g.name=p.group;}
        l=PSD.place(doc,new File(p.file),{name:p.name,group:g,x:p.x,y:p.y,size:p.size});
        if(p.mask) addMask(doc,l,p.mask);
        done++;
    } else if(p.action=="export") {
        for(i=0;i<p.renders.length;i++) preview(doc,p.renders[i].id,p.renders[i].file);
        save(doc,p.path,true);
        t=app.open(new File(p.path));
        try {state=inspect(t);} finally {closeTemp(t);app.activeDocument=doc;}
        return {reopened:state};
    } else fail("UNKNOWN_ACTION");
    save(doc,p.checkpoint,true);
    return inspect(doc);
}
try {
    return PSD.run(function() {return encode(start());});
} catch(e) {
    return encode({error:String(e.message)+" line="+e.line+" completed="+done});
} finally {
    try {if(before && (!closed || before.id!=p.document_id)) app.activeDocument=before;} catch(ignore) {}
}
