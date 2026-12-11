# 社区英雄联盟赛事系统 · AI 开发计划与规范

> Status: CONFIRMED / 第一阶段实施基线（2026-12-02）。  
> 人类可读版本：`docs/赛事系统-开发计划-用户版.md`。  
> 第一阶段已获用户明确确认，可以使用现有环境 `cloud1-d9geumc61a10a9703`；后续阶段仍按验收和依赖推进。

## 已确认的第一阶段实施修正

- 第一阶段只做“管理员登录 → 建赛/公开规则公告 → 小程序公开首页”的最小闭环，只创建 `esports_admins`、`esports_tournaments`、`esports_announcements`、`esports_settings`、`esports_audit_logs` 五类集合和 `esportsAdmin`、`esportsPublic` 两个函数。
- 首页置顶以 `esports_settings/global.pinnedTournamentId` 为唯一来源，只影响公开赛事排序，不承担当前赛事、公告归属或管理页默认选择。
- 对阵草稿只校验双方同届且不同队，完整阵容在发布时校验。
- 规则使用 `rulesDraftSections` 与 `publishedRulesSections` 分离草稿和公开版本。
- 所有时间戳统一使用 UTC 毫秒整数，API 返回 ISO 8601，界面显示 `Asia/Shanghai`。
- 管理端批准使用 React + TypeScript + Vite + Ant Design；小程序暂不引入 UI 组件库。
- 用户授权创建一名管理用户 `esports_admin`，并授权安装/更新微信开发者工具 Nightly。
- ROFL2 样本 `16.23.840.6595` 已在独立网页 Demo 中验证：10 名玩家统计、K/D/A、英雄、金币、伤害和 79 个 Zstandard 帧均解析通过；第一阶段不接入回放业务，云端大文件和更多版本验证仍在回放阶段完成。
- 本节是用户已确认的实施修正；与后文旧表述冲突时以本节为准，后续编辑应同步消除重复冲突。

## 0. 给执行 AI 的最高优先级说明

1. 先完整阅读本文，再按第 12 节任务顺序执行。用户后续明确指令 > 本文 > 临时 UI 默认值。
2. 当前仓库是原生微信小程序，保留 WXML / WXSS / JavaScript 和现有 AppID，不迁移到 Taro、uni-app 或 Web SDK。
3. 当前云环境存在其他项目的数据和函数。本系统所有新集合使用 `esports_` 前缀，新云函数使用 `esports` 前缀；不得清空、覆盖、改名或复用既有 `users`、旧赛事函数等无关资源。
4. 不允许用假比分、手工伪造解析结果、静态 JSON 或前端本地存储冒充 ROFL 解析与云端持久化。
5. 正常对局不允许人工修改解析出的数值；人工只能处理参与者身份映射、弃权、发布/撤回等业务动作。
6. 所有权限、名额、阵容、唯一性和发布状态必须由服务端验证。前端隐藏按钮不是权限控制。
8. 修改代码、权限或部署配置前遵循 CloudBase Change Safety Protocol；部署前遵循 Deployment Gate；结束后运行 `cloudbase-code-review`。
9. 不擅自扩大需求。新增依赖、解析库或服务运行时之前，先验证兼容性和必要性，并记录选择理由。
10. 第 11 节的待确认项若在相关任务开始时仍未解决，不得猜测核心业务规则；先完成不受影响的部分并明确列出阻塞。

## 1. 产品目标与第一期边界

### 1.1 目标

建立微信小程序选手端和桌面 Web 管理端，共用 CloudBase 数据，实现公开赛事浏览、选手资料、报名、战队、分组、赛程、ROFL 回放解析审核、比分与个人战绩发布。

核心黄金路径：

`管理员建赛 → 选手报名/组队 → 管理员分组排赛 → 上传 ROFL → 解析与人工核对 → 发布 → 小程序展示比分/战绩`

### 1.2 非目标

支付、奖金、直播、聊天、社区动态、自动最优排赛、多层级管理员权限、正常比分人工录入、原生 App、选手 Web 端、移动端管理后台均不在第一期。

## 2. 可追踪需求与验收标准（EARS）

### R1 角色与公开范围

- When 游客访问小程序，the system shall 只返回已公开赛事及其允许公开的规则、赛程、比分、战队和选手 DTO。
- When 赛事被下架、对阵被作废、对局被撤回，the system shall 在公共查询中排除对应数据并重新计算受影响比分。
- The system shall 保证公共响应不包含 `_openid`、管理员 UID、代撤回原因、解析内部错误、原始存储路径或其他私有字段。
- Where 内容尚未发布，the system shall 返回明确的未公布状态，而不是返回草稿内容。

### R2 选手身份与资料

- The system shall 使用小程序云函数注入的 `OPENID` 识别微信账号，不生成 Web OAuth 或账号密码注册流程。
- When 选手保存资料，the system shall 校验昵称、游戏名、编号、主/副位置和段位，并对规范化后的 `游戏名 + 编号` 做全局唯一约束。
- When 两个微信账号尝试绑定同一游戏 ID，the system shall 只允许一个成功。
- The system shall 保留原始游戏名和编号用于展示，并保存规范化 `gameIdKey` 用于唯一判断和自动匹配。
- When 选手修改资料，the system shall 不改写已提交报名和已发布对局的历史快照。

### R3 赛事、公告与规则

- When 管理员创建赛事，the system shall 支持 `cup` / `internal`，保存报名时间、展示状态、名额、分组参数和公告规则。
- The system shall 将赛事生命周期、报名开关和公开展示分开建模，不用一个布尔值混表所有状态。
- When 管理员置顶赛事，the system shall 通过单例 `esports_settings/global.pinnedTournamentId` 保证最多一届置顶赛事；首页仅将置顶的公开赛事排在首位，不设置当前赛事，也不回退到最近结束的公开赛事。
- 首页返回独立的 `tournamentOptions` 供报名和组队页选择赛事；这些页面自行保存选择状态，不使用首页置顶顺序决定数据源。赛程页默认合并展示全部公开赛事，可按内战/杯赛类型按钮和具体赛事 selector 筛选。选手页与选手详情聚合全部公开赛事的对局，已下架赛事不参与统计，详情记录包含赛事名称。
- The system shall 在管理工作台提供进行中赛事、有效报名数、待上传回放对阵数、解析失败任务数及建赛/报名/上传入口。
- When 规则未发布，the system shall 返回“规则尚未公布”。

### R4 报名

- While 报名处于可提交状态，when 已绑定游戏 ID 的选手提交位置，the system shall 在数据库事务中再次验证赛事、服务器时间、名额和重复报名，然后创建/恢复有效报名并更新计数。
- When 某位置只剩一个名额且发生并发提交，the system shall 只允许一个请求成功，另一个返回 `POSITION_FULL`。
- When 有效报名撤回，the system shall 在同一事务中释放名额并记录操作者和原因；玩家撤回与管理员代撤回使用同一领域服务。
- While 报名关闭或名单冻结，the system shall 拒绝位置变更、报名和撤回；需要调整时管理员必须先合法重开报名。
- The system shall 返回唯一回执编号，并支持公开有效名单的按位置筛选、游戏 ID 搜索和分页。

### R5 选手组队

- While 选手已有本届有效报名，when 创建战队，the system shall 校验其未加入其他战队，并原子创建战队和队长成员关系。
- When 队长邀请本届报名选手，the system shall 创建待处理邀请并指定位置，不允许邀请已满员或已锁定战队的成员。
- When 被邀请人接受邀请，the system shall 在事务中重新检查邀请状态、当前成员数不超过 5（含队长）、一届一人一队和战队可修改状态。
- While 战队未锁定且未分组，the system shall 允许队长移出成员或解散战队；锁定/分组后拒绝小程序端这些操作。
- While 战队未锁定且未分组，the system shall 允许普通成员主动退出；队长不得直接退出并留下无队长战队，只能解散或由管理员更换队长后调整。
- The system shall 支持被邀请人拒绝邀请，且拒绝操作不得创建成员关系。

### R6 管理战队与分组

- The system shall 允许管理员从本届有效报名中代建战队、指定队长和位置，无需邀请确认。
- The system shall 允许管理员修改队名、更换队长、调整成员、锁定阵容、解散不合规战队，并记录审计日志。
- When 阵容已锁定或已分组，the system shall 禁止小程序端修改；管理员修改必须走受审计的专用操作。
- When 战队存在已发布战绩，the system shall 禁止直接删除相关成员；必须先采用明确的历史保留/阵容修正流程，不能破坏旧统计。
- The system shall 支持杯赛小组和内战分组；未满 5 人战队可保存，但不得进入已发布对阵。

### R7 赛程与比分

- When 管理员保存对阵草稿，the system shall 校验双方属于同届且不是同一队，并保存轮次/小组、BO1/BO3/BO5 和北京时间对应的时间戳。
- When 管理员发布对阵，the system shall 再校验双方均为可排赛的五人完整阵容，并满足已确认的分组和锁定条件。
- The system shall 提供赛程发布与作废操作；作废对阵不出现在公共查询。
- The system shall 禁止在排赛接口录入正常比赛比分和个人数据。
- The system shall 以已发布对局为比分来源，自动计算系列赛局分；达到 BO 胜场所需局数后将对阵标记为已完成。
- The system shall 计算杯赛小组积分，但积分和同分排名规则必须来自已确认配置，不得由 AI 自创。

### R8 ROFL 上传、解析和审核

- When 管理员上传 ROFL，the system shall 要求赛事、对阵和局号有效，并在客户端提示与服务端强制执行单文件不超过 100 MiB。
- The system shall 将原始文件存入私有云存储，计算服务端 SHA-256，不执行文件内任何代码，也不信任扩展名作为格式证明。
- When 文件损坏、不完整、超限、版本不支持或解析失败，the system shall 标记失败并保留可诊断信息，不生成已发布战绩。
- The system shall 使用带 `parserVersion` 的独立解析适配器，把原始不可变结果存到私有存储，再生成待审核结构化数据。
- When 游戏 ID 自动匹配失败，the system shall 要求管理员明确完成身份映射或标记无法关联；不得静默丢弃参与者，也不得修改原始数值。
- When 管理员发布对局，the system shall 再验证全部必填字段、参与者处理状态、双方与胜者一致性、局号及重复文件，然后原子更新对局和系列赛比分。
- The system shall 支持撤回已发布对局并重算比分/统计。重新上传同局时先创建新解析版本，只有新版本发布后才原子替换公开版本。
- When 对局被标记为弃权，the system shall 只保存弃权方、胜方和原因并计入局分，不生成个人出场或 KDA。

### R9 公共详情与统计

