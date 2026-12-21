"""Project-local job state, file isolation, request replay and pixel checks."""
import hashlib
import json
import msvcrt
import os
import re
import shutil
import stat
import threading
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from PIL import Image, ImageOps

from .bridge import ROOT, call

mutex = threading.Lock()
BLENDS = {"normal", "multiply", "screen", "overlay", "softlight", "darken", "lighten"}
FIELDS = {
    "set": {"layer_id"}, "text": {"layer_id", "text"}, "duplicate": {"layer_id"},
    "create_layer": {"name"}, "create_group": {"name"}, "fill": {"name", "color"},
    "move": {"layer_id", "group_id"}, "translate": {"layer_id", "dx", "dy"},
    "replace_smart": {"layer_id", "asset"},
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def safe(*parts):
    path = ROOT
    for arg in parts:
        for name in arg.replace("\\", "/").split("/"):
            check(name not in ("", ".", "..") and ":" not in name and not os.path.isreserved(name)
                  and not any(ord(x) < 32 for x in name), "BAD_PATH")
            path /= name
            if os.path.lexists(path):
                attr = path.lstat()
                check(not attr.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT, "REPARSE_POINT")
                check(not path.is_file() or attr.st_nlink == 1, "HARD_LINK")
    check(path.resolve().is_relative_to(ROOT), "OUTSIDE_PROJECT")
    return path


def rel(path):
    return path.relative_to(ROOT).as_posix()


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write(path, obj):
    tmp = path.with_name(uuid4().hex + ".tmp")
    with tmp.open("x", encoding="utf8") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False, allow_nan=False)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)


def read(path):
    return json.loads(path.read_text("utf8"))


@contextmanager
def exclusive():
    with mutex, safe("jobs", ".lock").open("a+b") as f:
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            yield
        finally:
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


def positive(value):
    return type(value) is int and value > 0


def validate_ops(operations):
    check(1 <= len(operations) <= 100, "OP_COUNT")
    for op in operations:
        kind = op.get("op")
        check(kind in FIELDS and FIELDS[kind] <= op.keys(), "BAD_OPERATION")
        allowed = FIELDS[kind] | {"op", "name", "visible", "opacity_pct", "blend_mode"}
        if kind in ("create_layer", "create_group", "duplicate", "fill"):
            allowed.add("group_id")
        check(op.keys() <= allowed and (kind != "set" or len(op) > 2), "BAD_FIELD")
        for key in ("layer_id", "group_id"):
            if key in op:
                check(positive(op[key]), "BAD_ID")
        for key, limit in (("text", 16000), ("name", 180), ("asset", 160)):
            if key in op:
                check(isinstance(op[key], str) and 0 < len(op[key]) <= limit and "\0" not in op[key], "BAD_STRING")
        if "opacity_pct" in op:
            v = op["opacity_pct"]
            check(type(v) in (int, float) and 0 <= v <= 100, "BAD_OPACITY")
        if "visible" in op:
            check(type(op["visible"]) is bool, "BAD_VISIBILITY")
        check(op.get("blend_mode", "normal") in BLENDS, "BAD_BLEND")
        if kind == "fill":
            check(re.fullmatch("#[0-9a-fA-F]{6}", op["color"]), "BAD_COLOR")
        if kind == "translate":
            check(all(type(op[k]) is int and abs(op[k]) <= 30000 for k in ("dx", "dy")), "BAD_OFFSET")


def png(path):
    with Image.open(path, formats=["PNG"]) as im:
        check(im.width * im.height <= 64000000 and im.n_frames == 1, "PNG_LIMIT")
        check(im.getexif().get(274, 1) == 1, "ORIENTATION")
        im.load()
        return im.copy()


def asset(job, name):
    check(re.fullmatch(r"[\w.-]{1,150}\.png", name, re.I), "PNG_NAME")
    path = safe("jobs", job, "exchange", name)
    check(path.is_file(), "NO_ASSET")
    return path


