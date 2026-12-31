# 实验5工具登记和契约

入口为 `node tools/storyboard-tool.cjs <工具名> '<JSON对象>'`。来源为本项目已实现的 `GET /api/projects/<id>`。运行前先启动本地服务。端口默认8765，其他端口用运行环境 `AIGC_PORT` 设置。CLI只使用 Node.js 内置能力。

## 权限边界

| 操作 | 决策 |
| --- | --- |
| `storyboard.summary` 统计一个已保存项目的镜头数、总规划时长 | 允许 |
| `storyboard.verify` 核对已保存镜头的依据是否在原文中，返回计数和不匹配的镜头编号 | 允许 |
| 读 `.env`、指定文件路径或访问其他地址 | 拒绝，参数只接受 `projectId`，调用地址固定为本机 127.0.0.1，禁止重定向 |
| 写入、删除快照、执行命令或调用其他未登记工具 | 拒绝，只开放上述两个工具名 |

输入为单个 JSON 对象，仅有必填字符串 `projectId`（小写 UUID，8-4-4-4-12 格式）。工具本身只查单项目接口，校验拒绝发生在请求发出之前。网页已有的编辑、保存功能由用户操作。

## 输出约定

每次调用输出一条 JSON。成功退出码0，失败退出码1。

- 成功公共字段为 `ok`（布尔 `true`）、`tool`（登记名称字符串）及 `result`（对象）。
- `storyboard.summary` 的 `result` 字段为 `projectId`（UUID字符串）、`shotCount`（1到8的整数）、`totalDuration`（所有镜头时长的整数和，单位秒）。
- `storyboard.verify` 的 `result` 字段为 `projectId`（UUID字符串）、`checkedCount`（1到8的整数）、`matchedCount`（匹配原文依据的镜头数，0到checkedCount的整数）、`mismatchedNumbers`（未匹配的正整数镜头编号数组）。核对依据为非空白 `source` 是否是 `sourceText` 的连续子串。工具只返回数量和编号。
- 失败字段为 `ok`（布尔 `false`）、`error`（对象），`error` 内有 `code` 和 `message`（字符串）。

| 失败代码 | 条件 | message |
| --- | --- | --- |
| FORBIDDEN_TOOL | 未登记工具名 | 此工具未登记，调用已拒绝。 |
| FORBIDDEN_PARAMETER | 包含path、url等额外字段 | 只允许提供项目ID，拒绝路径、网址和其他参数。 |
| INVALID_INPUT | 参数个数、JSON格式、对象类型或项目ID有误 | 请提供一个只含有效项目ID的JSON对象。 |
| NOT_FOUND | 本地接口返回404 | 未找到已保存的分镜项目。 |
| UNAVAILABLE | 端口无效、连接失败、超时或接口返回其他非200状态 | 本地项目服务暂不可用。 |
| INVALID_PROJECT | 接口成功响应不是有效项目数据 | 项目记录格式有误，无法核对。 |
| AUDIT_UNAVAILABLE | 无法写入调用记录 | 调用记录写入失败，结果未发布。 |

## 调用记录

`logs/tool-calls.jsonl` 保存 `time`（UTC ISO时间）、`tool`（登记名称，未登记时为 `unregistered`）、`params`（通过参数校验后的projectId，其他情况为空对象）、`outcome`（`success`、`denied` 或 `error`）及 `reason`（失败代码，成功为null）。不记录原文、画面说明、原始参数和凭证。日志写不进去时只输出 AUDIT_UNAVAILABLE。