- The system shall 提供对阵各局胜负、时长、双方经济/伤害/地图资源、选手位置/英雄/装备/KDA 等已发布详情。
- The system shall 提供已报名或已出场选手列表，支持游戏 ID 搜索、主位置筛选和分页，并只返回公开资料。
- The system shall 提供选手已发布对局统计和“我的出场”，排除撤回、作废、未发布及弃权对局。
- Where 某字段在目标 ROFL 版本缺失，the system shall 使用 `null` 和解析警告表示，不得填 0 或编造数值。
- The system shall 提供战队成员和杯赛积分榜；历史阵容以发布时快照为准。

### R10 管理名单、导出与资料修正

- The system shall 提供管理员报名筛选、查看、代撤回和 CSV 导出。
- 赛程管理支持阶段预检与预览，单循环使用标准轮转、单败使用种子签表和轮空；批量生成保持幂等，同阶段同轮重复对阵及同队时间冲突必须拒绝。
- 已发布未开赛对阵可填原因改期并递增赛程版本；完成对阵不能直接作废，后续已发布时禁止覆盖前序晋级结果。
- 支持按轮统一预检发布；循环赛按积分、净胜局、胜场、相互战绩和队名排序，单败由回放比分自动晋级，撤回会清理未发布后续名额。
- 单败可通过 `advanceFromStageId` 选择同届单循环来源并固定 `advanceTopN=2`；来源所有非轮空对阵发布且完成后自动解析前二，未完成时禁止发布，撤回重算仅更新未发布且未完成的目标。
- `esportsPublic.getTournamentSchedule` 只返回公开赛事的已发布且未作废赛程，提供阶段、排名、轮次、`matchIndex`、`nextMatchId`、`nextSlot` 和白名单来源字段；小程序赛事详情据此展示循环赛积分榜和单败对阵树，不暴露草稿或内部审计信息。
- 管理端赛事列表按公开状态分组，公开赛事在前、已下架赛事在后，两组内部按更新时间倒序。
- 仅已下架赛事允许永久删除；删除前提供关联数据预检并要求输入完整赛事名称，云端再次校验下架状态。
- 永久删除覆盖赛事、公告、报名与计数、战队/成员/邀请、分组、赛程、对局/参与者、回放任务及该赛事目录下的 ROFL 和解析文件；必要时清除首页置顶引用。
- 删除不得修改选手资料、游戏 ID 绑定、选手头像、其他赛事或历史审计日志；完成后写入删除数量审计，分批操作支持安全重试。
- The system shall 对 CSV 单元格做公式注入防护（以 `=`, `+`, `-`, `@` 等开头的用户文本需转义），文件使用 UTF-8 BOM。
- 回放上传前使用 SHA-256 按 `fileHash` 去重，同对阵同局同分边复用原任务；跨对阵或局号重复文件拒绝上传。失败、未完成上传和明确重复任务可删除，已关联对局及仍被引用的共享文件必须保护。
- The system shall 允许管理员修正选手游戏 ID、位置和段位，执行相同唯一性校验并记录审计日志；不提供“代替选手登录”。
- 代建选手使用 `profileSource=admin_created`。真实用户可申请认领，管理员审核后在事务中迁移游戏身份及相关业务记录；普通占用禁止抢绑，重复报名、阵容、拍卖记录或其他游戏 ID 冲突必须人工处理。

### R11 临时 UI

- The system shall 使用第 9 节临时设计规范，优先信息层级、可读性、操作反馈和稳定布局。
- The system shall 为加载、空数据、失败、无权限、提交中、禁用、危险确认提供一致状态。
- The system shall 将颜色、字体、间距和组件展示与业务请求分离，使后续换 UI 不改领域服务和 API 契约。

### R12 质量与运维

- The system shall 对关键多文档写操作使用事务和幂等保护，对所有列表分页，不执行无界读取。
- The system shall 对管理员和关键选手操作记录审计日志，日志不包含密码、访问令牌、完整请求头或原始隐私资料。
- The system shall 通过第 13 节权限、并发、发布、解析和端到端测试后才能宣称第一期完成。

## 3. 技术架构与目录边界

### 3.1 技术选择

- 小程序：现有原生 WXML / WXSS / CommonJS JavaScript，`wx.cloud`，应用启动只初始化一次。
- 管理端：新增 `admin/`，使用 npm + Vite + React + TypeScript；表格和表单可采用一套成熟组件库，实际依赖在 M1 安装前确认。路由默认 hash，除非部署时配置 SPA 回退。
- 云端：当前环境为 NoSQL 后端，不切换 PostgreSQL/MySQL。复杂读写、聚合 DTO 和权限校验通过 Event 云函数。
- 云函数：默认 Node.js 20.19 + CommonJS；若 ROFL 样本验证表明需要其他运行时或系统库，解析适配器可独立选择 Custom Image HTTP Function / CloudRun，必须先完成技术验证，不能默认上容器。
- 文件：原始 ROFL、解析 JSON、头像和队标放云存储，不打入云函数部署包。永久存储 file ID，不持久化临时下载 URL。

### 3.2 为什么客户端不直接读写业务集合

第一期所有业务集合默认 PRIVATE，客户端通过领域云函数取得 DTO。原因是公共名单与私有管理字段共存、跨集合聚合、不同身份体系及复杂发布过滤，不只是简单 CRUD。不得为了少写函数而把管理字段公开；后续若增加公共集合直连，必须单独做字段拆分、安全规则和性能评审。

### 3.3 建议结构

```text
app.js / app.json / app.wxss
pages/                         # 现有小程序页面
components/                    # 小程序通用展示组件
services/                      # wx.cloud.callFunction 封装与 DTO 适配
cloudfunctions/
  esportsPublic/               # 已公开内容只读聚合
  esportsPlayer/               # 当前微信用户自助操作
  esportsAdmin/                # Web 管理操作，内部按领域模块拆分
  esportsReplay/               # 上传完成、解析、审核、发布、弃权
admin/
  src/api/                     # SDK、会话、API 与错误处理
  src/modules/                 # dashboard/tournaments/rosters/matches/replays/players
  src/components/              # 管理端通用组件
  src/theme/                   # 临时设计 token
scripts/                       # 经批准的部署/检查脚本
docs/                          # 计划、解析字段对照、验收记录
```

实现时更新 `cloudfunctionRoot` 和小程序打包忽略项，避免 `admin/`、文档、脚本和云函数依赖进入小程序包。保留用户已有文件和删除状态，不恢复旧项目代码。

## 4. 身份、权限与会话

### 4.1 选手

- `esportsPlayer` 使用 `wx-server-sdk` 和 `cloud.DYNAMIC_CURRENT_ENV`。
- 每个受保护操作从 `cloud.getWXContext().OPENID` 获取身份，忽略客户端传入的 `playerId` / `_openid` 作为身份依据。
- 游客可调用 `esportsPublic`；没有玩家资料不视为错误。
- 小程序“登录”创建/启用应用内玩家资料，“退出登录”设置应用内 `loggedOutAt` 并回到游客视图。受保护写操作在退出状态拒绝；再次点击登录可启用。不得宣称这会注销微信 OPENID 或删除历史数据。

### 4.2 管理员

- 在写登录 UI 前查询并启用 `usernamePassword`，准备真实 Publishable Key；不开放自助注册，不需要匿名登录。
- 管理员账号通过管理工具创建，`esports_admins` 保存 `uid`、`status`、`role=admin`。首批账号由用户确认。
- Web 路由守卫使用 `auth.getSession()`，要求 `data.session` 且拒绝匿名会话；不得使用废弃 `getLoginState()` 或仅凭 `auth.getUser()`。
- `esportsAdmin` / `esportsReplay` 每次调用使用 Node SDK `auth.getUserInfo()` 取得调用者 `uid`，再查有效管理员记录。不得信任前端传入的 `uid` 或 `role`。
- 普通已登录用户不等于管理员；无权限返回 `FORBIDDEN`。

### 4.3 权限矩阵

| 操作 | 游客 | 选手 | 队长 | 管理员 |
| --- | --- | --- | --- | --- |
| 查看公开内容 | 允许 | 允许 | 允许 | 允许 |
| 修改自己的资料 | 拒绝 | 允许 | 允许 | 仅可审计修正，不冒充登录 |
| 报名/撤回自己 | 拒绝 | 允许，受状态限制 | 允许，受状态限制 | 代撤回，受冻结限制 |
| 创建战队 | 拒绝 | 允许，需有效报名 | 已有队则拒绝 | 可代建 |
| 邀请/移除/解散 | 拒绝 | 仅处理自己的邀请 | 仅自己未锁定战队 | 可管理并审计 |
| 建赛/分组/排赛 | 拒绝 | 拒绝 | 拒绝 | 允许 |
| 上传/解析/发布回放 | 拒绝 | 拒绝 | 拒绝 | 允许 |

## 5. 状态机与不变量

### 5.1 赛事

`stage = draft | signup | teaming | running | finished`

`visibility = hidden | visible`，`registrationEnabled` 独立保存。公开展示不等于允许报名。

报名可提交需同时满足：`stage=signup`、`registrationEnabled=true`、当前服务器时间在报名窗口内、赛事未结束、位置有名额。进入 `teaming` 后名单冻结；`running/finished` 禁止报名写操作。

### 5.2 报名

`status = active | withdrawn`。每名玩家每届只有一条报名文档，重复报名更新同一文档状态，历史通过审计/事件记录保留。所有计数变更与状态变更处于同一事务。

### 5.3 战队与邀请

战队：`forming | locked | disbanded`。分组或存在已发布对阵会进一步限制修改。

邀请：`pending | accepted | rejected | cancelled`。只有 `pending` 可接受/拒绝；操作必须幂等。队长也是成员，总人数上限 5。同一玩家每届最多一个有效成员关系。

### 5.4 对阵与对局

对阵：`scheduled | completed | void`，另有 `publishStatus = draft | published`。

对局：`draft | published | retracted`；来源 `replay | forfeit`。每场的 `gameNumber` 唯一且不超过 BO 上限。已分出系列赛胜负后不得继续发布额外局，除非走明确的纠错流程。

### 5.5 回放任务

`uploaded | queued | parsing | needs_review | failed`。发布状态只由对局文档维护，不在任务中重复保存 `published/retracted`。

失败可按原任务重试并增加 `attempts`；重复请求返回同一任务，不重复解析。相同文件哈希用于幂等和跨对阵重复检测。发布与撤回必须触发比分一致性更新。

## 6. 数据模型（NoSQL）

所有文档包含 `createdAt`、`updatedAt`、`schemaVersion`。时间戳统一使用 UTC 毫秒整数，API 使用带时区 ISO 8601；展示统一 `Asia/Shanghai`。ID 使用服务端生成或确定性键。下列字段为最低集合，不得省略权限和审计所需字段。