def icon(im, size, margin, disabled=False):
    check(16 <= size <= 4096 and 0 <= 2 * margin < size, "BAD_ICON_SIZE")
    rgba = im.convert("RGBA")
    box = rgba.getchannel("A").getbbox()
    check(box, "EMPTY_LAYER")
    fit = ImageOps.contain(rgba.crop(box), (size-2*margin,)*2, Image.Resampling.LANCZOS)
    if disabled:
        fit.putalpha(fit.getchannel("A").point(lambda x: round(x/2)))
    out = Image.new("RGBA", (size, size))
    out.paste(fit, ((size-fit.width)//2, (size-fit.height)//2))
    return out


def state_ref(job):
    check(re.fullmatch("[0-9a-f]{24}", job), "BAD_JOB")
    return safe("jobs", job, "state.json")


def identity(st):
    return dict(document_id=st["document_id"], work=str(safe(st["work"])))


def summary(st):
    return {k: st[k] for k in ("job_id", "document_id", "revision", "width", "height", "mode", "depth", "exchange", "source_sha256")}


def begin(st, path=None, source_id=None):
    check(bool(path) != bool(source_id), "CHOOSE_ONE_SOURCE")
    job = st["job_id"]
    folder = safe("jobs", job)
    exchange = folder / "exchange"
    exchange.mkdir()
    work = folder / ("work-" + job + ".psd")
    args = {}
    if path:
        source = safe("input", path)
        check(source.is_file() and source.suffix.lower() in (".psd", ".png"), "EXPECTED_PSD_OR_PNG")
        disk = folder / ("source" + source.suffix.lower())
        shutil.copyfile(source, disk)
        st["source_sha256"] = sha(disk)
        st["source"] = rel(source)
        args["source"] = str(disk)
    else:
        check(positive(source_id), "BAD_ID")
        st["source_sha256"] = None
        args["source_id"] = source_id
    st.update(work=rel(work), exchange=rel(exchange), revision=0, changes=[])
    info = call("begin", **args, label=work.stem, work=str(work))
    st.update(info)
    return summary(st)


def layers(job, offset, limit, contains):
    with exclusive():
        file = state_ref(job)
        st = read(file)
        check(not st.get("ended"), "ENDED")
        check("document_id" in st, "BEGIN_UNCERTAIN")
        info = call("layers", **identity(st))
        if info["history"] != st["history"] or info["layers"] != st["layers"]:
            st["revision"] += 1
            st["changes"].append({"external_change": st["revision"]})
        st.update(info)
        write(file, st)
        rows = [r for r in st["layers"] if contains.casefold() in r["name"].casefold()]
        return dict(**summary(st), pending=st.get("pending"), total=len(rows), layers=rows[offset:offset+limit])


def rectangle(st, rect):
    x, y, w, h = rect or (0, 0, st["width"], st["height"])
    check(min(x,y) >= 0 and min(w,h) > 0 and x+w <= st["width"] and y+h <= st["height"], "BAD_RECT")
    return x,y,w,h


def prepare_import(st, folder, asset_name, mask_name, rect, name, group, group_id):
    job = st["job_id"]
    im = png(asset(job, asset_name))
    x,y,w,h = rectangle(st, rect or [0,0,*im.size])
    check(im.width*h == im.height*w, "ASPECT_MISMATCH")
    check(0 < len(name) <= 180 and 0 < len(group) <= 180, "BAD_NAME")
    file = folder / "import.png"
    im.convert("RGBA").save(file)
    mask = None
    if mask_name:
        m = png(asset(job, mask_name))
        check(m.mode == "L" and m.size == (w,h) and m.getbbox(), "EXPECTED_NONEMPTY_GRAY_MASK")
        full = Image.new("L", (st["width"], st["height"]))
        full.paste(m, (x,y))
        mask = str(folder / "mask.png")
        full.save(mask)
    return dict(file=str(file), mask=mask, x=x, y=y, size=[w,h], name=name, group=group, group_id=group_id)


def preview(st, args, folder, layer_id, rect):
    x,y,w,h = rectangle(st, rect)
    raw = folder / "preview.png"
    call("preview", **args, layer_id=layer_id, path=str(raw))
    path = safe(st["exchange"], folder.name + ".png")
    with path.open("xb") as f:
        png(raw).crop((x,y,x+w,y+h)).save(f, format="PNG")
    return dict(asset_name=path.name, path=rel(path), rect=[x,y,w,h], sha256=sha(path))


def export(st, args, folder, icon_ids, size, margin, scales, disabled):
    check(0 <= margin*2 < size and 16 <= size <= 4096, "BAD_SIZE")
    check(1 <= len(scales) <= 4 and all(1 <= n <= 4 and n*size <= 4096 for n in scales), "BAD_SCALE")
    check(len(set(icon_ids)) == len(icon_ids) <= 100 and len(set(scales)) == len(scales), "DUPLICATE_OR_LIMIT")
    by_id = {l["id"]: l for l in st["layers"]}
    check(all(i in by_id for i in icon_ids), "LAYER_GONE")
    dest = safe("output", st["job_id"], folder.name)
    dest.mkdir(parents=True)
    psd = dest / "result.psd"
    renders = [dict(id=None, file=str(dest / "preview.png"))]
    for i in icon_ids:
        renders.append(dict(id=i, file=str(folder / f"{i}.png")))
    reopened = call("export", **args, path=str(psd), renders=renders)["reopened"]
    write(dest / "reopened.json", reopened)
    def signature(rows):
        return [(l["path"],l["kind"],l["visible"],l["opacity"],l["blend"],l["text"],l["mask"]) for l in rows]
    check(signature(reopened["layers"]) == signature(st["layers"]), "REOPEN_LAYER_MISMATCH")
    check(all(st[k] == reopened[k] for k in ("width","height","mode","depth")), "REOPEN_CANVAS_MISMATCH")
    warnings = []
    for item in renders[1:]:
        i = item["id"]
        row = by_id[i]
        if row["clipped"] or row["effects"] or row["blend"] != "BlendMode.NORMAL" or row["kind"] == "group":
            warnings.append(f"{i} 可能依赖背景、组或样式，请核对独显效果")
        image = png(Path(item["file"]))
        label = re.sub(r'[^\w-]+', "_", row["name"])[:32]
        for scale in scales:
            for off in ([False, True] if disabled else [False]):
                suffix = "-disabled" if off else ""
                icon(image, size*scale, margin*scale, off).save(dest / f"{i}-{label}{suffix}@{scale}x.png")
    if st["source_sha256"]:
        check(sha(safe(st["source"])) == st["source_sha256"], "SOURCE_CHANGED")
    files = []
    for path in sorted(dest.iterdir()):
        item = {"path":rel(path), "sha256":sha(path)}
        if path.suffix == ".png":
            item["size"] = list(png(path).size)
        files.append(item)
    manifest = dest / "manifest.json"
    write(manifest, dict(**summary(st), files=files, changes=st["changes"], reopened=True, warnings=warnings))
    st.update(export_revision=st["revision"], saved=rel(psd), saved_sha256=sha(psd))
    return dict(manifest=rel(manifest), files=files, warnings=warnings, reopened=True)


def perform(st, action, folder, payload):
    if action == "begin":
        return begin(st, **payload)
    args = dict(**identity(st), active_id=st["active_id"], history=st["history"])
    if action == "end":
        check(st.get("export_revision") == st["revision"] and sha(safe(st["saved"])) == st["saved_sha256"],
              "EXPORT_AND_VERIFY_FIRST")
        st.update(call("end", **args))
        return dict(ended=True)
    if action == "preview":
        return preview(st, args, folder, **payload)
    if action == "export":
        return export(st, args, folder, **payload)
    if action == "edit":
        operations = payload["operations"]
        validate_ops(operations)
        for index, op in enumerate(operations):
            if op["op"] == "replace_smart":
                name = op.pop("asset")
                path = folder / f"replace-{index}.png"
                png(asset(st["job_id"], name)).convert("RGBA").save(path)
                op["file"] = str(path)
        args["operations"] = operations
    elif action == "import":
        args.update(prepare_import(st, folder, **payload))
    else:
        raise ValueError("BAD_ACTION")
    checkpoint = folder / "checkpoint.psd"
    previous = {l["id"]:l for l in st["layers"]}
    info = call(action, **args, checkpoint=str(checkpoint))
    st.update(info)
    st["revision"] += 1
    changed = [l for l in info["layers"] if previous.get(l["id"]) != l]
    changes = [{"id":l["id"],"before":previous.get(l["id"]), "after":l} for l in changed]
    st["changes"].append(dict(revision=st["revision"], action=action, checkpoint=rel(checkpoint), layers=changes))
    return dict(changed_ids=[l["id"] for l in changed], checkpoint=rel(checkpoint))


def request(action, request_id, job_id=None, document_id=None, expected_revision=None, **payload):
    check(re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", request_id), "BAD_REQUEST_ID")
    key = hashlib.sha256(request_id.encode()).hexdigest()[:24]
    digest = hashlib.sha256(json.dumps([action, document_id, expected_revision, payload],
                             allow_nan=False, sort_keys=True).encode()).hexdigest()
    job = key if action == "begin" else job_id
    with exclusive():
        file = state_ref(job)
        if not file.exists():
            check(action == "begin", "NO_JOB")
            file.parent.mkdir()
            st = {"job_id":job, "results":{}}
        else:
            st = read(file)
        cached = st["results"].get(key)
        if cached:
            check(cached["digest"] == digest, "REQUEST_ID_CONFLICT")
            return cached["result"]
        check(not st.get("pending"), "UNKNOWN_RESULT 核对 state.json 及副本，禁止重试")
        check(not st.get("ended"), "ENDED")
        if action != "begin":
            check(document_id == st["document_id"] and expected_revision == st["revision"], "STALE_REVISION_OR_ID")
        folder = safe("jobs", job, uuid4().hex[:12])
        folder.mkdir()
        st["pending"] = dict(action=action, request_id=request_id, folder=rel(folder))
        write(file, st)
        try:
            result = perform(st, action, folder, payload)
        except Exception as exc:
            message = str(exc)
            known = isinstance(exc, ValueError) and not isinstance(exc, json.JSONDecodeError)
            known |= message.startswith(("ACTIVE_CHANGED","HISTORY_CHANGED","PS_UNAVAILABLE","LAYER_GONE",
                                         "LOCKED","NOT_TEXT","MISSING_FONT","GROUP_GONE","GROUP_CYCLE","NOT_SMART_OBJECT"))
            if action == "begin" and known and "work" not in st:
                st.pop("pending")
                st["ended"] = True
            elif known and action != "begin":
                st.pop("pending")
            st["last_error"] = message or "TIMEOUT"
            write(file, st)
            raise
        result = dict(summary(st), **result)
        st.pop("pending")
        st.pop("last_error", None)
        st["results"][key] = dict(digest=digest, result=result)
        write(file, st)
        return result
