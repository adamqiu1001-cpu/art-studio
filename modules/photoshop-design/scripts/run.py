"""Launch the fixed Photoshop commands in a per-user virtual environment."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import venv

HERE = Path(__file__).resolve().parent
LOCK = HERE / "requirements.lock"
COMMANDS = {"init", "ps_health", "ps_documents", "ps_begin", "ps_layers",
            "ps_edit", "ps_import", "ps_preview", "ps_export", "ps_end"}


def main():
    if os.name != "nt" or sys.version_info[:2] != (3, 14) or sys.maxsize <= 2**32:
        raise SystemExit("需要 Windows Python 3.14 x64，请用 py -3.14 运行。")
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS | {"setup"} or sys.argv[2:] not in ([], ["-"]):
        raise SystemExit("用法 run.py setup | init | ps_操作名 [-]，短横线表示从标准输入读取 UTF-8 JSON。")
    key = hashlib.sha256(LOCK.read_bytes()).hexdigest()[:12]
    env = Path(os.environ["LOCALAPPDATA"]) / "CodexSkills" / "photoshop-design" / ("py314-" + key)
    python = env / "Scripts" / "python.exe"
    ready = env / "ready"
    if sys.argv[1] == "setup":
        if not python.exists():
            venv.create(env, with_pip=True)
        if not ready.exists():
            subprocess.run([python,"-I","-m","pip","install","--disable-pip-version-check",
                            "--only-binary=:all:","-r",LOCK], check=True)
        subprocess.run([python,"-I","-m","pip","check"],check=True)
        subprocess.run([python,"-I","-c","import win32com.client, PIL, mcp, pythoncom"],check=True)
        ready.touch()
        print("OK", env)
        return 0
    if not (python.exists() and ready.exists()):
        raise SystemExit("SETUP_REQUIRED 首次使用请执行 run.py setup。")
    return subprocess.call([python,"-I","-B","-X","utf8",HERE/"server.py",*sys.argv[1:]])


if __name__ == "__main__":
    sys.exit(main())