| 集合 | 关键字段 | 核心约束 |
| --- | --- | --- |
| `esports_players` | `_openid`, nickname, avatarFileId, gameName, gameTag, gameIdKey, primaryPosition, secondaryPosition, currentRank, highestRank, loggedOutAt | `_openid` 唯一；`gameIdKey` 唯一；公共 DTO 不返回 `_openid` |
| `esports_admins` | uid, displayName, role, status | uid 唯一；仅管理维护 |
| `esports_stages` | tournamentId, name, format, groupId, teamIds, advanceFromStageId, advanceTopN, bestOf, winPoints, matchDurationMin, breakMin, status | 支持单循环（2～10 队）和单败淘汰（2～32 队）；排名晋级来源必须是同届单循环，当前固定前二 |
| `esports_tournaments` | name, type, stage, visibility, registrationEnabled, registrationStartAt/EndAt, slots, allowSecondaryPosition, groupCount, internalGroupSize, rulesDraftSections, publishedRulesSections, rulesPublishedAt, scoringConfig, finishedAt | 类型对应配置必填；草稿与公开规则分离 |
| `esports_settings` | 单例 `_id=global`, pinnedTournamentId, updatedAt | 首页置顶赛事唯一来源 |
| `esports_announcements` | tournamentId, content, publishStatus, publishedAt, sortOrder | 公共只返回已发布 |
| `esports_registrations` | tournamentId, playerId, profileSnapshot, position, willingSubstitute, status, receiptNo, withdrawReason, withdrawnBy, submittedAt | `(tournamentId, playerId)` 唯一；撤回原因私有 |
| `esports_registration_counters` | tournamentId, positionCounts, version | 与报名同事务更新 |
| `esports_teams` | tournamentId, name, logoFileId, captainPlayerId, status, source, groupId, version | 队长必须是有效成员；每届队名唯一性按确认规则执行 |
| `esports_team_members` | tournamentId, teamId, playerId, position, status, joinedAt, removedAt | `(tournamentId, playerId)` 唯一文档；有效成员最多一队 |
| `esports_team_invitations` | tournamentId, teamId, inviterPlayerId, inviteePlayerId, position, status, respondedAt | 只有 pending 可处理 |
| `esports_groups` | tournamentId, name, createdAt | 团队以 `team.groupId` 为唯一分组来源；管理端按创建时间升序展示，旧 sortOrder 仅保留兼容 |
| `esports_matches` | tournamentId, stageId, groupId, roundNo, matchIndex, home/awayTeamId, home/awaySource, nextMatchId, nextSlot, bestOf, scheduledAt, estimatedDurationMin, status, publishStatus, homeScore, awayScore, scheduleVersion | 双方由战队、种子、前序胜者或循环赛排名解析；同队时间不可重叠；完成对阵由比分驱动晋级，排名晋级发布时复核来源完成状态和当前名次 |
| `esports_games` | matchId, gameNumber, sourceType, publishStatus, winnerTeamId, durationMs, teamStats, replayJobId, forfeitTeamId, forfeitReason, publishedAt | `(matchId, gameNumber)` 唯一；弃权无个人统计 |
| `esports_game_participants` | gameId, playerId, rawGameName, rawGameTag, mappingStatus, side, position, champion, items, kills, deaths, assists, cs, damage, gold | 原始统计不可手改；`playerId` 映射与原始字段分离 |
| `esports_replay_jobs` | tournamentId, matchId, gameNumber, fileId, fileHash, size, parserVersion, status, rawResultFileId, errorCode, errorMessage, attempts, uploaderUid | 原文件私有；重复任务幂等 |
| `esports_identity_claims` | gameIdKey, managedPlayerId, claimantPlayerId, counts, conflictSummary, status, requestReason, reviewReason, reviewedByUid, reviewedAt, version | 私有集合；代建用户认领申请、审核与冲突检查；重复申请和审核保持幂等 |
| `esports_audit_logs` | actorType, actorId, action, targetType, targetId, changedFields, safeDiff, requestId, createdAt | 只允许审计读取；禁止保存秘密 |

### 6.1 必备索引

实现前通过 MCP 创建集合并显式检查索引，不能假设插入会自动建集合。

- players：唯一 `_openid`、唯一 `gameIdKey`。
- admins：唯一 `uid`。
- tournaments：`visibility`、`updatedAt`；首页置顶只查 settings 单例的 `pinnedTournamentId`，不再使用 `visibility + stage + finishedAt` 做当前赛事回退。
- registrations：唯一 `tournamentId + playerId`；`tournamentId + status + position + submittedAt`；搜索字段索引。
- teams/members/invitations：按 tournament、team、player、status 的查询索引及上述唯一键。
- matches：`tournamentId + publishStatus + scheduledAt`、`tournamentId + groupId`、`stageId + roundNo + matchIndex`；stages：`tournamentId + createdAt`。
- games：唯一 `matchId + gameNumber`；`matchId + publishStatus + gameNumber`。
- participants：`gameId + side`、`playerId + gameId`。
- replay_jobs：状态与更新时间、文件哈希、对阵与局号索引。
- audit_logs：`targetType + targetId + createdAt`、`actorId + createdAt`。

搜索输入必须转义，优先完整 `gameIdKey` 或有索引的前缀搜索；默认分页 20，小程序最大 50，管理端最大 100。

## 7. 云函数 API 契约

### 7.1 统一约定

```text
成功：{ ok: true, data }
失败：{ ok: false, code, message, requestId }
```

`code` 至少包括：`UNAUTHENTICATED`、`FORBIDDEN`、`VALIDATION_ERROR`、`NOT_FOUND`、`CONFLICT`、`REGISTRATION_CLOSED`、`POSITION_FULL`、`DUPLICATE_GAME_ID`、`ALREADY_IN_TEAM`、`TEAM_LOCKED`、`REPLAY_NOT_READY`、`INVALID_STATE`。

列表统一 `{ items, nextCursor | nextOffset, total? }`。所有 action 使用白名单路由和输入校验，不做对象批量赋值。错误文案对用户友好，详细错误只写受控日志。

### 7.2 `esportsPublic`

`getHome`、`listTournaments`、`getTournamentDetail`、`getRules`、`listPublicRegistrations`、`listMatches`、`getMatchDetail`、`listTeams`、`getTeamDetail`、`listPlayers`、`getPlayerDetail`。

每个查询在服务端校验 tournament visibility 及子资源发布状态，只返回明确字段白名单。

### 7.3 `esportsPlayer`

`getMe`、`login`、`logout`、`updateMyProfile`、`submitRegistration`、`withdrawMyRegistration`、`createTeam`、`updateMyTeam`、`invitePlayer`、`respondInvitation`、`leaveTeam`、`removeMember`、`disbandTeam`、`listMyInvitations`、`listMyRegistrations`、`listMyMatches`。

客户端发送 `clientActionId` 用于关键写操作幂等；页面同时做防重复点击，但服务端幂等才是最终保障。

### 7.4 `esportsAdmin`

`getSessionInfo`、`getDashboard`、`listTournaments`、`getTournament`、`saveTournament`、`setPinnedTournament`、`setTournamentVisibility`、`getTournamentDeletionSummary`、`deleteTournament`、`setRegistrationState`、`saveRules`、`publishRules`、`listAnnouncements`、`saveAnnouncement`、`setAnnouncementPublishStatus`、`listRegistrations`、`withdrawRegistration`、`exportRegistrations`、`updatePlayer`、`listTeams`、`getTeam`、`saveTeam`、`lockTeam`、`assignGroup`、`listStages`、`previewStageSchedule`、`generateStageSchedule`、`getStageSchedule`、`publishStageRound`、`getStageStandings`、`listMatches`、`getMatch`、`saveMatch`、`publishMatch`、`rescheduleMatch`、`voidMatch`。

函数内部按 tournament/registration/team/match/player 模块拆分，不把所有逻辑堆进单个 handler。

### 7.5 `esportsReplay`

`createUpload`、`finalizeUpload`、`getParseStatus`、`saveParticipantMappings`、`publishGame`、`retractGame`、`markForfeit`。

上传前必须完成管理员鉴权并限制文件路径、大小和目标对阵。实际签名上传或函数中转方式按当前 CloudBase Storage 文档实现；存储默认私有，禁止为解决权限报错而开放公共写或“所有登录用户可写”。

## 8. ROFL 解析管线

1. 管理员选择 `matchId + gameNumber` 并申请上传。
2. 原文件写入 `esports-replays/{tournamentId}/{matchId}/{gameNumber}/{jobId}.rofl`。
3. 上传完成后服务端核对大小、SHA-256、目标状态和重复任务。
4. 创建解析任务，异步执行独立 parser adapter；禁止在 Web 页面同步等待大文件解析。
5. 解析器输出带版本的原始 JSON 到私有存储，并把标准化预览写入任务/对局草稿。
6. 自动用 `gameIdKey` 对应玩家；对不上者进入 `unmatched`，管理员逐条处理。
7. 发布前验证：文件与任务一致、双方/胜者有效、参与者全部有处理结论、数值字段类型合法、局号未冲突、文件未在其他对阵发布。
8. 在一个事务中发布对局、更新公开参与者记录和对阵局分；失败时不出现“公开一半”的状态。
9. 撤回、替换或弃权后重算局分、对阵完成状态、选手统计和小组积分。

M0 必须先验证真实样本：格式版本、解压/解码方式、字段覆盖率、100 MiB 文件内存与耗时、依赖部署体积、异常文件行为。字段对照表至少覆盖原需求中的胜者、时长、参赛人、英雄、装备、KDA、补刀、伤害、经济、地图资源。解析库未经验证不得写进正式依赖。

## 9. 临时 UI 设计规范（DESIGN SPECIFICATION）

```text
Scene: 小程序 = Read + Operate；Web 管理端 = Operate
Purpose: 让游客快速读懂赛程比分，让选手低错误率报名组队，让管理员稳定处理密集表格和审核任务。
Aesthetic Direction: Industrial/utilitarian（工具型、克制、信息优先），不是最终品牌视觉。
Palette: #F5F7FA background, #FFFFFF surface, #1F2937 text, #0F766E accent, #D9E0E7 border.
Typography: PingFang SC / Microsoft YaHei / Noto Sans SC；正文和辅助文字对比度 >= 4.5:1。
Layout: 4-based spacing scale（4/8/12/16/24/32）；小程序 16px 页面边距；Web 固定侧边栏 + 稳定内容区，桌面优先。
```

