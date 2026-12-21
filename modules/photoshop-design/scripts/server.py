"""stdio MCP server and CLI using the same validation and implementation."""
import asyncio
import json
import sys
import stat
from pathlib import Path
from typing import Annotated

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mcp.server.fastmcp import FastMCP
from pydantic import Field

from src.bridge import ROOT, call
from src.jobs import layers, request, safe

mcp = FastMCP("ps_design", log_level="WARNING")
ID = Annotated[int, Field(gt=0)]
Revision = Annotated[int, Field(ge=0)]
Rect = tuple[int, int, int, int]


@mcp.tool()
def ps_health() -> dict:
    """检查已运行的 Photoshop 2026 和 JSX。不会启动 Photoshop。"""
    return call("health")


@mcp.tool()
def ps_documents(active_only: bool = True) -> dict:
    """用户指定当前稿件时读取活动文档 ID 和名称。仅经明确要求列出其他文档。"""
    return call("documents", active_only=active_only)


@mcp.tool()
def ps_begin(request_id: str, path: str | None = None, source_id: ID | None = None) -> dict:
    """指定 input 下 PSD/PNG 相对路径或已选文档 ID，二选一。创建隔离副本。request_id 全局唯一。"""
    return request("begin", **locals())


@mcp.tool()
def ps_layers(job_id: str, offset: Revision = 0, limit: Annotated[int, Field(ge=1, le=200)] = 80,
              contains: str = "") -> dict:
    """按名称过滤、分页读取副本层树和最新版本。手动变更后请先复核目标。"""
    return layers(job_id, offset, limit, contains)


@mcp.tool()
def ps_edit(job_id: str, document_id: ID, expected_revision: Revision, request_id: str,
            operations: list[dict]) -> dict:
    """顺序执行。op 为 create_layer/create_group/fill 时必填 name，fill 加 color #RRGGBB。
    set/text/duplicate/move/translate/replace_smart 必填 layer_id。text 加 text，move 加 group_id，
    translate 加 dx,dy，replace_smart 加交换区 asset PNG 名称（注意共享实例）。
    可选 name, visible, opacity_pct, blend_mode(normal/multiply/screen/overlay/softlight/darken/lighten)。
    建层和复制可传 group_id。"""
    return request("edit", **locals())


@mcp.tool()
def ps_preview(job_id: str, document_id: ID, expected_revision: Revision, request_id: str,
               layer_id: ID | None = None, rect: Rect | None = None) -> dict:
    """仅在任务交换区导出合成或指定层 PNG，rect 为画布像素 x,y,width,height。"""
    return request("preview", **locals())


@mcp.tool()
def ps_import(job_id: str, document_id: ID, expected_revision: Revision, request_id: str,
              asset_name: str, rect: Rect | None = None, mask_name: str | None = None,
              name: str = "候选图", group: str = "AI_方案_01", group_id: ID | None = None) -> dict:
    """从任务交换区置入 PNG 智能对象，rect 为 x,y,width,height。可选同目标尺寸灰度 PNG 蒙版，白改黑保。"""
    return request("import", **locals())


@mcp.tool()
def ps_export(job_id: str, document_id: ID, expected_revision: Revision, request_id: str,
              icon_ids: list[ID] = [], size: int = 256, margin: int = 16,
              scales: list[int] = [1, 2], disabled: bool = False) -> dict:
    """另存分层 PSD，重开核验，导出 PNG 和记录。可选按层 ID 批量等比居中切图及半透明禁用态。"""
    return request("export", **locals())


@mcp.tool()
def ps_end(job_id: str, document_id: ID, expected_revision: Revision, request_id: str) -> dict:
    """仅关闭成功导出并校验当前版本的任务副本。保留输出与检查点。"""
    return request("end", **locals())


async def cli():
    if sys.argv[1] not in {"ps_health", "ps_documents"}:
        if ROOT.resolve().drive.startswith("\\\\") or ROOT.parent.resolve() != ROOT.parent:
            raise ValueError("请从本机项目目录运行")
        ROOT.mkdir(exist_ok=True)
        if ROOT.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("拒绝重定向的工作区")
        for folder in ("input", "jobs", "output"):
            safe(folder).mkdir(exist_ok=True)
        if sys.argv[1] == "init":
            print(json.dumps({"workspace":str(ROOT)},ensure_ascii=False))
            return
    data = json.load(sys.stdin) if len(sys.argv) == 3 and sys.argv[2] == "-" else {}
    result = await mcp.call_tool(sys.argv[1], data)
    print(result[0].text)


if __name__ == "__main__":
    try:
        asyncio.run(cli())
    except Exception as exc:
        print(json.dumps({"error":str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
