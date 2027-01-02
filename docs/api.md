# 核心接口：保存分镜项目

本文件从 v0.1.1 起整理，已更新至 v1.1.0。对应字段：`docs/data.md`。

单文件模式不发 HTTP 请求，导入在页面内复用字段校验，下载 JSON 由浏览器完成。

## 请求

`POST http://127.0.0.1:<port>/api/projects`，JSON请求体，`Content-Type: application/json`。端口见程序目录 server.port，默认8765，--open 未指定 --port 时自动分配；服务只监听127.0.0.1。

```json
{"title":"接口实测","sourceText":"演示者打开工作台。","shots":[{"source":"演示者打开工作台。","visual":"浏览器显示离线工作台。","duration":8}]}
```

title/sourceText/shots及每镜头source/visual/duration为必要输入。number、id、version、mode、createdAt、status由服务端生成或规范化。每次POST新增快照，同名请求也不会更新旧记录。请求体上限 32 MiB，含内嵌素材。v2 扩展字段见 docs/data.md。

## 成功

HTTP **201**，返回完整项目快照，字段为 id/version/title/mode/sourceText/createdAt/shots；镜头含 number/source/visual/duration/status。下列为可兼容的旧版 v1 精简样例，新保存为 v2：

```json
{"id":"11111111-1111-4111-8111-111111111111","version":1,"title":"接口实测","mode":"offline-rule-preview","sourceText":"演示者打开工作台。","createdAt":"2026-11-08T06:00:00.000Z","shots":[{"number":1,"source":"演示者打开工作台。","visual":"浏览器显示离线工作台。","duration":8,"status":"待人工确认 / 未生成素材"}]}
```

返回前已同步写入 `data/projects/<id>.json`。页面成功提示：“保存成功：原文、分镜与编辑内容已写入本地。”

## 失败

普通字段校验失败返回HTTP **400**、`{"error":"具体原因"}`，无独立业务错误码，不写入项目文件。

| 实际失败 | error原文 |
| --- | --- |
| 缺title/空白/超过80长度 | 请输入不超过80字的项目名称。 |
| 缺sourceText/空白/超20000长度 | 请输入有效文本（最多20000字）。 |
| 缺shots/数量不在1—8 | 请先建立1—8条分镜。 |
| source缺失、非字符串或全空白（以首镜为例） | 第1镜缺少原文依据 source。 |
| source不是原文连续子串（以第二镜为例） | 第2镜的依据在原文中找不到。 |
| visual非字符串/超长 | 画面说明格式无效。 |
| duration为0、非整数或超60 | 镜头时长须为1—60之间的整数。 |
| JSON语法错误 | 请求格式无效。 |
| 请求体为null、数组等非对象值 | 请求内容必须为JSON对象。 |
| shots元素为null、数组等非对象值 | 每条分镜必须为JSON对象。 |

例如duration=0：HTTP400，`{"error":"镜头时长须为1—60之间的整数。"}`。网页会先校验时长并显示：“镜头时长须为1—60之间的整数。 已保留当前编辑内容。”这一页面拦截不会发出POST，服务端同规则另用命令行验证。

带Origin头且与实际本地服务地址不一致时，HTTP403 `{"error":"来源不允许。"}`；不是用户登录鉴权。磁盘写入等意外错误返回HTTP500 `{"error":"处理失败，请检查本地服务日志。"}`。本期尚无登录、删除、批量修改接口。

## 配套读取（用于核验重启）

- `GET /api/health`：200，app/version/mode/pid/port，用pid核对进程已重启。
- `GET /api/projects`：200，projects数组由实际文件生成。自 v0.1.2 起，存在JSON语法损坏的快照时，仍返回正常记录，并增加 `unreadableCount`（正整数）；本地日志记录文件名，页面显示异常文件数，原文件保留。
- `GET /api/projects/<id>`：200返回快照。文件不存在或ID格式无效时返回404 `{"error":"未找到项目记录。"}`。读取指定的损坏JSON文件仍返回500。

## 本次范围约束

v0.1.2 排错覆盖列表遇到JSON语法损坏的情形。v0.1.3 为保存请求体及镜头的非对象值提供明确提示。v0.1.4 区分缺少依据和原文不匹配，错误中的镜号从1起算。

列表在排序前检查文件名与ID、创建时间、标题、原文及镜头数组和编辑字段。结构异常记 project_list_skipped_invalid_shape，与语法错误合计进 unreadableCount，保留原文件。测试覆盖 shots 为 null、时间为数字、镜头为 null、顶层为 null。此检查只用于列表，不改按ID直接读取的行为，不替代原文核对工具。文件权限、断电恢复和自动修复未覆盖。
## v0.5.0 本机制作

