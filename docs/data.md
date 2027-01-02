# V1.1 字段与存储

## 项目快照 Project

单文件模式由用户下载和重新导入 JSON，没有磁盘历史列表。

本地服务版存放：程序目录 `data/projects/<id>.json`，UTF-8 JSON；不是浏览器缓存。每次保存新建文件，不按名称覆盖，允许重名。服务重启不清空；搬动程序时须保留 data。文件系统写入未实现断电恢复或事务保证。

| 字段 | 类型 | 当前规则与来源 |
| --- | --- | --- |
| id | string | 服务端 randomUUID() 生成，作为文件名；写文件使用 wx，文件已存在则不覆盖。读取入口只检查36位小写十六进制/连字符格式。 |
| version | integer | 新快照为2，兼容原版本1，是数据格式版本，不是软件版本。 |
| title | string | 请求必填，trim后非空；原始字符串长度≤80；保存trim后的值；不要求唯一。 |
| mode | string | 规则模式为 offline-rule-preview，有模型草稿时为 film。模型名为来源说明，不构成真实性证明。 |
| sourceText | string | 请求必填，trim后非空；长度≤20000；保存原字符串。 |
| createdAt | string | 服务端生成的UTC ISO 8601时间。 |
| shots | Shot[] | 请求必填，1—8条；顺序保存。 |

本表长度与服务端一致，按JavaScript字符串.length（UTF-16代码单元）计算，不是严格汉字字数。现有服务对未知字段不报错，但不会把未知字段写进快照。

## 分镜 Shot（嵌入项目）

| 字段 | 类型 | 当前规则与来源 |
| --- | --- | --- |
| number | integer | 服务端按数组位置重建为1—N，不采用请求编号；项目内唯一。 |
| source | string | 请求必填，trim后非空，必须是 sourceText 中的连续子串。此校验不判断改编是否合理。 |
| visual | string | 请求必填，长度≤20000；允许空字符串；初始值复制对应原文，供人工编辑。 |
| duration | integer | 请求必填，1—60秒（含端点）；字符串数字也会被服务端拒绝。 |
| status | string | 按 image、audio 及参数是否匹配计算缺画面、缺声音或素材齐全。 |

## 列表摘要与下载产物

`GET /api/projects` 返回 `{projects:[{id,title,createdAt,count}]}`；前三字段来自快照，count为镜头数。列表由文件实际读取，不是固定数组。

下载文件为浏览器生成的 `<项目名称>-分镜.json`。包括 title、sourceText、mode、shots，以及 exportedAt（浏览器生成的ISO时间）、id（已保存时为快照ID，未保存时为null）。下载对象没有自动补入 version/createdAt；因此与磁盘快照不是逐字段完全一致。文件名中的非法路径字符改成下划线，位置由浏览器下载设置决定。

## 脚本和素材

- 快照扩展 characters、scenes、script、review、model、confirmed，记录人物、场景、脚本、待确认项、来源和用户确认状态。脚本与镜头旁白可独立编辑。
- Shot 增加 prompt、narration、image、audio、history。图片为 JPEG，声音为 22050 Hz 单声道 PCM WAV。两个素材对象均含 src（内嵌数据）、origin、input、created。历史最多保留最近 20 条操作摘要。导入素材的文件名也会保留。
- 旧版记录无上述字段时用空值或原句初始化。每次修改在内存中生效，用户点击保存后才创建新快照。
- 视频另存。成片记录 JSON 包含全部分镜素材及 video（文件名、类型、分辨率、字节数、规划时长和每镜时间线）。字幕烧录到画面，按镜头切换。录制有起止开销，容器时长可能略长。导入时重建快照 ID，忽略原 video，重新确认后可合成。

## 镜内动作与视频

旧镜头缺省 motion 为 auto，可选 photo、rain、snow、walk、pier、run、lamp、signal、sail。场景预设在浏览器逐帧绘制，image 保留静态素材。clip 为 null 或带 src（MP4/WebM 数据 URL）、offset（非负秒数）和 input（同海报图输入）的对象。视频优先，截取时长沿用镜头秒数，源声音静音。完整视频内嵌在记录中。成片记录 video.ambience 为环境音开关，timeline 中 motion 为实际选择，视频标为 clip。

