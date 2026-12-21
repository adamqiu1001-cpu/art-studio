"""Build the single-entry skill using only reviewed runtime files."""
from pathlib import Path
import argparse
import os
import tempfile
import re
import zipfile

root = Path(__file__).resolve().parent
skills = Path(os.environ.get("CODEX_HOME") or Path.home()/".codex") / "skills"

sources = {
    "photoshop-design": """references/operations.md scripts/run.py scripts/requirements.lock scripts/server.py
        scripts/src/bridge.py scripts/src/jobs.py scripts/scripts/assistant.jsx scripts/scripts/psd-lib.jsx""",
    "apinebula-imagegen": """requirements.lock requirements.txt scripts/run.py scripts/apinebula_image.py
        references/api.md references/setup.md""",
    "rebuild-game-ui-psd": """assets/breakdown-table.md assets/delivery-note.md references/acceptance.md
        references/example-lobby.md references/photoshop.md references/reconstruction.md references/style.md
        scripts/check-alpha.py scripts/export-comps.jsx scripts/psd-lib.jsx scripts/run-jsx-mac.js
        scripts/run-jsx.ps1 scripts/selftest.jsx""",
}


def module_text(name, path, body):
    if path == "SKILL.md":
        body = body.split("---",2)[2].lstrip().replace("SKILL.md", "GUIDE.md")
        if name == "apinebula-imagegen":
            body = body.replace("不需要额外授权", "无需图床授权，外发与付费仍须在用户授权范围内")
            body = body.replace("需求明确时直接写提示词并提交一次", "需求明确且已获得本次外发和付费授权时，写提示词并提交一次")
            body = body[:body.index("- Claude Code：")] + (
                "用本 GUIDE.md 所在目录下 scripts/run.py 的绝对路径作为 RUN，保持用户项目为工作目录。"
                "先遵守美术工作台的上传、付费和查看像素授权范围。\n") + body[body.index("- 解释器："):]
    if path == "references/operations.md":
        body = body.replace(r".codex\skills\photoshop-design",r".codex\skills\art-studio\modules\photoshop-design")
    if path == "references/setup.md":
        body = body[:body.index("## 安装")] + "本模块已随美术工作台安装。所有 RUN 均指本模块 scripts/run.py 的绝对路径。\n\n" + body[body.index("### Python 环境放在哪"):]
        body = body.replace("SKILL.md","GUIDE.md").replace("自动重建并删除旧环境","按新版本建立环境，保留旧版")
    if path == "references/reconstruction.md":
        body = body.replace("已安装的 " + chr(96) + "apinebula-imagegen/SKILL.md" + chr(96),
                            "包内的[生图指南](../../apinebula-imagegen/GUIDE.md)")
    if name == "apinebula-imagegen" and path == "scripts/run.py":
        start = body.index("    # Remove environments built")
        body = body[:start] + body[body.index('    log("Environment ready")',start):]
        body = body.replace('subprocess.call([str(python), str(SCRIPT)]',
                            'subprocess.call([str(python), "-B", "-X", "utf8", str(SCRIPT)]')
    return body


def runtime_paths():
    yield Path("SKILL.md")
    yield Path("agents/openai.yaml")
    yield Path("modules/apinebula-imagegen/LICENSE")
    for module, names in sources.items():
        for name in ["SKILL.md", *names.split()]:
            yield Path("modules", module, "GUIDE.md" if name == "SKILL.md" else name)


def collect(selected):
    data = {}
    for path in runtime_paths():
        file = root / path
        module = path.parts[1] if path.parts[0] == "modules" else None
        if module in selected and path.name != "LICENSE":
            name = "SKILL.md" if path.name == "GUIDE.md" else Path(*path.parts[2:]).as_posix()
            file = skills / module / name
            boundary = skills / module
        else:
            name = None
            boundary = root
        if not file.resolve(strict=True).is_relative_to(boundary.resolve()):
            raise ValueError(f"Outside source tree: {path}")
        text = file.read_text("utf-8-sig")
        if name:
            text = module_text(module, name, text)
        if re.search(r'(?i)(?:[a-z]:[\\/]users[\\/]|/Users/[^/]+/|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|sk-[a-z0-9_-]{23,}|AKIA[A-Z0-9]{16})', text):
            raise ValueError(f"Check for private data in {path}")
        if path.suffix == ".py":
            compile(text, str(path), "exec")
        data[path] = text.encode("utf8")
    for path, raw in data.items():
        if path.suffix != ".md":
            continue
        for target in re.findall(r'\]\(([^)#\s]+)(?:#[^)]*)?\)', raw.decode()):
            if "://" not in target:
                rel = (root / path.parent / target).resolve().relative_to(root)
                if rel not in data:
                    raise ValueError(f"Unresolved link {path} -> {target}")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sync", choices=[*sources, "all"], nargs="+", default=[])
    parser.add_argument("--output", type=Path, default=root/"dist/art-studio.zip")
    parser.add_argument("--check", action="store_true", help="Validate only, compare selected modules")
    args = parser.parse_args()
    selected = list(sources) if "all" in args.sync else args.sync
    data = collect(selected)
    changed = [p for p, b in data.items() if not (root/p).exists() or
               (root/p).read_bytes().replace(b"\r\n", b"\n") != b]
    if args.check:
        if changed:
            raise SystemExit("Different files: " + ", ".join(map(str, changed)))
        print("Verified", len(data), "runtime files")
        return
    out = args.output.resolve()
    if out.suffix.lower() != ".zip":
        raise ValueError("Output must be a ZIP file")
    names = {"art-studio/" + p.as_posix() for p in data}
    if out.exists():
        with zipfile.ZipFile(out) as old:
            if set(old.namelist()) not in (names, names - {"art-studio/modules/apinebula-imagegen/LICENSE"}):
                raise ValueError("Unexpected archive contents. Preserve it and use --output.")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as work:
        tmp = Path(work) / out.name
        with zipfile.ZipFile(tmp, "x") as z:
            for path, raw in data.items():
                info = zipfile.ZipInfo("art-studio/" + path.as_posix())
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                z.writestr(info, raw, compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(tmp) as z:
            if z.testzip() or set(z.namelist()) != names:
                raise ValueError("Archive validation failed")
        for path in changed:
            if path.parts[0] != "modules" or path.parts[1] not in selected:
                raise ValueError(f"Unexpected local change: {path}")
            dest = root / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data[path])
        tmp.replace(out)
    print(out, len(data), "files,", len(changed), "changes")


if __name__ == "__main__":
    main()