- 不使用紫色/蓝紫渐变，不使用 emoji 作为图标，不为临时 UI 添加装饰动画。
- 小程序使用五个文字 tab：首页、赛程、报名、选手、我的；战队入口在报名和我的。
- 小程序页面：首页、赛程列表、对阵详情、报名、规则、战队列表/详情/编辑、邀请、选手列表/详情、我的资料、我的报名、我的出场。
- Web 页面：登录、工作台、赛事列表/编辑、报名名单、战队分组、赛程、对阵回放审核、选手资料。
- 共用组件语义：PageHeader、StatusTag、FilterBar、DataList/Table、ScoreLine、TeamMembers、EmptyState、ErrorState、LoadingState、ConfirmDialog。
- 状态不能只用颜色表达，必须有文字；危险操作二次确认；提交中按钮禁用；长文本、长游戏 ID、空头像、缺失字段都有布局处理。
- 小程序主要触控目标至少 44px；管理端表格支持横向滚动，不散落无规则的新断点。
- 业务请求、领域状态和展示组件分离。后续客户 UI 确定后，只替换 token 与组件实现，不改 API 和状态机。

## 10. 安全、可靠性与性能约束

- 所有集合与存储桶默认 PRIVATE；函数内执行字段白名单和发布过滤。
- 不把 Publishable Key 当管理员凭证，不在源码中写 SecretId/SecretKey、API Key、登录私钥或固定管理员密码。
- 不返回或记录完整 headers、`process.env`、event/context、访问令牌；不回显 `x-cloudbase-context`。
- 报名名额、邀请接受、队员加入、对局发布/撤回必须使用事务。若当前 NoSQL 能力不能覆盖所需事务，停止并调整模型，不能用无保护的“先查再改”冒充。首页置顶只更新 settings 单例并记录审计，不改变其他业务数据。
- 所有关键写操作幂等；网络重试不得产生双报名、双队员、双邀请或双发布。
- ROFL 是不可信输入：限制原始大小、解压后大小、内存、执行时间和输出条数；不得执行其中内容。
- 文件缺失指标为 `null`，不是 0；原始解析结果不可变，映射和发布元数据另存。
- 管理员关键操作写审计；代撤回原因、无法关联备注等管理信息不得进入公共 DTO。
- 公共列表和导出均限流/分页；导出必须防止 spreadsheet formula injection。
- 测试使用单独的隐藏测试赛事，不污染或清除环境中其他项目数据。

## 11. 默认假设与待确认项

### 11.1 已采用的默认假设

- 同一时刻最多一届首页置顶赛事，由管理员设置；无置顶或置顶赛事未公开时不进行替代选择，其余公开赛事按阶段和更新时间排序。
- 允许副位置占席表示选手可选择自己的副位置报名，不做系统自动调剂。
- `willingSubstitute` 只是替补意愿标记，不自动入队。
- 管理端不开放注册，首版导出 CSV，不实现 XLSX。
- 头像/队标使用私有 file ID；原 ROFL 和解析 JSON 默认私有保留，不自动删除。
- 小程序退出是应用内退出，不是微信注销或数据删除。

### 11.2 对应模块前必须确认

- `DECISION-POINTS`：小组赛胜/负/平/弃权得分、同分排名顺序。在未确认前可展示局分，不得发布自创积分榜。
- `DECISION-ROFL`：真实样本、各客户端版本覆盖和必需字段缺口处理方式。
- `DECISION-RANKS`：段位、分区、未定级选项。
- `DECISION-INTERNAL`：内战直接生成对阵采用手动、固定顺序还是随机；默认只提供管理员手动确认。
- `DECISION-RETENTION`：原文件和解析结果保留周期。
- `DECISION-ADMINS`：首批管理员账号及维护人。

## 12. 可执行任务清单

### M0 需求与核心风险验证

- [ ] **T0.1 建立测试基线**（R12）
  - 检查当前环境、AppID、Nightly 预览能力、现有资源前缀冲突。
  - 创建隐藏测试赛事计划，禁止触碰无关集合/函数。
- [ ] **T0.2 验证 ROFL 样本并产出字段对照表**（R8、R9）
  - 验证真实文件与损坏/超限样本，记录版本、耗时、内存和错误。
  - 标记每项指标 `direct | derived | missing | unavailable`，附已知结果核对。
  - 决定 parser adapter 运行时及依赖，未完成前不得宣称回放功能可交付。
- [ ] **T0.3 关闭业务待确认项**（R3、R7、R8）
  - 记录积分、排名、段位、内战、保留周期和管理员账号决定。

### M1 地基、认证、工程骨架与公开薄切片

- [x] **T1.1 建立第一阶段五类集合、索引、默认私有权限**（R1、R3、R12）
  - 只创建 admins、tournaments、announcements、settings、audit_logs，再写访问代码。
- [x] **T1.2 准备 Web Auth 与唯一管理员**（R1、R12）
  - 查询 provider、准备 Publishable Key、创建 `esports_admin` 及 `esports_admins`。
  - 验证普通用户和匿名用户不能执行管理 action。
- [x] **T1.3 建立 `esportsAdmin`、`esportsPublic` 两个函数及统一契约**（R1、R3、R12）
  - 完成 action 白名单、错误模型、审计、分页、幂等和服务端身份检查。
- [x] **T1.4 完成赛事公开最小闭环**（R1、R3、R11）
  - 管理端实现真实登录、赛事列表/编辑、首页置顶、公开开关、规则与公告发布。
  - 小程序实现真实公开首页、赛事详情/规则和五个入口；未开放入口明确标识。
  - 验收：小程序模拟器实际渲染；Web 浏览器实际建赛和公开，无 console 错误。

### M2 赛事与选手资料

- [ ] **T2.1 实现赛事 CRUD、首页置顶、公开/报名状态和管理工作台**（R3）
- [ ] **T2.2 实现公告与规则分段发布**（R1、R3）
- [ ] **T2.3 实现玩家资料、唯一游戏 ID 和应用内登录/退出**（R2）
- [ ] **T2.4 实现首页、赛事切换、规则和公开空状态**（R1、R3、R11）
  - 验收：草稿/下架不可见，重复游戏 ID 失败，历史快照不变。

### M3 报名与选手组队

- [ ] **T3.1 实现事务报名、回执、撤回和名额计数**（R4）
- [ ] **T3.2 实现公开名单筛选/搜索和管理名单/代撤回**（R4、R10）
- [ ] **T3.3 实现建队、邀请、响应、普通成员退出、移除与解散**（R5）
- [ ] **T3.4 实现报名页、我的报名、战队和邀请页面**（R4、R5、R11）
  - 验收：并发最后名额、双人同时接受不同队邀请、第六人、重复点击均不产生脏数据。

### M4 管理阵容、分组与赛程

- [ ] **T4.1 实现管理员代建/调整/锁定/解散及审计**（R6）
- [ ] **T4.2 实现杯赛/内战分组和已确认积分配置**（R6、R7）
- [ ] **T4.3 实现对阵草稿、发布、作废和公共赛程**（R7）
- [ ] **T4.4 实现管理端战队分组与赛程页面、小程序战队页**（R6、R7、R11）
  - 验收：未满员战队无法发布对阵，锁定后小程序修改被拒绝，作废对阵公共不可见。

### M5 回放、发布与统计

- [ ] **T5.1 实现管理员受限上传与解析任务**（R8）
- [ ] **T5.2 接入已验证 parser adapter 和不可变原始结果**（R8、R9）
- [ ] **T5.3 实现解析预览、参与者映射和异常处理**（R8）
- [ ] **T5.4 实现发布、撤回、替换、弃权和事务比分重算**（R7、R8）
- [ ] **T5.5 实现对阵详情、选手统计、我的出场、小组积分**（R9）
  - 验收：真实回放字段与已知结果一致；撤回后所有公共统计同步；弃权无个人出场。

### M6 收尾与交付

- [ ] **T6.1 完成 CSV 导出和选手资料修正**（R10）
- [ ] **T6.2 完成第 13 节完整测试矩阵并修复阻断问题**（R12）
- [ ] **T6.3 部署函数和管理端，验证真实公开链路**（R1～R12）
  - 首次 Web 部署使用 `manageApps(deployApp)`；按路由策略配置 SPA 回退。
  - 验证存储权限、函数日志、公开 DTO、小程序体验版和 Web 管理端。
- [ ] **T6.4 交付环境、账号、解析版本、已知限制和回滚说明**（R12）
  - 不交付秘密明文；说明未验证项和后续 UI 替换入口。

## 13. 必过测试矩阵

### 13.1 权限与公开性

- 游客只能看到公开数据；草稿、撤回、作废、下架分别验证。
- 普通 Web 用户、匿名会话、伪造 uid/role 均不能执行管理员 action。
- 玩家不能改他人资料、代他人响应邀请、越过队长权限或修改锁定战队。
- 公共响应扫描确认无 `_openid`、uid、管理原因、内部错误和私有存储路径。

### 13.2 并发与幂等

- 两个请求争最后一个位置，只能成功一个；撤回后另一请求可成功。
- 两个队同时邀请同一玩家并同时接受，只能一个成员关系有效。
- 第六名成员、重复接受、重复撤回、重复发布、重复上传完成通知均保持幂等。
- 首页置顶并发切换后 settings 单例始终只有一个有效 `pinnedTournamentId`，且该字段只影响首页排序。

### 13.3 发布与统计

- BO1/BO3/BO5 局分与完成状态正确；未发布和撤回局不计分。
- 发布 → 撤回 → 重新发布不重复累计；对阵作废后公共统计按确认口径处理。
- 弃权局只影响局分/积分，不增加玩家出场、KDA。
- 历史阵容和资料快照不随之后资料/成员修改而改变。

### 13.4 文件与异常

- 真实 ROFL、损坏文件、空文件、伪扩展名、超过 100 MiB、版本不支持、解析超时、重复哈希分别验证。
- 未映射参与者不能无提示发布；缺失字段为 null；原始数值不可通过映射接口修改。
- 头像/队标和 ROFL 均不可公开列举或未授权上传。

### 13.5 UI 与端到端

- 小程序必须用微信开发者工具实际渲染并操作黄金路径，不能只用编译 ZIP 作为验收。
- Web 必须用浏览器实际执行登录、建赛、报名管理、排赛、上传审核、发布和撤回。
- 验证加载/空/错误/重试、长文本、北京时间边界、按钮防重复、危险确认和无 console error。
- 完整执行用户版第 3 节 M6 的九步真实场景。

## 14. Definition of Done

只有同时满足以下条件才可把任务标记完成：

- 对应需求编号和任务编号已完成，无未说明的范围缩减。
- 云端资源先于客户端代码准备，权限和索引经过真实请求验证。
- 语法/类型、lint、构建和已有测试通过；没有用 `any`、空 catch、跳过的失败测试掩盖问题。
- 小程序和 Web 的真实交互验收通过，或明确列出无法执行的验证及原因。
- 关键事务、权限、发布过滤、幂等和异常路径有验证证据。
- 未修改无关旧资源，未泄露秘密，未伪造回放字段或比分。
- `cloudbase-code-review` 已完成，发现的问题已修复或明确记录为未解决。
- 文档、实际状态机、API 和页面行为一致。