## 本地模型

videoStyle 为全片风格，最长 160 字符。clip.wan 可选，记录 text、profile 和 seed；生成结果和普通视频共用 MP4 导入、画面状态及合成路径。旧项目无此字段仍可读。画风变更不自动替换已完成视频。

## v0.6.0 角色和首帧

castRefs 是最多八项的项目级列表，每项含唯一 id、姓名 name、外观描述 look 及 JPEG 数据 src。每镜 castId 引用一项，未绑定为空字符串；startFrame 为本镜 JPEG 或空字符串。引用缺失、重复编号、非法图片会被拦截。旧记录无这些字段时按不绑定处理。分镜修改导致原参考失效时保留已有视频并标记待更新。

clip.wan 除既有字段外还保存 guidance、castName、stability 和 motionGuide。guidance 描述本次条件或标注已修改，motionGuide 表明是否使用原视频引导；原动作片另存，记录中的 clip.src 是输出片段。档位和种子相同也不能保证逐像素复现。

## v0.7.0 续做自动项目

model 为“本地自动制片 · Qwen + Wan”的记录可续做。每镜 focus（最多 36 字符）与 look（最多 180 字符）记录待绘制的角色名及造型，绑定后清空。castId 关联角色图，startFrame 保存首帧。未出现具名主角时可直接按场景绘制。保存和导入复用已有格式。清除首帧再续做会补画，重画角色不覆盖已有首帧。ComfyUI output/novel 下的原始 PNG 和 MP4 独立于项目快照。

## v0.8.0 自动试片

每镜 move 最多 160 字符，insert 标识不绑定人物的镜头。操作历史中“自动抽帧”后的 JSON 记录候选种子、模式与 change、peak、color、shift。所选种子记录在 clip.wan.seed。成片记录 video.trial 为 true 表示自动试片，confirmed 仍为原有确认状态。模型原片与浏览器合成的试片分别保留。着色时按角色图下部主要色采样，仅对镜头中央的中间亮度区域做柔和色度约束。该方法不能跟踪移动到边缘的衣物，也可能影响背景。

## v0.9.0 增强镜头
clip.wan.engine 保存 basic、pose13 或 fun5。tracking 为至多 800 字符的摘要，sheet 为分析对照 JPEG。增强模式 clip.src 是已跟踪校色的无声片段，浏览器不会对它重复使用旧的中央区域校色。ComfyUI 独立保留模型原片。history 的“人体分析”含原始帧数 frames、主体检出帧数 subject、可用衣物帧数 cloth、关节抽样数 samples、抽样检出数 pose、最大中位关节位移占画高的比值 peakStep。before 和 after 是衣物区域 Lab 色度与参考色度的平均距离，未检出为 null。指标不判断人物身份和动作正确性。
## 自动任务恢复

data/last-film.json 与 data/projects 的手工快照互相独立。先写同目录临时文件并刷盘，再改名替换。仅保存最近一次自动任务，含原文、人物、首帧、音视频及生成规格，不含进行中的采样状态。恢复后按原文和自动制片模式续做，已修改或缺失的素材会重新生成。恢复记录和项目快照都含个人作品，不随源码分发。

V1.0 合成时将文本检查提示写入成片记录 video.reviewNotes，供复核时查看。旧记录可在工作台重新检查。该字段不表示画面合格。

## V1.1 核对字段

project.shots[].move 是优先选取的可见动作。clip.wan.tracking 与 history 的人体分析记录包括 travel（相对颈部的末端关节行程占画高的比例）、alternations（两脚横向前后顺序切换次数）、lookDrift（头发和服装相对定妆图的 Lab 偏差均值，亮度降权）、pulse（实际叠加的长短灯光信号）。无法测量的值可为空。候选 history 中 posePenalty 包含以上指标参与的综合惩罚。人物追踪不是人脸身份认证。