- POST /api/script 输入 sourceText（1 至 2000 字）和 limit（4、6、8）。固定访问本机 Ollama 的 qwen3.5:2b-q4_K_M，按段优先分组，逐组生成，依据直接取原文。返回人物、场景、脚本、待核对项、模型与 shots。模型建议需要核对，confirmed 初始为 false。
- POST /api/speech 只接收 text（非空，最多 240 字）。Windows 桌面语音经标准输入接收文字。macOS 分支用临时文本调用 say 和 afconvert，结束后清理临时目录，尚待实机验证。返回含 WAV 数据 URL 的 src。
- 两个接口要求 JSON，限 16000 字节，一次处理一个生成请求。无效输入或本机语音失败返回 400，类型不支持 415，占用 429，模型连接或解析失败 503。生成接口不保存原文。原文只发往本机，禁用重定向。
- 照片、录音由浏览器本地转换。导入和保存共用 POST /api/projects。服务检查基本签名和长度，完整解码在浏览器完成。列表跳过核心字段损坏的快照，不检查全部素材能否解码。

- POST /api/projects 接收可选镜内动作和视频，字段见 data.md。服务验证动作枚举、视频前缀与文件头、入点、海报关联。可解码性与剩余时长在浏览器检查。单段导入上限 12 MB，整个请求仍为 32 MiB。

## 本地视频

POST /api/video/check 用空对象检查节点和权重名称，不加载模型。POST /api/video/start 接收 text（不超过 1200 字符）、duration（1 至 8 的整数）、profile（draft 或 standard）、seed（无符号 32 位整数）和可选 release（默认 true）。成功返回 202 和 id，同时只处理一镜。服务端构建固定节点图，禁止重定向，仅连接本机 ComfyUI。POST /api/video/status 传 id，返回 done 和完成后的 src 或 error，附卸载提示。进程只保留最近一个任务，完成后 30 分钟过期。原片保存在 ComfyUI output/novel。POST /api/video/free 传空对象，队列空闲才调用 /free。浏览器关闭不取消已提交的推理。生成任务最长等待一小时，超时或服务中断后检查本地队列。

## v0.6.0 图像条件

POST /api/video/check 的 guided 为 true 时检查 VACE 及图像节点。start 可带 startFrame 和 reference 两个内嵌 JPEG 字符串。任一存在即为图生视频。guided=true 而没有图像时拒绝。stability 可选 balanced、strict、active、free。第一张图作为 control_video，零值 SolidMask 只固定首帧，后段交给模型。角色图作为 reference_image，解码前按节点输出裁去参考占用的时间段。自动制片的奔跑类分镜在均衡档转为 active，增加运动幅度。无动作参考时，动作优先以首帧和角色图为条件，从噪声开始采样，可能出现服装变色。均衡与强保持使用首帧或动作序列的编码作为降噪起点。

动作参考 frames 为可选数组。仅允许带首帧且非 free，浏览器在选定入点后以 8 或 12 fps 采样，帧数为整数秒乘帧率加一。每帧为固定尺寸 WebP 的 base64。服务仅提取 VP8 图像数据并组装为动画，拒绝尺寸和数量不匹配的序列。start 请求上限 20000000 字节。仅向固定本机地址的 /upload/image 上传，文件名由服务端生成，拒绝重定向。ComfyUI 的 input 目录留存参考素材。原有视频记录与图像条件相互独立。

## v0.7.0 自动制作

POST /api/art-plan 接收 sourceText（1 至 2000 字符）与 limit（4、6 或 8）。本机 Ollama 先生成 cast、world，再按原文分组生成 shots。仅保留原文可查且有镜头引用的角色名。外观与旁白为模型建议。处理最后一镜时请求卸载 Qwen。

POST /api/video/still 接收 kind（portrait 或 frame）、text、seed、可选 reference（内嵌 JPEG）及 release。动作镜头可传 action=true，首帧仅使用文字造型来容纳全身姿态，图生视频时再使用角色图。使用固定单帧图，角色图 512×512，场景图 640×368，传入参考图时使用 VACE。返回 202 和 id。与视频共用任务槽、查询与释放接口，成功时 src 为 PNG 数据 URL。浏览器转换为 JPEG 供后续使用。自动模式按顺序生成，默认在批次结束、停止或出错后尝试卸载，服务繁忙时请稍后手动释放。

## v0.8.0 连续动作与自动试片

art-plan 由本机模型选择原句及景别。动作选自本段原句，旁白从短分句候选中选择，过长且没有合适分句时使用开头片段，末尾逗号等转句号。人名与动作线索用于检查绑定，仍可能错误。

video/start 新的 stability 值为 flow、stride、restrained，分别用于日常动作、大幅动作与约束复试。需要 startFrame，禁止同时提供 frames。使用 RepeatImageBatch、MaskToImage、ImageToMask 构建两帧控制信号，避免单帧遮罩在时间维缩采样时丢失。试片用 VAEDecode。默认均衡档的自动项目采用这些设置，手工动作参考沿用原有流程。

