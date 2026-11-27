# AI Commerce OS

开放式 AI 电商操作系统，面向多店铺、多平台电商团队，将 AI 员工、工作流、知识、工具和平台连接器组合成可审计的工作台。

**当前阶段：0.1 内部可运行预览，正在验收；尚未生产上线。** 从 [PROJECT_PLAN.md](PROJECT_PLAN.md) 阅读定位；设计入口依次为 [UI/UX](docs/UI_UX_DESIGN.md)、[技术栈](docs/TECH_STACK.md)、[架构](docs/ARCHITECTURE.md)、[数据模型](docs/DATA_MODEL.md)、[目录](docs/PROJECT_STRUCTURE.md)、[任务](docs/TASKS.md)。决策记录在 [docs/adr](docs/adr)。

## 架构总览

<p align="center">
  <img src="apps/desktop/app-icon.svg" alt="AI Commerce OS 应用图标" width="88">
</p>
<p align="center">
  <img src="docs/assets/commerce-architecture.svg" alt="AI Commerce OS 多端、业务 API、工作流与权限边界架构图" width="100%">
</p>

<sub>图示依据当前架构与 0.1 实施范围整理。当前版本是内部可运行预览：MCP 为只读 stdio 预览，远程 MCP 与真实平台自动发布尚未启用；这不是生产部署拓扑。</sub>

## 项目边界

- 一个可配置的 LLM Provider Layer 支撑多岗位工作流；岗位通过权限、工具、知识域和操作策略区别，不创建互不兼容的“员工大脑”。
- 优先服务商品运营、客服、市场分析，发布商品作为受控动作。拼多多、淘宝/天猫、京东等平台仅在官方授权、接口资格、沙箱和审核规则核实后接入。
- 软件本体覆盖 Web、Windows/macOS 桌面客户端、iOS/Android App，连接同一服务端；同时提供独立 MCP Server，让外部 ChatGPT 等支持 MCP 的客户端调用经过授权的能力。各客户端是否支持远程 MCP、OAuth 或具体工具，须逐项验证。

跨端首选方案见 [CROSS_PLATFORM_ARCHITECTURE](docs/CROSS_PLATFORM_ARCHITECTURE.md)：Web React、桌面 Tauri 2、移动 React Native + Expo。内部实施授权见 ADR-008；原生构建与真机验证按平台单独验收。

## 文档地图

产品：[PRD](docs/PRD.md) · [MVP](docs/MVP_SCOPE.md) · [路线图](docs/ROADMAP.md)；架构：[领域](docs/DOMAIN_MODEL.md) · [AI](docs/AI_CORE.md) · [工作流](docs/WORKFLOW_ENGINE.md) · [连接器](docs/CONNECTOR_SPEC.md) · [插件](docs/PLUGIN_SYSTEM.md) · [MCP](docs/MCP_SPEC.md)；控制：[权限](docs/PERMISSIONS.md) · [安全](docs/SECURITY.md) · [测试](docs/TEST_STRATEGY.md)；体验：[任务流](docs/UI_FLOWS.md) · [设计系统](docs/DESIGN_SYSTEM.md)。完整目录见 [开发准备](docs/DEVELOPMENT_READY.md) 与 [交接](docs/HANDOFF.md)。

## 日常研发：快速验证与阶段验收分离

- 修改 Web / API 源码时，优先使用已有的 `npm run dev`（API + Web 开发进程，依赖既有本地基础设施），或针对单个工作区运行它已有的 dev 命令；不要仅为修改界面重新制作桌面 EXE。
- `npm run check:quick` 只复用已有 `npm run typecheck`，执行 API 和 Web 的 TypeScript 无输出检查，**不会启动数据库、执行迁移、编译桌面 EXE 或启动模型**。只做静态检查，不能代表业务已通过。
- 涉及库存、订单、权限、数据一致性或数据库时，还须按 [测试策略](docs/TEST_STRATEGY.md) 运行相应单元、隔离数据库、E2E 和恢复验证，不能以快速检查替代；需要桌面原生能力时才运行 `npm run desktop:dev`，阶段性再执行 `npm run desktop:build`。
- 保留已有 `node_modules`、`.local` 和测试产物的复用价值；不在每轮修改后重新安装、迁移、生成安装包或清空缓存。构建/GUI/发布各自独立验收，禁止覆盖正在使用的程序。

## 本地运行

要求 Node 24、npm、已启动的 Docker Desktop。首次执行：

```sh
npm ci
npm run local:setup
npm run db:migrate
npm run db:seed
npm run dev
```

打开 http://127.0.0.1:5173 。Windows 也可在安装依赖后运行 `powershell -File scripts/start-local.ps1`。运营建档→另一审批人批准→导出人工发布包；固定工作流支持等待审批后继续。知识资料经发布后可用于 AI 建议；未配置模型时明确禁用生成。MCP 目前为只读 stdio 本机预览。