## 第一阶段验收记录（2026-12-02）

- 管理端版本 `community-esports-admin-002` 已部署并通过线上登录及赛事列表验收：`https://community-esports-admin-cloud1-d9geumc61a10a9703.webapps.tcloudbase.com`。
- `esportsAdmin`、`esportsPublic` 均为 Active；手工部署运行时为 Node.js 16.13，超时已调整为 20/10 秒。后续新函数仍优先采用受支持的新运行时。
- 已通过：真实管理员登录、普通用户 `FORBIDDEN`、赛事创建与幂等、隐藏隔离、规则草稿/发布、公告草稿/发布/撤回、当前赛事、下架、最近结束赛事回退、公共空状态和审计记录。
- 小程序已实际验收公开首页、赛事详情/规则、未开放入口和全部下架后的空状态；最新编译为 44 个文件。
- 验收赛事 `tour_19ac10733a58a214badb7e8e656b6735` 与 `tour_68ddb8d5f07d910ae773f9333859cf86` 均保留为 hidden；公共首页当前为空。
- 非阻断后续项：CloudBase Web SDK 主包约 928 kB 的构建告警；`@cloudbase/node-sdk@4.2.1` 当前 Axios 依赖树存在安全公告，后续升级需先做兼容验证，禁止强制降级；手工部署的 Node.js 16 运行时需规划升级。

## 第二阶段已确认规则（2026-12-02）

- 游戏 ID 输入使用正则 `^[\u4e00-\u9fa5a-zA-Z0-9+]{3,16}#[a-zA-Z0-9]{3,5}$`；原始展示值保留，唯一键对游戏名和编号做 trim、NFKC 和小写规范化。
- 2026-12-11 放宽：游戏名允许 `+`（英雄联盟新 ID 规则已支持，例如 `击+飞#13191`）。改动点：`esportsAdmin/lib/players.js`、`esportsAdmin/lib/registrations.js`、`esportsPlayer/lib/profile.js`、`esportsPublic/index.js`、`esportsPublic/lib/stats.js` 五处校验同步更新，小程序 `pages/settings/settings.wxml` 提示文案同步更新；检索仍按 `gameIdKey` 精确匹配，不使用正则查询，`+` 不影响检索。
- 段位结构化存储：Iron/Bronze/Silver/Gold/Platinum/Emerald/Diamond 使用 IV、III、II、I；Master/Grandmaster/Challenger 只保存 LP，不设置小级。允许暂不设置段位。
- 副位置由选手主动选择，不自动调剂；`willingSubstitute` 仅为意愿标记。
- 第二阶段第一迭代只实现选手资料、游戏 ID 唯一绑定、事务报名/撤回、公开名单、管理名单和代撤回，不提前实现战队。
- 可选游戏 ID 不依赖可空唯一索引，使用 `esports_game_identities` 独立所有权记录，避免多个未绑定用户冲突。

## 第二阶段第一迭代验收记录（2026-12-02）

### 部署与本轮修复

- `esportsPlayer`、`esportsAdmin` 均通过微信开发者工具官方部署能力完成更新，云端状态为 `Active`，运行时保持 Node.js 16.13；未改变集合、索引、函数安全规则或公开 DTO。
- 修复事务异常覆盖业务错误的问题：`esportsPlayer/lib/shared.js` 与 `esportsAdmin/lib/shared.js` 新增 `rollbackTransaction`，回滚异常只记录诊断日志，不再覆盖原始业务错误；选手资料、选手报名/撤回和管理代撤回均使用该辅助函数。
- `esportsPlayer/lib/profile.js` 同时识别 `E11000 duplicate key`，覆盖所有权预检与唯一索引竞争两种重复游戏 ID 路径，统一返回 `DUPLICATE_GAME_ID`。
- 5 个修改文件及 2 个函数入口均通过 `node --check`。管理端前端未修改，无需重新构建 `community-esports-admin-003`。

### 真实操作与数据证据

- 选手点击“保存资料”成功，玩家 `updatedAt` 更新且生成 `updateMyProfile` 审计记录；不再只是管理工具写入测试资料。
- 真实改绑 `验收玩家A#1234` → `验收玩家C#4321` → `验收玩家A#1234` 均成功；每次只保留当前游戏 ID 的一条所有权记录，旧所有权被释放，历史报名快照仍保留原游戏 ID。
- 使用另一测试所有者占用 `冲突玩家B#5678`，小程序明确提示“该游戏 ID 已绑定其他微信账号”，函数返回 `DUPLICATE_GAME_ID`，本人资料和 `updatedAt` 不变。临时所有权记录已删除。
- 真实提交上路报名成功，回执 `RMX686WX5F7D1F9`；同一玩家只有一份报名文档，公开名单显示该选手且不含 OPENID、内部玩家 ID 或撤回原因，上路计数从 0 增至 1。
- 原生“撤回报名”确认弹窗已实际显示并由用户点击确认；报名状态变为 `withdrawn`，`withdrawnBy` 为当前玩家，上路计数从 1 释放为 0，公开名单清空。
- 临时占用上路后，当前玩家再次报名返回 `POSITION_FULL`，本人撤回记录不变且没有新增报名。临时占用记录已删除，计数恢复为 0。
- 管理名单和代撤回已在本次迭代中单独验证；本轮管理函数更新后，未登录调用仍返回 `UNAUTHENTICATED`，函数入口和权限守卫正常。
- 最终只保留玩家本人的撤回记录和正确的游戏 ID 所有权；`esports_registration_counters` 五个位置均为 0、版本为 6，公开报名名单为空。`第二阶段报名验收赛` 保持当前公开赛事和报名开放状态，便于后续人工预览。

### 审查、工具限制与未覆盖项

- 已按 `cloudbase-code-review` 做人工审查：未发现新增的凭证/请求头/事件上下文回显、空 `catch`、公共名单私有字段泄漏或绕过管理员守卫；原始 `transaction.rollback` 只保留在两个辅助函数内。当前本地插件未提供自动 lint 脚本，因此未运行该可选检查。
- 微信自动化通过禁用 Git Bash 参数路径转换恢复；测试截图曾触发热重载，已删除全部本轮截图和临时 ZIP。未使用 wx API mock；临时测试夹具均已注明并清理。
- **真实两个微信账号同时争抢最后一个名额未覆盖。** 当前通过的是“已有占用时拒绝后来报名”和计数一致性，不等同于真实并发验收；后续需准备第二个测试身份，同时发起最后名额请求，确认只有一个成功且计数不超上限。
- 连续双击/同请求并发的自动化压力场景未单独覆盖；单人单赛事确定性 ID、活动报名幂等分支和按钮 `submitting` 防重复已做代码审查，但不能替代真实并发证据。
- 本记录只覆盖第二阶段第一迭代，不代表 T2/T3 全部任务完成；战队、邀请、分组、赛程和 ROFL 仍未开始。

## 阶段交付沟通要求（用户确认）

- 每次完成阶段开发后，必须同时提供：用户最终验收流程、当时开发进度、下一阶段开发计划；不能只汇报“已完成”。
- 验收流程应按操作顺序列出入口、前置数据、具体步骤和可观察的预期结果；涉及测试数据时给出恢复方法，不在文档或汇报中复述密码、令牌等秘密。
- 进度汇报必须对照 M0～M6 与适用任务编号，区分已完成、进行中、未开始和未覆盖项，不得用部分验收替代整阶段验收。
- 下一阶段计划需说明目标、主要任务、依赖和验收重点，保持已批准的阶段顺序，不擅自提前实现后续功能。
- 明确区分“Agent 已实测通过”与“用户最终验收通过”；存在未验证项时如实列出，不宣称整阶段或整个系统完成。

## M3 后半段实施约定（2026-12-03）

- 第二阶段第一迭代已由用户确认真人验收完成。两项未执行的报名测试统一登记在项目根目录 `待验收问题.md`，在补测前不得写成已通过，也不得以本阶段战队验收替代。
- 新增且仅新增 `esports_teams`、`esports_team_members`、`esports_team_invitations` 三个集合，均为 PRIVATE；每届队名规范化唯一、每届玩家成员文档唯一、每队每被邀请人邀请文档唯一，并建立对应查询索引。
- 队名实施假设：`trim + NFKC + 小写` 生成 `nameKey`，存续战队（forming/locked）每届唯一；解散保留原始展示队名，但将 `nameKey` 改为带战队 ID 的释放值，允许之后复用队名。
- 建队要求客户端生成 `clientActionId`，服务端确定性生成战队 ID；成员按 `(tournamentId, playerId)` 确定性生成文档 ID，退出/移除后重新加入复用原文档。邀请按 `(tournamentId, teamId, inviteePlayerId)` 确定性生成文档 ID，拒绝/取消后允许重新邀请。
- 队长使用完整游戏 ID 邀请本届有效报名选手，指定有效位置；接受邀请时才在事务中创建/恢复成员关系。拒绝不创建成员，取消不删除历史。
- 本阶段只做玩家自助组队、公开战队列表/详情和我的邀请；管理代建、锁定、分组、赛程及 ROFL 仍属于后续阶段。
- 页面沿用已批准的 Industrial/utilitarian 临时 UI，新增战队列表、战队详情/管理、我的邀请，不增加第六个 tab，不引入 UI 组件库。

## M3 后半段第一迭代验收记录（2026-12-03）

### 已实施与验证

- `esportsPlayer`、`esportsPublic` 已部署新增战队能力。`esports_teams`、`esports_team_members`、`esports_team_invitations` 均为 PRIVATE，唯一键和查询索引已实际核对。
- 真实微信选手完成建队和改名：队长成员关系、报名位置、成员数和战队版本正确；没有修改该选手原有昵称、游戏 ID、报名或赛事配置。
- 队长邀请与邀请管理已实测：完整游戏 ID 查找有效报名、重复邀请只有一个待处理文档、取消邀请不创建成员、取消后允许重新邀请、移除成员后人数与版本同步、解散时移除成员并取消待处理邀请、解散队名释放且公开列表不再显示。
- 被邀请人路径已实测：拒绝不创建成员；接受后创建有效成员；顺序接受另一战队邀请返回 `ALREADY_IN_TEAM` 且不改变原成员关系；普通成员退出后状态变为 `removed`。
- 人数与状态限制已实测：第六人返回 `TEAM_FULL`；锁定或已分组均返回 `TEAM_LOCKED`；失败路径没有新增成员。
- 非成员视角公开详情不含内部玩家 ID、OPENID、分组内部信息或撤回原因。报名页和我的页面均有战队/邀请入口，游客只读公开信息。
- 页面视觉检查修正了邀请按钮小屏溢出问题，复查后无裁切；长游戏 ID、队长标识和人数层级可读。小程序编译通过，共 71 个文件。
- 修改后的云函数与小程序 JavaScript 均通过 `node --check`；已按 `cloudbase-code-review` 做人工检查，未发现凭证/事件上下文回显、空 `catch`、公开私有字段泄漏或用前端隐藏按钮代替服务端鉴权。当前本地插件未提供自动 lint 脚本，因此未运行该可选检查。

