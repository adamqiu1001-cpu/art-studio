# 调用参数

在同一项目目录中执行。每次新 PowerShell 进程都要重新设置 $run 和编码。先确定实际的 Skill 安装路径。下例以默认用户目录为例。

    $run = Join-Path $HOME '.codex\skills\art-studio\modules\photoshop-design\scripts\run.py'
    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    py -3.14 -I -B -X utf8 $run ps_health
    py -3.14 -I -B -X utf8 $run init

有参数时以短横线结尾，用 ConvertTo-Json 传数据。不要执行未经检查的文件内容。下例只用于用户已指定 input 内 example.psd 的情况。

    $body = @{request_id=[guid]::NewGuid().ToString('N');path='example.psd'}
    $body | ConvertTo-Json -Depth 12 -Compress | py -3.14 -I -B -X utf8 $run ps_begin -

每次调用只执行一个操作。检查进程退出码和 JSON 结果，成功后使用实际返回值。读取操作无需 request_id。

| 命令 | 输入 |
|---|---|
| ps_health | 无参数，只返回版本和后端 |
| ps_documents | active_only 默认 true，仅用户明确要求列出其他稿件时设 false |
| ps_begin | request_id 和 path 或 source_id 二选一。path 相对 Photoshop工作区/input，source_id 为明确选定的打开文档 ID，复制当前内存版本 |
| ps_layers | job_id，可选 offset、limit（1–200）、contains，核对 revision、pending、layers[].path 和 id |
| ps_edit | 公共写参数，加 operations 对象数组，最多 100 项 |
| ps_preview | 公共写参数，可选 layer_id 和 rect，输出任务 exchange 中的 PNG |
| ps_import | 公共写参数，加 asset_name，可选 mask_name、rect、group_id 或新组名 group、图层名 name |
| ps_export | 公共写参数，可选 icon_ids 数组、size 默认 256、margin 默认 16、scales 默认 [1,2]、disabled 默认 false。禁用态为半透明 |
| ps_end | 公共写参数，当前版本已校验保存时才可关闭 |

公共写参数示例，$state 取最近一次成功返回的 JSON 对象。请求记录中已经发出的 request_id 只用于核对同一请求。

    $body = @{job_id=$state.job_id;document_id=$state.document_id;expected_revision=$state.revision;request_id=[guid]::NewGuid().ToString('N')}
    $body.operations = @(@{op='create_layer';name='阴影';opacity_pct=30;blend_mode='multiply'})
    $body | ConvertTo-Json -Depth 12 -Compress | py -3.14 -I -B -X utf8 $run ps_edit -

## 编辑操作

- create_layer、create_group、fill 必填 name，fill 另加 color 如 #315070。可选 group_id。
- set、text、duplicate、move、translate、replace_smart 必填 layer_id。set 至少指定一项属性。text 加 text，move 加 group_id，duplicate 可加 group_id，translate 加整数 dx、dy，replace_smart 加 asset 指定交换区内 PNG 文件名。
- 属性支持 name、visible、opacity_pct（0–100）、blend_mode（normal、multiply、screen、overlay、softlight、darken、lighten）。要在新组内建层，分两批操作，中间读回新组 ID。

## 局部回贴

rect 为画布像素 [x,y,width,height]。仅将选定素材复制到本任务返回的 exchange 目录，使用唯一 PNG 文件名，参数中不含目录。目标比例必须相符，先按裁切记录去掉补边。mask_name 对应 8 位灰度 PNG，尺寸等于目标矩形，白改黑保。结果放入可隐藏的新组。复杂剪贴、图层效果、混合、缺字体、非 RGB 或大型文件需单独检查。