**无需 Docker 的隔离验收（当前 Windows / D 盘工程）：** 已预装的 PostgreSQL 17.10 二进制支持 `npm run test:embedded`（64/64）、`npm run test:e2e:embedded -- --workers=1`（11/11）、`npm run test:restore:embedded`（停写后的测试 PGDATA + 合成媒体冷态恢复，已通过）。这些命令仅在本项目 `.local` 创建可复用隔离数据库，不影响常规 `npm run dev` 的 Docker 配置；不等同于生产备份或收费模型验收。详情见 [本地运行手册](docs/RUNBOOK_LOCAL.md) 与 [恢复规程](docs/MEDIA_BACKUP_RECOVERY.md)。

隔离 Chromium E2E 现默认先构建**当前 Web 源码**再用 Vite Preview 测试，不依赖 HMR 开发服务；此模式已完整运行两次，均 11/11 通过。原开发服务路径仍可调试，旧连接拒绝的偶发根因尚未最终查明。

P1 已新增 v2 数据库冷态物理备份与媒体清单的**联合签名完整性校验**，隔离恢复演练验证了备份数据库字节被篡改、旧版本有效签名都会被拒绝。仅适用于已停止的物理 PGDATA 副本，不是 `pg_dump/pg_restore`、在线一致性备份或生产灾备验收；详见 [ADR-018](docs/adr/ADR-018-MEDIA-BACKUP-SIGNATURE.md)。

**P1 真实逻辑备份恢复已通过隔离演练：** 新增 `npm run test:pg-client:verify` 和 `npm run test:restore:logical`，复用经 EDB 官方 SHA-256 校验的 PostgreSQL 17.12 客户端，把 17.10 测试库的 `pg_dump -Fc` 导出恢复到另一个独立新建数据库，核对完整表集合/行数、UNKNOWN 费用预留及原图/预览媒体引用。这仍不是跨机器生产备份；逻辑 dump 与独立媒体之间的真正一致性切点、正式签名和密钥治理尚未完成，详见 [MEDIA_BACKUP_RECOVERY](docs/MEDIA_BACKUP_RECOVERY.md)。

私有媒体恢复的 Ed25519 清单验签已在隔离环境测试通过；仅在独立可信公钥与有效签名均提供时可返回已认证清单匹配，详见 [ADR-018](docs/adr/ADR-018-MEDIA-BACKUP-SIGNATURE.md)。这不是生产私钥管理或在线一致性备份的验收。

**P1 逻辑备份 v3 联签已通过：** 新增签名模块对 `pg_dump -Fc` 文件和私有图片清单联合签名，配合备份包外的公钥与最低版本基线防篡改、防旧签名重放。真实隔离恢复及篡改/旧版本 CLI 负例通过。`npm run test:embedded` 64/64、Chromium 11/11、逻辑恢复演练通过；生产备份一致性、密钥、在线自动化和跨机灾备仍待验收。

启动、端口、模型配置、MCP 和安装包说明见 [RUNBOOK_LOCAL](docs/RUNBOOK_LOCAL.md)。当前能力与缺口见 [IMPLEMENTATION_SCOPE](docs/IMPLEMENTATION_SCOPE.md)，验证记录见 [VALIDATION](docs/VALIDATION.md)。下一任务从 [TASKS](docs/TASKS.md) 与 [PROJECT_STATUS](docs/PROJECT_STATUS.md) 继续。

## 商品素材与制作进度

商品中心选择图片后点击“保存素材与进度”，即可保存原图和未完成的文字资料；刷新后从“恢复制作草稿”选择继续。支持单帧 JPG/PNG/WebP，最多8张、每张10MiB。原图保留不覆盖，预览需当前工作区登录；移除仅改变当前草稿，历史原件保留。“保存文字草稿”仍只创建文字商品。商品中心已有基于已保存实拍图的 AI 字段建议与主图/详情图编辑任务：配置相应模型后后台 Worker 执行，生成媒体私有版本化保存，页面需人工预览、确认；AI 不直接改变价格/SKU或发布。图片模型真实效果、供应商账单和生产端到端验收尚未完成，真实平台发布仍未接入。详见 ADR-013/014/015/017、RUNBOOK_LOCAL。

AI 执行基座已增加固定制作草稿版本的 AgentTask / attempt / Artifact、任务级预算、租约、已知失败重试与 UNKNOWN 对账契约（ADR-014）。创建 AgentTask 本身不代表模型已经执行；字段/图片 Provider 仅在 API 配置后运行，测试中的 Fixture Provider 不代表真实模型效果。图片生成经历两次外部编辑调用，结果不确定时进入 UNKNOWN 对账并禁止自动重放；真实平台发布仍未授权。

## 交付边界

Windows 已有未签名本地预览安装包，依赖本机 API/数据库。移动端已有商品与审批界面及 JS 导出产物，尚无 APK/IPA/真机验收；macOS 尚未构建。开发身份不是正式 OIDC，未授权真实平台发布，未完成 SaaS 上线验收。