### 清理与未覆盖项

- 所有 M3 测试战队、成员、邀请和临时玩家/报名/所有权夹具均已删除，临时截图和编译 ZIP 已清理，审计日志保留用于追踪。
- 三个战队集合最终为空，便于用户从零开始最终验收。真实选手的有效报名仍为中路，报名计数为 `mid=1`、其余位置为 0、版本为 7；真实选手资料和游戏 ID 所有权保持不变。
- **真实同时请求与压力测试仍未执行**：根目录 `待验收问题.md` 现有 `PENDING-REG-001`、`PENDING-REG-002`、`PENDING-TEAM-001`、`PENDING-TEAM-002` 四项，分别覆盖最后名额双账号竞争、连续点击/重复请求、同时接受不同战队邀请、组队写操作并发与重试。
- 顺序拒绝第二份邀请、重复邀请幂等及各项业务错误不能替代真实并发证据。本记录只表示 T3.3/T3.4 的功能实现和第一迭代验收完成，**不表示 M3 整体验收完成**；管理代建、锁定、分组、赛程和 ROFL 未开始。

## 用户组队验收夹具（2026-12-03，待用户验收后清理）

- 本夹具只用于用户手工验收接受/拒绝邀请、第二队限制、退出及队长邀请/取消，**不代表用户验收或并发测试已经完成**。
- `验收队员X#8100`（`m3u_player_x`）具有有效上路报名且未加入战队，供当前用户创建战队后邀请。
- `验收邀请队A`（`m3u_team_a`）和 `验收邀请队B`（`m3u_team_b`）各有 1 名临时队长，并分别通过 `m3u_invite_a`、`m3u_invite_b` 向当前真实选手发出待处理邀请；A 为中路，B 为下路。
- 准备完成时已核对：当前真实选手没有有效战队成员关系，邀请页实际显示 A、B 两份邀请；报名计数为 top/jungle/support=1、mid=1、bot=0、版本 10。
- 清理时必须删除所有 `m3u_` 前缀的玩家、报名、游戏 ID 所有权、战队、成员和邀请文档；成员文档还包括 `member_64260157ac60885b8509938b2803d4dd`、`member_01f31e31d215d8d3fe4ad3f92af3dc3d`。若当前用户接受邀请，还需删除其新成员文档 `member_55d52db42f98382612b3476291100d39`。
- 用户自建战队应先由用户解散。清理后将报名计数恢复为 top/jungle/support=0、mid=1、bot=0、版本 7、`updatedAt=1796227028017`，不得修改真实玩家 `player_8e4fc2294a984559a491ea23368589e9` 的资料、有效报名或 `gid_8d53b2ff58461dc67d2622f79a63f7e5`。

## M3 用户最终验收记录（2026-12-03）

- 用户已确认“组队验收完成”。云端实际状态显示：A 邀请已接受，随后用户退出 A 队；B 邀请已拒绝；X 的邀请已取消；用户创建的 `最终验收战队A` 和 `Leo战队` 均已解散。
- 上述记录只陈述实际结果，不把拒绝 B 的时间顺序冒充为真实并发第二队测试。`待验收问题.md` 中四项并发/压力测试仍为未执行。
- 已删除全部 `m3u_` 夹具、相关邀请、成员关系以及用户创建的两支验收战队，三个战队集合均为空；审计日志保留。
- 报名计数已恢复为 top/jungle/support=0、mid=1、bot=0、版本 7、`updatedAt=1796227028017`。真实玩家资料、有效报名和游戏 ID 所有权未修改，其他非夹具新建玩家记录也未删除。
- 至此，M3 后半段功能实现和用户最终验收均已完成，但 M3 整体仍待根目录所列真实并发与压力测试。下一阶段为 M4 管理阵容、分组与赛程。

## M4 实施约定（2026-12-03）

- 新增 `esports_groups`、`esports_matches` 两个 PRIVATE 集合及查询索引；不使用其他项目集合。对阵只保存轮次、分组、双方、BO、时间、发布/作废状态和局分缓存，不录入正常比赛比分或 ROFL 字段。
- 管理代建与调整战队要求所有成员具有本届有效报名，队长必须在成员列表中，最多 5 人且一届一人一队。锁定/解锁、解散、调整分组和阵容均写管理员审计。
- 已发布且未作废对阵关联的战队不能直接调整、解锁、解散或改组，必须先作废相关对阵，避免公开赛程与阵容不一致。
- 对阵草稿只校验同届不同队及分组关系；发布时重新校验双方 `locked`、分组一致和各有 5 名有效成员。作废保留记录但公共赛程排除。
- 管理端新增“战队与分组”“赛程管理”，小程序新增公共赛程与对阵详情；公开 DTO 不返回作废原因、管理员 UID、内部玩家 ID 或 OPENID。
- 小组赛胜/负/平/弃权得分与同分排名规则仍未确认，本阶段不生成积分榜。ROFL、对局上传解析和统计不属于 M4。
- M3 根目录 `待验收问题.md` 中四项并发/压力测试继续保留，不能因 M4 功能推进而标为通过。


## M4 Agent 实测记录（2026-12-03）

### 实现、部署与修复

- 管理端已实现代建/编辑、队长和位置、锁定/解锁、解散、分组，以及对阵草稿、发布、作废；小程序已实现公共赛程和双方阵容详情。本阶段未录入正常比赛比分、接入 ROFL 或生成积分榜。
- `esportsAdmin` 的 M4 能力和重复解散显式回滚修复均已部署；最后一次 `lib/teams.js` 增量部署经用户原生确认后返回 success，云端函数状态为 Active。`esportsPublic` 的公共赛程能力已部署。
- 正式管理端版本 `community-esports-admin-007` 构建成功，构建前已校验 CloudBase 配置与目标环境匹配。线上已验证可显示登录页；当前浏览器没有该线上会话的管理员登录态，线上登录后的操作待用户最终验收。
- 排赛时间改为明确按北京时间输入，复用 `toBeijingInput` / `beijingInputToIso`；主队、客队下拉补齐 `showSearch`。管理端 lint、TypeScript 和生产构建通过，既有 CloudBase SDK 约 928 kB 的体积告警仍存在。
- 管理代建/编辑使用顺序事务查询，避免事务内 `db.command.neq` 和并行查询问题。代码审查另补齐“已解散战队再次解散”时的事务回滚；该分支已通过带状态断言的本地运行时验证，不等同于真实并发测试。

### 真实业务与小程序验证

- 独立测试赛事 `tour_m4_acceptance` 中，真实页面代建 A、B 两支五人战队并锁定、分配到 A 组；把 A 队成员重复加入 B 队返回 `ALREADY_IN_TEAM`，原阵容未变。
- A 对 B 的 BO1 草稿按北京时间 `2026-12-10 20:00` 保存并发布成功。模拟器实际显示赛事、轮次、分组、双方、赛制和时间；点击详情链路经项目窗口重新载入后正常展示双方各 5 名成员。
- 新页面首次热加载曾出现 `match.wxml not found`，静态编译和云端接口均正常；只关闭并重新打开当前小程序项目窗口后，页面和点击跳转恢复，不需要修改 AppID。
- 代建只有 1 人且未锁定的 C 队，再创建 C 对 A 草稿；发布返回 `INVALID_STATE`，提示双方都必须先锁定阵容，云端保持草稿。主客队搜索未启用导致的同队输入被校验拒绝，没有生成 C/C 脏数据；修复搜索后 C/A 草稿正确保存。
- C/A 草稿存在时，小程序公共赛程仍只显示已发布的 A/B。已发布 A/B 时解锁 B 返回 `INVALID_STATE`，B 保持锁定且版本不变。
- 填写作废原因后，A/B 保留管理端“已作废”和原因；小程序公共列表变为空，旧详情返回“对阵不存在或尚未发布”，不再返回成员。公共 DTO 实测不含 OPENID、管理员 UID、内部玩家 ID 或作废原因。
- 作废 A/B 后再次解锁 B 成功，状态从 locked 变为 forming，版本从 3 增至 4，证明取消发布约束后的恢复路径可用。
- 小程序最新源码编译通过，共 76 个文件；新增/修改的相关云函数与小程序 JavaScript 均通过 `node --check`。已按 `cloudbase-code-review` 做人工语义检查；本地没有随包提供可执行的 CloudBase lint 脚本，未运行该可选检查。微信 console 采集命令受本机路径执行错误影响，未形成完整 console 无错误证明，已用页面数据、截图和云函数日志核对本轮流程。

### 清理与仍未完成项

- 上述 Agent 测试的 2 场对阵、3 支战队、11 份成员关系、11 份报名、11 名玩家、1 个分组、计数器和测试赛事均已删除；审计日志保留。临时截图、函数包、管理端包和编译 ZIP 已删除。
- 当前赛事已恢复为 LKL（`tour_19ac10733a58a214badb7e8e656b6735`），小程序已重新读取并显示 LKL。LKL 报名计数保持 top/jungle/bot/support=0、mid=1、version=7，真实玩家资料和有效报名未修改。
- 根目录 `待验收问题.md` 的四项真实并发/压力测试仍未执行，不得写成通过。M3 用户功能验收已完成，但整体验收仍受这些项目约束。
- 本记录表示 M4 已实现能力和 Agent 主流程实测完成，**不表示用户最终验收已完成**。小组赛胜/负/平/弃权得分、同分排名和保留规则仍未确认；T4.2 的积分配置和积分榜不在本轮已交付范围内。

## M4 用户验收夹具（2026-12-03，待用户验收后清理）

