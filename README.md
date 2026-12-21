# 美术工作台

一个 Codex 技能入口，根据需要组合 Photoshop 副本编辑、APINebula 绘图和游戏 UI 分层重建。无需为每个项目配置 MCP。

## 安装与试用

有仓库读取权限的同事可以下载 GitHub 源码 ZIP，解压后将含 SKILL.md 的目录改名为 art-studio。也可以用下方构建命令生成只含运行文件的安装包。将 art-studio 放入个人技能目录，默认是 Windows 的 %USERPROFILE%\.codex\skills 或 macOS 的 ~/.codex/skills。自定义 CODEX_HOME 时使用其 skills 目录。已有同名版本先移出技能目录备份。

启动 Photoshop，在可写项目中新建 Codex 会话。先用合成素材试用。

> $art-studio 只检查 Photoshop 连接，不读取稿件，不调用生图。

> $art-studio 把当前 PSD 的标题改成“领取”，另存分层稿并导出预览，保留原稿。

> $art-studio 把这张 UI 平面稿拆成可编辑 PSD，人物可以移走，按钮可以改字。先列出缺失素材，不上传。

| 能力 | 运行条件 |
|---|---|
| [Photoshop 编辑与切图](modules/photoshop-design/GUIDE.md) | Windows、Python 3.14 x64、Photoshop 2026 27.x，需同一桌面会话 |
| [AI 绘图](modules/apinebula-imagegen/GUIDE.md) | Windows 或 macOS，Python 3.10 以上。实际生成需要个人 APINebula 账号、对应分组的密钥和额度 |
| [分层重建](modules/rebuild-game-ui-psd/GUIDE.md) | 提供 Windows 与 macOS 的 JSX 启动器。装配和验收需要本机 Photoshop，macOS 请先自测 |

依赖按模块首次使用时安装，生成服务单独配置。仅在个人终端用 configure-key 输入密钥。普通 GPT Image 本地参考图可能经 tmpfiles.org，持有直链者可在有效期访问。仅在授权范围内传图和提交付费任务。工作副本及状态在当前项目的 Photoshop工作区，按稿件保密要求保管。

## 本地构建和验证

在仓库根目录用 Python 3.14 执行。macOS 可将 python 换为 python3。默认命令只读取仓库文件，无需三个独立技能。

    python build.py --check
    python build.py
    python -m zipfile -t dist/art-studio.zip
    python modules/apinebula-imagegen/scripts/run.py --self-test

最后一项检查依赖导入及命令行启动，首次会联网安装依赖，不提交生图。Windows 的 Photoshop 模块用以下命令验证。

    py -3.14 -I -B -X utf8 modules/photoshop-design/scripts/run.py setup
    py -3.14 -I -B -X utf8 modules/photoshop-design/scripts/run.py ps_health

## 同步三个技能

仓库保存实际运行代码。更新任一独立技能时，在维护机确认对应源已经是目标版本，然后指定一个或多个名称执行同步。源目录按 CODEX_HOME/skills 或 ~/.codex/skills 定位。

    python build.py --sync apinebula-imagegen
    python build.py --sync rebuild-game-ui-psd
    python build.py --sync photoshop-design

仅确认三份来源都正确时使用 --sync all。加 --check 只比较不写入。使用 --output 指定本机分发 ZIP 路径。同步会适配指南内的相对链接和入口，保留美术工作台的外发授权规则。新增依赖、脚本或模板先更新清单。复核变更并按照 [协作规则](AGENTS.md) 提交、推送和确认远端。接收方通过拉取或重新下载安装更新。

[APINebula 绘图](https://github.com/adamqiu1001-cpu/apinebula-imagegen-plugin) 的 [MIT 许可](modules/apinebula-imagegen/LICENSE) 随模块一起分发。
