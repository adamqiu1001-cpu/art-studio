"""Fixed JSX only. The COM object never leaves the single STA worker."""
import json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

CODE = Path(__file__).resolve().parents[1]
ROOT = Path.cwd() / "Photoshop工作区"


def initialize():
    import pythoncom
    pythoncom.CoInitializeEx(pythoncom.COINIT_APARTMENTTHREADED)


worker = ThreadPoolExecutor(1, initializer=initialize)


def invoke(action, params):
    import win32com.client
    try:
        ps = win32com.client.GetActiveObject("Photoshop.Application")
        version = str(ps.Version)
    except Exception:
        raise RuntimeError("PS_UNAVAILABLE 请启动 Photoshop 2026，在同一桌面会话运行并关闭模态窗口") from None
    if not version.startswith("27."):
        raise RuntimeError("WRONG_VERSION 仅支持已验证的 Photoshop 2026 (27.x)")
    if action == "health":
        jsx = str(ps.DoJavaScript("app.version.toString();"))
        if jsx != version:
            raise RuntimeError("VERSION_MISMATCH")
        return {"backend": "Windows COM + JSX", "version": version, "jsx": jsx}
    arg = json.dumps(dict(params, action=action), ensure_ascii=True, allow_nan=False)
    lib = json.dumps(str(CODE / "scripts/psd-lib.jsx"))
    script = (CODE / "scripts/assistant.jsx").read_text("utf-8")
    code = "(function(p){var old=$.global.PSD;try{$.evalFile(new File(" + lib + "));\n"
    code += script + "\n}finally{$.global.PSD=old;}})(" + arg + ");"
    result = json.loads(ps.DoJavaScript(code))
    if "error" in result:
        raise RuntimeError(result["error"])
    return result


def call(action, **params):
    future = worker.submit(invoke, action, params)
    try:
        return future.result(timeout=100)
    except TimeoutError:
        future.cancel()
        raise RuntimeError("TIMEOUT 核对副本及 state.json，不要重发写请求") from None