- 为方便用户从零验收管理代建、锁定、分组和排赛，另准备独立夹具赛事 `tour_m4_user_acceptance`，名称为 `M4用户验收赛`，visible、teaming、报名开关关闭。它不是真实赛事，不含比赛结果或 ROFL 数据。
- 测试玩家为 `m4u_player_01`～`m4u_player_11`，游戏 ID 为 `M4U选手01#2001`～`M4U选手11#2011`；11 人均有该赛事有效报名，报名 ID 按 `reg_ + sha256(tournamentId + ':' + playerId)` 前 32 位生成。
- 位置依次为：01 上路、02 打野、03 中路、04 下路、05 辅助；06～10 按同顺序循环；11 上路。计数器为 top=3、jungle=2、mid=2、bot=2、support=2，version=1。夹具准备不创建游戏 ID 所有权记录。
- 准备完成时未创建任何测试战队、成员、分组或对阵；当前赛事仍为 LKL。用户需要在管理端选择 `M4用户验收赛`，自行完成建队与后续验收。
- 用户验收结束后，先恢复 LKL 当前赛事，再删除该 tournamentId 下的战队、成员、邀请、分组、对阵、报名、计数器和赛事，以及全部 `m4u_player_` 玩家；审计日志保留，不删除真实玩家、真实报名或 LKL 数据。


## M5 Agent 实测记录（2026-12-03）

### 实现、修复与部署

- 回放适配器升级为 `rofl2-fzstd-0.1.1-adapter3`：目标样本没有 `TURRET_KILLS` 时读取 `TURRET_TAKEDOWNS`，不将真实防御塔数据错误保留为 null；压缩帧上限调整为 30000，保留单帧、累计解压和文件大小限制。
- 相同文件只有历史任务的 `parserVersion` 与当前适配器一致时才复用旧解析结果；新版本仍重新解析并保留已审核映射。普通解析重试也不会用自动匹配覆盖已有映射。时长展示与原 Demo 一致，对毫秒做四舍五入，原始 `durationMs=1532567` 不变。
- `esportsReplay` 已通过微信开发者工具完整部署成功，9 个文件、包体 25.4 KB；Event 函数保持 Node.js 16.13、60 秒、256 MiB。未改变运行时或新增公网入口。
- 正式管理端最终版本为 `community-esports-admin-011`，buildId `2616092895`，云端 SUCCESS 且已实际渲染并操作回放页面。010 曾因新 shell 未继承 CloudBase 前端构建变量而出现空白；011 使用现有公开配置重新构建后已恢复，不将 010 记为可用版本。
- 管理端 ESLint、TypeScript 和生产构建通过；本轮函数及小程序修改文件通过 `node --check`。CloudBase Web SDK 主包约 928 kB 的既有体积告警仍存在。
- 已按 `cloudbase-code-review` 做人工语义检查：Web 守卫使用 `getSession()` 并排除匿名会话；未发现新增的凭证、完整请求头、事件上下文或环境变量回显。未额外生成可选 lint 脚本。

### 真实 ROFL 与状态变更证据

- 使用同一份真实 ROFL：15,452,140 字节，SHA-256 `6cc619b5d79cf2cea8387bc85bd9ede47836de72384b64e9245fc65d33ee62be`，10 名参与者、79 帧、解压 38,873,113 字节；adapter2 本地与云端均解析成功。
- 新任务 `job_6f359458dd99dfcee3f1a7364f64c404` 的 attempts=1，原始 JSON 已私有保存；审核页实际显示 10 名参与者和全部旧映射，无需重新手工映射。
- 同局替换发布后对局版本 1→2，比分保持 A 0:1 B。小程序公共详情只显示一局和当前 10 名参与者，防御塔主队 1、客队 20；选手列表仍为每人 1 场，没有因历史参与者翻倍。
- 第一次撤回后版本为 3，云端比分 0:0，公共对阵详情 games=[]，11 名报名选手统计均为 0 场且指标为 null/“—”。重新发布同一 adapter2 任务后版本为 4，比分恢复 0:1；选手 07 仍为 1 场、8/1/7、14209 伤害、11764 金币、14 补刀。
- 第二次撤回后版本为 5；随后登记主队 A 弃权，版本为 6，B 获胜、系列赛 0:1。公共详情显示“弃权”、时长“—”、参与者为空，选手 07 为 0 场且无 KDA。
- 公共赛程实际显示进行中及 0:1。当前真实微信账号未映射到测试选手，“我的出场”仅验证空数组、无接口错误；非空本人出场不能据此宣称已验证。
- 本轮顺序操作和重复发布保护不能替代真实并发/压力测试。

### 清理、保留与边界

- 当前赛事已恢复 LKL（`tour_19ac10733a58a214badb7e8e656b6735`），小程序首页已实际读取 LKL。
- 仅删除本轮 M5 临时业务数据，共 36 条：1 场对阵、1 条对局、2 个任务、20 条历史参与者、10 条成员关系、2 支战队。删除后各项查询均为 0。
- M4U 的 11 条有效报名和 `top=3/jungle=2/mid=2/bot=2/support=2/version=1` 计数器保留；其用户最终验收仍未明确完成。审计日志保留，当前对局 ID 可查到 6 条相关审计。
- 私有存储目录仍保留 2 份原 ROFL 和 3 份原始解析 JSON，共 5 个文件；未自动删除。存储自定义规则此前读回仍为 PRIVATE，未将其写成已生效；正式管理端上传不依赖该自定义规则。
- 本轮临时管理端 ZIP、编译 ZIP 和 M5 夹具 JSON 已删除。本地 `127.0.0.1:5174` 安全域名添加受套餐限制，正式管理端上传已真实成功；不以此宣称本地浏览器直传可用。
- 函数当前为 256 MiB，尚未用接近 100 MiB 的真实 ROFL 验证云端解析能力；已登记 `PENDING-M5-001`。真实账号非空“我的出场”登记为 `PENDING-M5-002`。原四项真实并发/压力测试仍未执行。
- 积分和同分排名规则仍未确认，未生成积分榜。本记录表示 M5 已实施能力和 Agent 主流程实测完成，**不表示用户最终验收已完成，也不表示整个系统已完成**。


## M6 第一轮实现与部署记录（2026-12-03）

- T6.1 已实现 `exportRegistrations`、`getPlayer`、`updatePlayer` 及管理端入口。导出复用状态/位置/游戏 ID 筛选，包含 UTF-8 BOM、CRLF、公式注入防护、1000 条硬上限和导出审计；有效报名不包含撤回原因，撤回名单使用独立管理列。
- 资料修正支持游戏 ID、主副位置、当前/历史最高段位，使用既有所有权集合、唯一索引和事务；不修改昵称或历史报名/阵容/出场快照，不提供代替选手登录。旧所有权缺失时允许修正，发现他人占用时拒绝并回滚。
- 自动检查发现并修正了审计 before 快照可能被后续更新污染的问题；当前在写操作前固定 before 数据。共享 `audit` 增加可选 `safeDiff`，既有调用方不变。
- 本地检查覆盖 BOM/转义/公式注入、筛选与文件名、1001 条失败且无成功审计、资料规则、所有权一致、成功事务、重复冲突回滚、旧记录兼容、历史快照与审计前后值。相关 JavaScript `node --check`、管理端 TypeScript、ESLint 和生产构建通过。
- `esportsAdmin` 完整部署成功，10 个文件、27.8 KB，云端 Active；入口白名单已读回确认包含三个新 action。管理端 `community-esports-admin-012`（buildId `2616132406`）SUCCESS，生产构建不含缺失 CloudBase 配置异常。
- 交付底稿为 `docs/赛事系统-交付说明.md`。T6.1 人工验收、用户版九步真实场景和首页置顶并发切换分别登记为 `PENDING-M6-001`～`PENDING-M6-003`；此前六项待验测试保持未执行。
- 本记录只表示 M6 第一轮实现、自动检查和部署完成，**不表示 T6.1 人工验收、M6 整体验收或系统上线已经完成**。


## M6 验收修复与当前资料展示调整（2026-12-04）

- 用户人工验收 A 项 CSV 导出通过；B 项发现从 `null` 设置段位失败。云端审计确认数据库错误为 `Cannot create field 'division' in element {highestRank: null}`，不是段位规则或用户输入问题。
- `updatePlayer` 已改为使用 `$set` 整体替换当前资料，覆盖 `null → 具体段位`；同一游戏 ID 但所有权记录缺失时补建记录，旧所有权缺失或冲突仍按既有事务约束处理。相关增量部署已成功。
- 按用户确认的新展示口径，`listRegistrations`、`exportRegistrations` 和完整游戏 ID 搜索均使用当前选手资料。报名位置仍取实际报名记录；后台历史快照保留用于审计，不再作为报名行和 CSV 的显示来源。
- 本地验证覆盖 `$set` 写入、缺失所有权补建、当前资料显示、新 ID 可搜索、旧 ID 不再作为当前匹配、CSV 同步当前资料和报名位置不变。管理端 `community-esports-admin-013`（buildId `2616222416`）SUCCESS，TypeScript、ESLint 和生产构建通过；`lib/registrations.js` 增量部署成功。
- A 项已由用户确认通过；B 项仍需用户按新部署复测段位保存、冲突拒绝和原值恢复。M6 整体验收仍不能标记完成。


## M6 信息架构调整与本届报名编辑（2026-12-04）

- 按用户确认的页面边界，新增“用户名单”和 `listPlayers`，原个人资料修正弹窗移至该页；个人主档仍使用 `getPlayer/updatePlayer`、游戏 ID 所有权事务和段位 `$set`。
- “报名名单”不再提供个人主档修改入口，新增 `updateRegistration`，只修改本届报名位置与替补意愿。报名位置迁移仅在 signup/teaming 阶段、报名有效且选手未入队时允许；目标满员、已入队或已撤回均拒绝。
- 位置变化在同一事务中释放原名额并占用新名额；仅改替补不调整计数，重复保存幂等返回且不新增审计。审计记录原因和修改前后值。
- 列表、搜索和 CSV 继续显示当前个人资料；报名位置与名额卡片使用实际报名记录，避免把个人主位置偏好混入名额。
- 本地测试覆盖位置迁移、满员回滚、入队拒绝、仅改替补、重复保存、用户列表无 OPENID。TypeScript、ESLint、生产构建和相关 JavaScript 检查通过。
- 管理端 `community-esports-admin-014`（buildId `2616228642`）SUCCESS；`esportsAdmin` 完整部署成功，10 个文件、29.2 KB。
- A 项 CSV 已由用户验收通过；B 项个人资料和 C 项本届报名调整等待按新入口人工验收。M6 整体验收仍未完成。


## M6 文案微调（2026-12-04）

- 按用户要求，用户资料保存成功提示由“选手资料已修正，历史快照保持不变”简化为“选手资料已修正”。仅修改提示文案，不改变业务逻辑或历史数据。
- 管理端 `community-esports-admin-015`（buildId `2616229402`）已完成 TypeScript、ESLint 和生产构建。


## M6 T6.1 用户最终验收记录（2026-12-04）