视频解码后从每镜均匀取 13 帧，缩为 48×28。对中间区域计算相邻帧 RGB 平均绝对差及峰值、与首帧的红蓝差变化和 RGB 偏差。颜色变化超过 29、峰值超过 49 或偏差超过 47 时改用 restrained。相邻变化低于 2.6（大动作 6）时尝试 active。只复试一次，采用综合惩罚较小的镜头，平分保留首条。这些是经验阈值，不能判定身份或关节。

## v0.9.0 本地姿态引导和跟踪

GET /api/health 的 motion 表示是否配置 AIGC_MOTION_PORT。video/check 和 video/start 的 engine 取 basic、pose13 或 fun5。默认 basic。增强模式必须有 startFrame，不接受外部 frames，动作 action 取 idle、walk、run、wipe、reach、lift、scene。试片 320×192、8 fps，精细 512×288、12 fps。5B 视频图使用 Wan22FunControlToVideo、wan2.2_fun_control_5B_bf16.safetensors、wan2.2_vae.safetensors 及原有 UMT5。5B 路径使用场景首帧作为构图参考与采样初值。按动作幅度调整去噪强度，普通镜头 0.56，大动作 0.66，约束复试 0.42，动作复试 0.76。人体骨架通过控制视频单独传入。绘图仍需 2.1 两种权重。check 检查服务、模型文件名和节点，不等于显存验收。

服务端只访问配置端口的 127.0.0.1，不接受浏览器传入的地址和模型路径。独立本机分析服务 GET /health 返回 service 为 motion9。POST /guide 接收 first、role 两个内嵌 JPEG（角色图可空）、action、profile、duration。返回 frames（按时间排列的 WebP base64 数组，时长乘帧率加一）、condition（pose 或 edges）、joints、subject、clothing。服务端封装后上传至本机 ComfyUI。首帧是构图参考，骨架由首帧估计并按动作类型生成时间序列。关节不足时用首帧轮廓。该过程没有精细的语义动作捕捉。

POST /track 在上述参数中加入本机模型的 src（MP4 数据 URL）。返回校色后 src、三列对照 sheet（JPEG 数据 URL）和 report（统计）。对每帧估计类别分割，光流反投影上一帧的服装置信度，限制为本帧服装区域。按角色衣物 Lab 中位值柔和约束颜色，低彩度衣物另做局部偏色抑制。没有可信区域时不校色。每三帧估计关节，抽样丢失或位移过大时增加候选惩罚。video/status 的 analysis 同时返回检测与跟踪数据。
## V1.0 诊断与恢复

- GET /api/gpu 返回 used、total（GPU 0 的整卡 MiB 数值）、at（毫秒时间戳）。不可用时 used 和 total 均为 null。三秒缓存，共用正在进行的查询。
- GET /api/runtime 返回 failures 数组与 speechFailure 配音错误信息，检查 Ollama 对应模型和本机语音。网页另调 video/check 检查绘图、视频及所选姿态服务。未发送小说文本。
- POST /api/recovery 使用 JSON。project 按项目快照契约校验并强制取消确认，stage 限 80 字符，engine 为 basic、pose13 或 fun5，quality 为 draft 或 standard，stability 为 balanced、free、active 或 strict。保存成功返回 saved 为 true。写入失败不替换上一份记录。
- GET /api/recovery 默认只返回 available、title、stage、engine 和 at。没有记录时仅返回 available 为 false。加 ?full=1 读取完整记录，重新校验项目并生成新编号。恢复后须手动继续，不会自动触发推理。

## V1.1 动作控制

video/still 的全身动作标记 action 仍仅用于 frame，允许伴随已经校验的角色参考图。video/start 的增强模式可带 pulse（2 到 8 个 S 或 L，空串关闭）和 reply（布尔值），只传动作类别和节奏给本机人体服务。guide 额外返回可选 prior，和 frames 使用相同的 WebP 序列校验。5B 路径将其送入时间 VAE 作为采样初值，仍用首帧作参考。无 prior 时沿用首帧初值。脉冲效果由 track 处理后写入片段，在返回结果标记。旧人体组件缺少这些能力时不应宣称启用。

### V1.1 配套跟踪组件复核

配套 motion.py 的 SHA-256 为 49afd3de2e0b2f6880a0086227fae517507556b5abecf27aa3bc99aa7b02b0c6。该组件在工作台外单独分发。运行时从模型目录读取姿态及分割权重，使用本机 FFmpeg 编码。

track 收到非空 pulse 后排除人物区域。reply 为 false 时按亮度、暖色邻域和连通区域寻找灯罩内部，reply 为 true 时按局部亮度对比、纹理和颜色寻找远处信号源，降低平滑亮斑的权重。没有可靠目标时返回空的信号标记。输出的 pulse 只说明应用了光效，不能验证光源归属或手部动作。

在《两短一长》的 8 fps 逐镜素材中，近灯三段亮度持续 4、4、13 帧，远船持续 5、5、14 帧。复核使用明暗变化最大的 8×8 区域，阈值取亮、暗两组亮度中位数的中点。