- 用户确认 **B、C 均通过**：用户名单中的个人资料修正、游戏 ID 冲突拒绝，以及报名名单中的本届位置/替补调整和名额同步均通过人工验收。A 项 CSV 导出此前已由用户确认通过，T6.1 标记为功能验收完成。
- 只读云端复核确认存在 `updatePlayer`、`updateRegistration` 和 `exportRegistrations` 审计；审计包含 before/after、筛选和行数等管理信息。
- 验收后 11 条有效报名与计数器一致：top=2、jungle=5、mid=1、bot=2、support=1，counter version=6。选手 01 当前报名位置为 jungle、willingSubstitute=false；其个人主档当前为 `M6U修正01#9002`、top/mid、华贵铂金 IV、傲世宗师 100 LP，所有权记录只有当前游戏 ID 一条。
- **当前夹具没有恢复为最初 M4U 基线**，但报名记录与计数器一致。后续使用前需由用户明确选择保留当前状态还是恢复初始夹具，Agent 不擅自覆盖。
- 下一阶段为 T6.2：用户版九步真实场景、四项既有并发/压力测试、接近 100 MiB 的真实 ROFL、真实账号非空“我的出场”和首页置顶并发切换。


## T6.1 夹具保留决定（2026-12-04）

- 用户明确选择“保留当前状态”。M4U 的 11 条有效报名、计数器（top=2、jungle=5、mid=1、bot=2、support=1，version=6）以及选手 01 验收后的个人主档均不再恢复初始值。
- 后续测试不得再以旧 M4U 初始值做断言；需要独立端到端场景时另建验收赛事，避免把当前夹具变化误认为数据异常。


## T6.2 验收赛与夹具准备（2026-12-04）

- 用户已创建并公开 `M6端到端验收赛`：`tour_a268e0b9435358053601fe7a04bbb1fb`，cup/signup/visible、报名开放、五个位置各 2 个名额，且已设为当前赛事。
- 通过程序生成并校验的 JSON 文件，使用微信原生数据库写入能力完成夹具准备：9 名 `m6e_player_01`～`m6e_player_09`、9 条有效报名和 1 条计数器。分布为 top=1、jungle/mid/bot/support 各 2，counter version=1。
- 已只读核对插入数量、首条选手/报名和计数器。临时 JSON 已删除，未创建游戏 ID 所有权记录，未修改 M4U 或真实玩家数据。
- 下一项由两个真实微信账号同时争抢剩余的上路名额；成功方撤回后，另一方再提交。该操作同时属于九步第 2 步与 `PENDING-REG-001`，但仍需实际执行后才能标记通过。


## T6.2 最后名额真实并发验收（2026-12-04）

- 用户确认最后名额竞争与撤回验收通过。云端显示先成功方撤回后，另一真实账号成功报名；最终有效真实报名为 `player_766cd13ce2f35293a72e95cdb229c341`，另一真实报名为 withdrawn。
- 当前计数 top=2、jungle/mid/bot/support 各 2，counter version=4；有效选手总数为 10（1 名真实选手加 9 名夹具选手）。`PENDING-REG-001` 标记通过，九步第 1、2 步完成。
- 下一步由管理员代建两队并分组：A 为真实选手 + `m6e_player_02/04/06/08`，B 为 `m6e_player_01/03/05/07/09`。每队覆盖 top/jungle/mid/bot/support 各一人。


## T6.2 两队与 BO3 验收（2026-12-04）

- A 队 `team_5ac420ee8d317aa3aed7ae82208523d3` 与 B 队 `team_a38ea993fa4fc2e3887c4d7cd6f38886` 均为 locked，每队 5 人，覆盖五个位置且不交叉。
- BO3 `match_5e7f390588e2ea84c77110b1e17f7eea` 已发布，A 为主队、B 为客队，同组，初始比分 0:0。九步第 3、4 步完成，下一步为真实 ROFL 上传、人工映射和第一局发布。


## T6.2 第一局真实回放与公开统计（2026-12-04）

- 第一局 `game_06f24a66c92f554eb7ae8c91086cbaf0` 已发布，来源真实 ROFL，B 获胜、A 0:1 B、时长 1532567 ms、双方防御塔 1/20，正好 10 条参与者记录。
- 真实玩家 `player_766cd13ce2f35293a72e95cdb229c341` 已映射到 Gnar，K/D/A=0/10/1；用户确认小程序只显示第一局比分和个人数据，且“我的出场”非空。
- 下一步先登记第二局 A 弃权使 B 达到 2 局，再撤回第一局，验证比分降为 0:1、系列赛重新开放、真实账号出场记录移除。


## T6.2 弃权、撤回与本人出场验收（2026-12-04）

- 第二局 `game_f0dca82168ca0e0492526fdd10fcc7af` 为 A 弃权、B 获胜，无时长和个人统计；曾使系列赛 0:2 并完成。撤回第一局后当前比分恢复 0:1，系列赛重新为 scheduled，公共只保留第二局弃权。
- 第一局 `game_06f24a66c92f554eb7ae8c91086cbaf0` 当前为 retracted，保留撤回原因用于审计。用户确认比分、公共统计和真实账号“我的出场”同步减少，`PENDING-M5-002` 标记通过。
- 九步第 7、8 步完成，最后由用户下架赛事并检查所有相关公开页面不可见。


## T6.2 九步完成与夹具清理（2026-12-04）

- 用户确认下架验收通过，用户版九步真实场景全部完成，`PENDING-M6-002` 标记通过。
- 按用户明确要求，**不恢复 LKL**。M6 当时为 `finished + hidden`，`esports_settings.currentTournamentId` 为 `tour_a268e0b9435358053601fe7a04bbb1fb`；该旧字段已在后续独立置顶改造中移除，不再是现行状态依据。
- 仅删除本轮 48 条测试业务文档：9 名夹具选手、11 条报名、1 条计数器、2 支战队、10 条成员、1 个分组、1 场对阵、2 条对局、10 条参与者和 1 个回放任务。已读回复核主要相关集合均为 0；真实玩家资料未删除。
- 下架赛事文档、审计日志、私有 ROFL 和原始解析 JSON 保留；存储目录实际仍有 2 个文件。此次清理只针对验收夹具，不代表正常结束赛事会自动删除对局记录。
- T6.2 的完整测试矩阵尚未全部完成：连续双击/重复请求、组队并发、接近 100 MiB 的真实 ROFL 和首页置顶并发切换仍待处理；随后进入体验版与最终交付验收。


## 剩余补测暂缓决定（2026-12-04）

- 用户明确要求跳过剩余补测，并记录到项目根目录 `待验收问题.md`。以下五项统一标记为“暂缓（用户决定跳过，不视为通过）”，保留后续补测入口：
  - `PENDING-REG-002`：连续双击与重复请求压力测试；
  - `PENDING-TEAM-001`：同一玩家同时接受两个不同战队邀请；
  - `PENDING-TEAM-002`：组队写操作并发与重试压力测试；
  - `PENDING-M5-001`：接近 100 MiB 的真实 ROFL 云端解析；
  - `PENDING-M6-003`：首页置顶并发切换。
- 该决定不删除问题、不将顺序操作或此前局部验证冒充为通过，也不表示第 13 节完整测试矩阵或 M6 全部验收完成。后续按带已知限制交付。


## 模拟选手数据（2026-12-04）

- 应用户要求新增 10 条仅用于用户名单展示的模拟选手资料：`demo_player_01`～`demo_player_10`，游戏 ID 为 `模拟选手01#7001`～`模拟选手10#7010`。
- 每个位置各 2 人，段位覆盖黑铁至王者，并包含空段位、不同主副位置和不同 LP，便于列表/详情与界面测试。
- 同步新增 10 条 `esports_game_identities` 所有权记录，玩家 ID 与游戏 ID 一一对应；未创建报名、战队、分组、赛程、对局或出场数据。
- 写入使用程序生成并校验的 JSON 文件。首次单条写入回读发现字段类型错误，已删除该错误记录并改用整批文件重建；最终选手和所有权记录均返回 insertedCount=10，首条与末条已只读复核，临时 JSON 已删除。
- 这些数据属于测试资料，后续可按 `demo_player_` / `demo-openid-` 前缀及对应 `gameIdKey` 清理，不得误删真实用户或其他前缀数据。


## M6 赛事报名时间控件优化（2026-12-04）

- 管理端赛事基础信息中的报名开始、截止时间已改为 Ant Design `DatePicker`，支持日期和分钟选择；表单使用北京时间墙钟值回显，保存时仍通过 `Asia/Shanghai` 转换为原有 ISO 契约，未修改云函数或数据库结构。
- 本地真实管理员会话已验证 LKL 原值回显、两个控件的日期/小时/分钟选择、确定后的值、原值真实保存及保存后重新加载。测试选择值未保存；原值保存只产生正常更新时间与审计，不改动报名时间等业务字段。
- 管理端 ESLint、TypeScript 和生产构建通过，既有 CloudBase SDK 体积告警仍存在。已做 CloudBase 人工语义复核，未新增权限入口、凭证或敏感数据回显。
- 中间版本 `community-esports-admin-016` 因新 shell 未继承前端构建变量而不可用；已使用现有公开配置重新构建，并以纯静态产物发布 `community-esports-admin-017`（buildId `2616290015`），状态 SUCCESS。正式站点已实际渲染登录页；线上浏览器会话已过期，登录后的线上操作待用户人工验收。


## M6 赛事名额与分组配置精简（2026-12-05）

- 管理端基础信息将五个“各位置名额”输入合并为“队伍数量（支）”。新赛事默认 2 支；内战最少 2 支，杯赛保留 0 作为草稿配置。保存时 `slots.top/jungle/mid/bot/support` 均等于队伍数量，报名与名额计数继续复用现有云函数逻辑。
- 旧赛事若历史五个位置名额不一致，编辑时以其中最大值作为初始队伍数量，避免意外缩小最大位置名额；再次保存后统一为所选队伍数量。
- “杯赛小组数量”和“内战每组人数”已从基础表单及管理端保存输入类型移除。代码全量检索确认它们不参与实际分组、排赛或报名；实际分组仍由“战队与分组”页面的新建分组和 `team.groupId` 管理。云函数保留旧字段读取与默认回退以兼容既有文档，未做数据库迁移。
- 使用独立隐藏测试赛事完成真实创建和编辑：内战最少 2 队生效，云端五个位置均为 2；切换杯赛并改为 3 队后，五个位置均更新为 3。测试赛事已删除并读回确认不存在，现有赛事业务数据未修改。
- 管理端 ESLint、TypeScript、带公开配置的生产构建和浏览器视觉检查通过；既有 CloudBase SDK 体积告警仍存在。CloudBase 人工语义复核未发现新增权限、凭证或敏感数据风险。
- 正式管理端 `community-esports-admin-021`（buildId `2616510743`）已发布 SUCCESS，上一可用版本为 `020`。线上已实际渲染登录页；登录后的线上人工验收待用户执行。
