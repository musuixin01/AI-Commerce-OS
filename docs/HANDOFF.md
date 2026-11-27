# HANDOFF — 给下一位 AI/工程师

## 2026-11-14 夜：v3 逻辑备份签名联调接续点

**收尾实测（2026-11-14 夜）：** `npm run build`（API tsc/Web Vite 1594模块）通过、Prettier 新增代码检查通过、`git diff --check` 返回0（历史 LF/CRLF 警告，无校验错误），D盘本项目隔离 PostgreSQL 已停止；冷态/逻辑恢复沙盒与 v3 离线临时测试目录均不存在。保留约 59.67MiB 可复用隔离 PostgreSQL 及 74.90MiB 官方已验来源 PostgreSQL 17.12 CLI。原有 dirty main 全部保留；未 commit/push/发布、未访问 C盘/真实店铺/付费 Provider。

**新增：** `scripts/logical-recovery-checkpoint.ts`（`fingerprintLogicalDump` 对 PGDMP 流式 SHA-256，`signLogicalRecoveryCheckpoint` / `verifyLogicalRecoveryCheckpoint` 对 v3 Ed25519 恢复身份签名与外部可信高水位检验）、`tests/logical-recovery-checkpoint.test.ts`（5项）。**修改：** `scripts/media-verify.ts` 加 v3 互斥参数与 `SIGNED_MEDIA_AND_LOGICAL_DUMP_MATCHED` 状态；`scripts/test-embedded-restore.mjs --logical` 用已有 Fixture 临时密钥完成真实新数据库恢复后的 CLI 正/负验证。保持 v1 只媒体、v2 物理 PGDATA/v3 自定义 dump 的严格语义隔离。签名 sidecar 无私钥，测试密钥只在进程内。

**已复测：** 18/18 离线相关、64/64 后端、11/11 Chromium E2E、真实逻辑与冷态恢复演练通过；独立目录都经测试框架清理。仍需实施/授权**真实生产密钥、外部可信版本控制、数据库/媒体一致快照、跨服务器独立实例和备份自动化**。仓库 main 7307445 dirty 且保留此前 Medusa/Tauri/P0/P1 所有改动；不 git clean/reset/commit/push。用户负责 C 盘，未授权业务库/付费 API 不能碰。



## 2026-11-14 晚：P1 逻辑备份真实恢复已跑通

新增 `scripts/pg-test-client-setup.mjs`：官方 EDB PostgreSQL 17.12 ZIP + 可信 SHA-256 固定值与官网侧车双校验，只提取 `pgsql/bin` 及 DLL 到项目 D盘 `.local/postgres-client-17.12-test/bin`，验证两个客户端版本，不改全局 PATH、Docker 或 Windows 服务。首次约 368 MiB 下载归档在成功提取后已清理，保留 68 个本地已验证工具文件供复用。`package.json` 新增 `test:pg-client:verify` 和 `test:restore:logical`；`scripts/test-embedded-restore.mjs --logical` 复用现成隔离 PGDATA 冷备演练并添加真 `pg_dump -Fc`/新随机 `commerce_test_*` DB 的 `pg_restore --single-transaction --exit-on-error`，全表、UNKNOWN 和双媒体核对；另检查真实 dump SHA-256 篡改。两次测试实际通过，兼容旧 `test:restore:embedded`。

下一步目标是针对**逻辑备份文件**定义独立版本签名协议与受信恢复策略、设计真实媒体与 DB 一致性边界，然后再开展独立 PG 实例/跨机和定时恢复演练。当前 v2 数据库签名**仅用于冷态 PGDATA**，新逻辑自定义档案的 SHA-256 尚未签名与注册为正式可信备份；真实密钥和费用未处理。工作区仍 main HEAD 7307445 dirty（含所有 P0/P1/Tauri/Medusa 既有变更），禁止 reset/clean/commit/push，C盘由用户管理。



## 2026-11-14：P1 v2 数据库冷备字节联合签名接续点

**本轮新增：** `scripts/database-backup-fingerprint.ts`（对已停止 PGDATA 的文件、相对路径、尺寸与 SHA256 做域分离摘要，只读），`scripts/database-bound-checkpoint.ts`（v2 schema Ed25519，要求 media_manifest_sha256、backup_id、generation、cold PGDATA 指纹），`tests/database-bound-checkpoint.test.ts`（4项负例）。扩展 `scripts/media-verify.ts` 新 v2 CLI 三参数 `--database-checkpoint`、`--database-checkpoint-signature`、`--cold-pgdata`，还需旧签名清单三件套和独立 `--trusted-recovery-policy`；与 v1 检查点互斥，缺少任一输入 fail-closed。扩展 `scripts/test-embedded-restore.mjs` 在真实 D盘冷物理恢复中先核对原件/复制后的 PGDATA 指纹，再验证 v2 签名；通过修改专属已停止来源 PGDATA 的 `PG_VERSION` 单字节及合法旧版本签名证实 CLI 拒绝；原字节恢复后由脚本清理沙盒。**不涉及任何正式业务、真实供应商或签名私钥落盘。**

**实际验证：** 离线签名/检查点 **13/13**，隔离数据库单测 **59/59**，冷备恢复演练 **通过**，Chromium E2E **11/11**，v2 严格 TypeScript/API/Web 生产构建 **通过**。下一步先检查是否已有经授权的 D盘 `pg_dump`/`pg_restore` 二进制；否则只设计合法获取和安全隔离方案，不擅自全局安装/迁移，绝不把冷态物理复制称为逻辑 dump。重要限制：此 v2 校验的是**源备份目录的字节**，不能仅靠它证明另一运行实例从同一快照恢复或生产密钥/版本策略已落地。保持现有 dirty main 的 P0/P1/Tauri/Medusa/文档与测试成果，不 commit/push。C盘用户自行处理。


## 2026-11-14：E2E 使用构建后的 Web 预览服务（稳定性改进）

**收尾补验收：** 本轮在修改测试 runner 后重新执行 `npm run test:embedded`，真实隔离 PostgreSQL **55/55 通过**；`npm run typecheck`、`npm run build`、Prettier 与 `git diff --check` 均通过（Git 有历史 LF→CRLF 规范化警告，但无差异检查错误）。再次确认本轮创建的 3 个 `commerce_test_*` 独立数据库对应媒体目录均不存在，测试专属 PostgreSQL 已停止，冷态恢复沙盒不存在；保留约 **59.59 MiB** 项目内可复用 PostgreSQL 目录和必要 Playwright 测试报告。无正式发布、提交或推送、未处理 C 盘。

**已实施：** D盘项目隔离 `npm run test:e2e:embedded -- --workers=1` 默认设置 `COMMERCE_E2E_COMPILED_API=1`、`COMMERCE_E2E_BUILT_WEB=1`。`scripts/test-runner.ts` 每次运行浏览器测试之前重新编译现有 API 和**当前 Web 源码**（构建子进程明确 `NODE_ENV=production`），重用 `apps/web/dist` 而非新建缓存目录。Playwright `webServer` 使用 `vite preview --strictPort --host 127.0.0.1 --port 5174`，`apps/web/vite.config.ts` 让 preview 使用与 dev 相同的仅本地 `/api` 代理。日常 `npm run dev` 及常规未设置 `COMMERCE_E2E_BUILT_WEB` 的调试测试仍使用原开发服务器模式，未改变业务路由、权限或断言。

**实测：** 改造后完整真实隔离 PostgreSQL + Chromium **11/11 通过（两次连续独立执行，各自重新建库/迁移/seed/清理）**；单独 `npm run typecheck` 通过，第二次 Web 生产构建包约 **298.54 kB JS / 56.16 kB CSS**。第一次编译继承 `NODE_ENV=test` 形成约606.85kB的非生产规格 JS，已限定构建子进程环境为 `production` 并用第二次全通过复验。Playwright 不含任何测试重试/跳过，仍使用单 Worker 并真实断言。

**剩余风险：** 过去使用 Vite dev 服务时曾有 `Failed to fetch` 和 5174 端口拒绝连接，曾经复跑通过；本轮的构建预览方案减少 HMR/转译开销，但尚无证据证明旧故障的唯一根因，长期稳定性仍需观察。不会以改端口/自动重试掩盖未来失败。所有真实店铺/供应商模型调用依旧关闭；P1 生产备份与实际费用验收尚未完成。


## 2026-11-14：P1 备份检查点与独立高水位防回滚（隔离环境通过）

本轮完整回归结论（2026-11-14）：`npm run test:embedded` 在 D盘真实隔离 PostgreSQL **55/55 通过**；`npm run test:restore:embedded` 冷态恢复 + 新检查点版本门禁通过；`npm run typecheck`、`npm run build` 和 Prettier / `git diff --check` 通过。Chromium E2E 本轮首次 **4/11通过，余7失败**：第5项客服知识建议出现 `Failed to fetch`、后续前端服务端口5174拒绝连接，原因**尚未最终定位**；随后该知识用例在新隔离库**单项1/1通过**，再重跑完整 Chromium E2E **11/11通过**，独立数据库/媒体均自动清理。保留失败记录，不能抹去首次不稳定性或宣布已修根因。未修改业务 UI/API 来绕开断言。


本轮新增 `scripts/backup-recovery-checkpoint.ts`、`tests/backup-recovery-checkpoint.test.ts`：独立 Ed25519 域分离检查点签名绑定 `scope_id`、`backup_id`、字符串 `generation` 和**现有媒体清单内容的 SHA-256**。只有调用方从备份包**外部可信来源**给出 `minimum_generation`（可选 `expected_backup_id`）时，才能拒绝内容完好、签名合法却已过期的旧备份。外部基线/公钥不能在待恢复的同一可变备份目录中自我声明可信。

`media:verify` 在既有可选的已签名媒体清单模式外，增加更严格的 `--recovery-checkpoint`、`--checkpoint-signature`、`--trusted-recovery-policy` 三参数成组门禁；缺一个即失败。旧签名模式保留兼容，但输出不声称具有防回滚保证。**已通过：** 5项独立检查点负例、既有清单签名回归、D盘实际隔离 PostgreSQL 冷态恢复中“当前版本通过、旧版本虽有合法签名仍失败”的 CLI 联调。测试仅使用进程内临时 Ed25519 私钥，不产生任何正式签名密钥。

**仍不等于生产备份：** 高水位的独立持久化/原子更新/轮换与撤销尚未做，故本项目不会自动提升 `minimum_generation`；检查点当前只绑定媒体清单，不绑定真正 PostgreSQL 逻辑备份物理字节或一致性切点，不能证明数据库与图片同一快照。下一门槛：pg_dump/pg_restore 独立恢复、DB 备份内容摘要入签名上下文、备份控制面的外部信任与密钥治理、真实图片模型小额质量/实际发票。C盘由用户负责，保留所有未提交工作区。


## 2026-11-14：P1 清单 Ed25519 验签集成已通过（当前接续点）

本轮新增 `scripts/media-manifest-signature.ts`、`tests/media-manifest-signature.test.ts` 和 `docs/adr/ADR-018-MEDIA-BACKUP-SIGNATURE.md`；修改 `scripts/media-verify.ts` 的可信清单命令参数：`--read-only --media-root <恢复目录> --trusted-manifest <私有json> --manifest-signature <侧车json> --trusted-public-key <独立固定公钥.pem>`，**缺签名或公钥直接失败**；只读无签名扫描保留但不返回已认证标记。`scripts/test-embedded-restore.mjs` 在隔离 PG 冷态恢复中使用只存进程内的临时密钥签发 Fixture，实测签名/媒体完整性、缺签名、替换签名及同大小预览损坏的 CLI 负例。`npm run test:embedded` **50/50 通过**，`npm run test:restore:embedded` 通过。签名校验不能证明备份最新或同一数据库快照，不能替代公钥独立核实和私钥运营。

下一位应按 ADR-018 继续补生产签名/密钥管理和备份 ID、快照元数据、逻辑 `pg_dump/pg_restore` 与真实收费模型的受控验收；不要凭借测试临时公钥启用正式备份。原有 P0 图片任务防重复/UNKNOWN、Medusa POC、Tauri、媒体清单及 UI 未提交代码全部保护，不擅自 git reset/clean/commit/push。C盘由用户处理，未授权真实店铺或收费 API。


## 2026-11-14：P1 PostgreSQL 真实回归与 D 盘冷态恢复验收完成

**新增文件：** `scripts/test-embedded-postgres.mjs`（复用已有 PG 17.10 Windows bin，D 盘 `.local/embedded-postgres-17-test/data` + 隔离密码 + 临时目录，参数 unit/e2e；随机 loopback 端口、验证 `SHOW data_directory`、拒绝接管已有实例；以 `pg_ctl` 正常停止）、`scripts/test-embedded-restore.mjs`（冷态复制只读测试 PGDATA、在独立副本创建测试数据+图片+UNKNOWN、停写复制、从另一副本验证并清理本轮沙盒）。`package.json` 新增 `test:embedded`、`test:e2e:embedded`、`test:restore:embedded`。不能把后一项称作 `pg_dump/pg_restore` 或在线备份。

**已在 Windows 本地执行：** `npm run test:embedded` **46/46**、`npm run test:e2e:embedded -- --workers=1` **11/11**、`npm run test:restore:embedded` **通过**（实际恢复另一 PostgreSQL 集群、媒体原件和预览哈希、UNKNOWN reserve及跨租户证据）；各测试所建 `commerce_test_*` 库和对应媒体已由既有 runner 清理；临时物理恢复副本也已清理。保留可复用隔离 PG 集群，项目 `.local` 已忽略在 Git 外；不删除/重建这份有复用价值的缓存。若测试异常被中断，先通过专属归属标记和 `pg_ctl status -D <该沙盒数据目录>` 检查，不能递归清理不明目录或强杀无关 PG。

**已知范围及待办：** 现有 PG 二进制缺 `pg_dump`/`pg_restore`；生产一致备份/外部签名/跨环境恢复、真实供应商图像质量和发票对账尚未完成。曾有一次 E2E 前端服务拒绝连接，随后单项调试1/1及完整套件11/11通过，第一次失败原因未最终确证，避免写成“已定位根因”。本地 dirty main `7307445` 和 Tauri/Medusa/P0/P1其他成果均保留、未提交/推送；未操作真实用户数据、真实店铺或收费API；C盘仍由用户负责。


## 2026-11-14：P1 新增真实 PG 对账回归，尚未执行

**改动：** `tests/catalog-image-worker.test.ts` 新引入 `inspectScopedImageTasks`，增设 P1 隔离数据库用例：测试账户创建两个独立图片草稿/任务，在 runner 的全新 `commerce_test_*` 库内以单事务构造正常 UNKNOWN/attempt/reserve Fixture，验证已授权组织工作区的聚合、最多 1 条时 `partial_scan=true`、另一租户读数不变化、无密钥/组织或任务 ID 输出、检查后原账本仍是 UNKNOWN 且 reserve 不变。上轮 `GeneratedMediaService.persist` 媒体恢复集成测试已检查代码前置条件但尚未实际执行。

**实际验证：** Docker Engine 不在线、项目 `localhost` PostgreSQL 端口 ECONNREFUSED，所以没有运行 `npm test`、数据库迁移或正式备份；`npm run typecheck`、新增集成测试严格 TS 检查和 10/10 离线测试通过。请先确认**隔离 DB** 可用再运行标准 `npm test`，不得对现有 demo/production 库手动执行测试 SQL。所有原有 dirty 变更保留，未提交/推送/发布；未访问用户照片、真实模型或账单。用户自行处理 C 盘，不要代为诊断/清理。下一步看 `docs/TASKS.md` P1 数据库恢复门槛。


## 2026-11-13 夜：P1 只读数据库快照适配器

本地新增 `scripts/image-reconciliation-snapshot.ts`、`tests/image-reconciliation-snapshot.test.ts`，纯内部函数 `inspectScopedImageTasks` 只接受通过调用方授权的组织/工作区 UUID 及 max_tasks（1..500），事务 `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY` 读取任务和 attempt，并始终 ROLLBACK / release，结果只给计数/异常/partial_scan、不输出 id 或 request_key。未增加 API 路由或权限旁路；跨租户授权需调用方事先强制校验。离线相关测试 10/10 成功、严格 TS 检查通过；真实 PostgreSQL 回归未运行。继续保留之前全部 dirty 修改且不提交、推送或调用真实模型。C 盘由用户处理，本轮未触碰。


## 2026-11-13 夜：P1 UNKNOWN/费用预检接续点

本地 main HEAD 仍基于 `7307445`，新增 `scripts/image-reconciliation-preflight.ts` / `tests/image-reconciliation-preflight.test.ts`，独立于 `AgentTasks` 运行时和数据库，不改变任何状态机、费用预留或对账权限。函数 `preflightImageTask` 仅对授权快照作内部费用核查；`summarizeImagePreflight` 只输出总量及异常代码，不含用户/租户 ID 或 Provider 凭据。**账本 spent/reserved 是内部估算，不能当真实供应商发票；所有 UNKNOWN 禁止自动重放或自动结案。**

本轮离线测试7/7（新对账4+既有媒体3）、项目 API/Web typecheck 与新文件严格 TS 检查通过；尚未连接真实数据库/供应商账单，更未获得任何自动费用对账写权限。下次按 `docs/TASKS.md` 从隔离 PostgreSQL 的只读快照/租户授权负例推进。保留 dirty worktree，包括 P0 数据库迁移、Tauri、Medusa 和媒体备份清单。用户自行处理 C 盘，不得代查、清理或迁移系统文件；不得提交/推送或真实平台发布。


## 2026-11-13 晚：P1 清单链路接续点

本轮新增 `scripts/media-manifest.ts` 和 `tests/media-manifest.test.ts`，强化 `scripts/media-integrity.ts` 对媒体/组织 UUID 的路径预校验；`scripts/media-verify.ts` 新增 `--read-only --trusted-manifest PRIVATE_JSON --media-root DIRECTORY` 的显式只读验证入口（参数任意顺序，默认仍使用配置的本地私有媒体根目录）。`tests/media-integrity-offline.test.ts` 将真实文件恢复指纹与清单比较，`tests/catalog-image-worker.test.ts` 新增待运行的隔离 PostgreSQL 同类断言。离线 3/3 通过，没有启动 Docker、没有访问真实用户素材或供应商。敏感清单不得提交、公开或从恢复副本当场自生成当可信依据，详见 `docs/MEDIA_BACKUP_RECOVERY.md`。本轮严格遵守用户自行处理 C 盘的边界，未做系统空间检查与清理；本地 Git 仍 dirty，未提交/推送。


## 2026-11-13：P1 媒体只读审计 + 离线恢复演练（尚非全库恢复）

承接 P0 34/34 单测、11/11 Chromium E2E 和1/1 UI Fixture 的历史验收，本轮新增 `scripts/media-integrity.ts`（导出 `verifyPrivateMedia`）、`scripts/media-verify.ts` 命令、`package.json` 的 `media:verify`、`tests/media-integrity-offline.test.ts` 和 `tests/catalog-image-worker.test.ts` 的 P1 专用隔离数据库恢复测试。已成功执行离线 1/1（真实文件字节/伪数据库行），独立 TS 检查及 API/Web build，通过后测试目录已清理。**数据库媒体集成测试尚未执行**；机器最后 C 盘约0.79 GiB，可用 D 盘约25.07 GiB，Docker Engine 不在线，暂不重启容器抢占系统空间。

手动只读扫描：`npm run media:verify -- --read-only`，**它会读取当前环境配置指向的数据库和私有媒体**，操作前应确认权限和目标；仅 `SELECT` + 文件读取，不输出原件、路径或租户。正常结果只意味着无检测差异，不证明在线备份一致性。预览在数据库没有 sha256，备份时应自行保留原图/预览双哈希清单，未来须完成 pg_dump/pg_restore 独立恢复并验收；文档 `docs/MEDIA_BACKUP_RECOVERY.md` 明确停止条件。新的 DB 集成用例在 `tests/catalog-image-worker.test.ts`，下一位仅在隔离 `commerce_test_*` 数据库执行 `npm test`，不可单独拿演示库跑测试。

保护所有原有 dirty 工作区（Medusa、Tauri Cargo、旧备份、图片工作流和 P0 迁移），未经授权不调用真实 OpenAI 图片模型、不读取用户实拍图作测试、不迁移生产数据、不提交/推送。P1 仍开放，ADR-017 维持 Proposed。下一步优先隔离 DB 集成与可靠快照/全量恢复，后续再讨论计费额度和图片真伪人工审核。

## 2026-11-13：E2-01b 图片重复任务 P0 已通过隔离回归，后续切 P1

清理与运行环境：本轮独立测试 DB/media 已由脚本删除；Playwright `test-results` 的约2.781MiB截图证据保留，2026-10-03 的约0.004MiB旧 `.local/test-media/commerce_test_21cf8e8e43acb617` 归属未确认、未清理。API/Web 测试服务端口关闭；Docker Engine 后续再次不可连接，未确认容器最终运行状态，不要为清理重置或删除全局 Docker 资源。


当前 main HEAD `7307445`，本轮 P0 改动仍在 **dirty worktree 未提交**；请保护现有 Tauri Cargo/备份、Medusa 实验、workflow 和图片功能更改。变更位置：`services/api/src/agent-tasks.service.ts`、`database/007_agent_image_task_active_guard.sql`、`scripts/migrate.ts`、`tests/catalog-image-worker.test.ts`、本次状态/API/数据/ADR/Runbook 文档。新增图片任务在相同组织+工作区+草稿用事务锁顺序检查 QUEUED/RUNNING/WAITING_RETRY/WAITING_CONFIRMATION/UNKNOWN，直接 API 重复建单返回 `409 IMAGE_TASK_ALREADY_ACTIVE`；数据库局部唯一索引还防绕过 API 并发。原幂等重放、完结后新媒体版本仍生效。007 迁移遇历史重复任务会报错而不清理，要先备份与人工对账。

测试：`npm test` **34/34**（含直接数据库唯一约束、并发、迁移回滚负例），`npm run test:e2e -- --workers=1` **11/11**，`npm run test:ui` **1/1**，`npm run typecheck`、`npm run build` 均通过。E2E 采用同一 PowerShell 进程启动 Docker→`npm run local:setup`→设置 `COMMERCE_E2E_COMPILED_API=1`→`npm run test:e2e -- --workers=1`；预编译 API 的 E2E 流程已通过，但没有独立的性能/内存 A/B 对照。避免 Docker 暂停后直接重跑（曾出现 ECONNREFUSED 127.0.0.1:55439）。临时测试库和媒体经脚本删除；未做正式业务库迁移、未提交/推送。

产品下一步是受控真实图片 Provider 质量、两次编辑费用/UNKNOWN 对账、私有媒体数据库一致备份/恢复、生产迁移前重复数据只读扫描与正式权限审查。历史本日 HANDOFF 中“E2E 未通过”的章节是当时状态，本节为最新可复现验收证据。ADR-017 仍 Proposed；Medusa 选型保持独立实验。

## 2026-11-13：E2-01b UI 冒烟已通过、Docker E2E 环境仍受阻

已更新 `apps/web/src/CatalogStudio.tsx`：`imageTask.state === "UNKNOWN"` 会禁用“AI 生成主图与详情图”入口并显示待对账文案，避免用户绕过后台 UNKNOWN 不自动重试策略。修改 `tests/browser/catalog-materials.spec.ts`、`employee-ui.spec.ts` 的过期文字断言；新增 `tests/browser/catalog-images.spec.ts` 作为真实登录/素材保存与 Fixture 生成成果组合的正式 E2E 用例（尚未运行）。

可立即使用 `npm run test:ui`：`playwright.ui.config.ts`、`apps/web/test/catalog-studio-harness.{html,tsx}`、`tests/ui/catalog-studio.spec.ts`，无 Docker/数据库/AI Key，使用真 Chromium 测 React 商品图片预览/逐版确认/刷新 UNKNOWN 禁用，所有后端请求由测试用例明确模拟。**已实际通过 1/1**。这不替代 `npm run test:e2e` 的后端与鉴权链路。已完成 typecheck/build/Prettier 与 diff-check。

在 Docker/可用虚拟内存稳定后执行原始 E2E；可选设置 `COMMERCE_E2E_COMPILED_API=1`（`scripts/test-runner.ts` 先 tsc 当前 API，`playwright.config.ts` 启动编译版，旨在避免 tsx 运行时开销；本轮因 Docker Image API 502 提前失败，所以尚未证明有效）。切勿删除已通过的 Playwright/Node/Docker 缓存、覆盖此前 Medusa/Tauri 等未提交修改、跳过安全断言或误称完整 11/11 浏览器回归。机器之前 Node/Go OOM，测试环境应单独调优，不强制修改 Windows 系统设置。

额外审查发现 API 层仍存在重复创建任务的待修门禁：`AgentTasks.create` 当前未因同一制作草稿/图片意图存在 UNKNOWN 或其他活跃任务而拒绝另一个新的 Idempotency-Key。页面禁用仅保护正常 UI 路径，不能防止直接 API 再次建单。修复应使用数据库事务锁与同租户/工作区状态检查，并在隔离 PostgreSQL 补并发、跨租户和 UNKNOWN 负例；当前环境无法完成对应数据库回归，因此此项列 P0，不能宣称生产防重复完整。

## 2026-11-13：E2-01b 续接点（Git main 7307445）

图片生成的 006 迁移、OpenAI provider、CatalogImageWorker、GeneratedMediaService、Web 主图/详情图人工确认代码早已存在；本轮新增 Worker 对 429/5xx 结果不确定的 UNKNOWN 防重复调用处理、角色完整性检查，并补 tests/catalog-image-worker.test.ts 三项 Fixture 回归。已运行 `npm test`（32/32）、`npm run typecheck`（API/Web 均通过）、`npm run build`（API/Web 均通过），不使用真实模型 API Key。新增 Proposed ADR-017； README、API_DESIGN、IMPLEMENTATION_SCOPE、RUNBOOK_LOCAL、VALIDATION 已更新。

E2E 仍**不能**标通过：Playwright Chromium v1243 与 Headless Shell 已按官方安装到正常浏览器缓存，原先缺文件问题消除；再次执行时 webServer 的 Node 进程报 Zone Allocation failed - out of memory，稍后的 Docker Compose Go 进程也报 out of memory。检查时剩余物理 3.49 GiB、可用虚拟 1.68 GiB。两个启动失败均未进入页面断言；独立库/媒体由 test-runner 自动清理。Vite、API 分别可独立启动。内存/容器环境恢复后再按 RUNBOOK 执行标准 `npm run test:e2e`，不删测试不跳过权限。避免无意义重复下载浏览器或清理其共享缓存。正式图片 Provider 品质、供应商计费、资料真实性、Windows 原生/移动真机与发布均未验收。

保护现有未提交 Medusa POC/许可证研究、.github/workflows/verify.yml、Tauri Cargo.toml 与其 .bak 文件，不擅自覆盖/删除/提交/推送。OS-01 保持 Proposed，E2-01b 后端已验证但端到端尚未验收。


## 2026-10-27：OS-01 实验续开发交接

实验目录 experiments/medusa-kernel 已加入 stock-location@2.22.0、独立 RLS 证据脚本 src/rls.ts、license:audit 与运行说明 README。真实数据库验证覆盖 Product + 变体/SKU + Inventory Item + Stock Location/Level，临时 POC 绑定表使用非超级用户 RLS 对跨组织/工作区访问作负例；typecheck、3/3 边界测试及隔离 POC 通过，且容器销毁。生产 Medusa 表不具有经过验收的组织 RLS，尚无正式 Tenant/Membership/Link/审批适配。启动警告准确原因是缺失 @medusajs/medusa/link-modules，不是关闭错误。混合许可证包 @medusajs/framework/types/utils 需要逐文件合规审查。OS-01 保持 Proposed、E2-01b 保持执行指针，未提交推送，也没有改动主业务数据库。

## 2026-10-25：直接相似项目与 POC 进度

请先读 OPEN_SOURCE_FEASIBILITY 的 2026-10-25 项目比较。分层路线：Medusa 2.22.0 Product/Inventory 隔离 POC；eCommerce-Skills 与跨境电商 Toolkit 仅参考技能/运营流程（核查附带 PDF 权利）；Agentful 仅架构参考直到源码/许可证可核验；alex-hahn/agentic-commerce 参考 MCP 授权安全；GPL-3.0 的 cross-border-ai 不作为闭源核心；ACP 仅协议研究。实验文件在 experiments/medusa-kernel。POC typecheck、边界测试 3/3、隔离 PostgreSQL 真实迁移、Product create/read、Inventory item create/read 均通过；内存 scope adapter 负例通过，但不证明数据库级隔离。Medusa 模块关闭时出现 MODULE_NOT_FOUND 堆栈，生命周期异常待定位，所以 POC 尚未完整验收。主项目依赖与业务数据库未改，保留未提交文件和 E2-01b 指针，不提交/推送。

## 2026-10-23：OS-01 商业开源底座评估

详见 OPEN_SOURCE_FEASIBILITY 与 Proposed ADR-016：先 Medusa MIT Product/Inventory 独立 POC，许可证/多租户/撤权/兼容/回滚均须实测。尚未引入外部模块或改变生产数据库；npm ci + typecheck 已完成，Docker Engine 未就绪，未声称数据库测试通过。保持 E2-01b 为原开发验收指针。

## 2026-10-03：E2-01a 已验收，下一任务 E2-01b

新增 `catalog-generation.provider.ts` 与 `catalog-generation.worker.ts`，按 ADR-015 把固定版本实拍图交给结构化视觉字段 Provider；Worker 只在 OPENAI_API_KEY+AI_MODEL 启动时领取队列，外部调用前继续走 `prepareExternalCall`，未知网络结果继续进入 UNKNOWN。字段 Artifact 保存 title/category/description、attributes、unknowns/evidence/source_refs；Provider receipt 保存 usage 与 reserve cost basis。测试用 Fake Provider，不消耗真实额度。

商品中心现会读取 `/capabilities`，只有草稿已保存、存在已保存实拍图且模型已配置时允许“AI 生成商品资料”；任务状态刷新可恢复。模型结果先显示在独立待确认卡片，点击“应用到草稿”只填标题/分类/说明并把草稿标记为未保存，绝不覆盖价格/SKU，也不直接发布。AI 宠物把创建 AgentTask 识别为真实商品资料任务；普通保存/读取仍不伪装 AI 工作。

验证：后端隔离 27/27、浏览器 10/10、typecheck、API build、Web build 均通过。`npm run build --workspaces` 的失败来自既有 packages/contracts 没有 build script；不要为清除这条证据擅自给 contracts 造空 build。下一唯一任务 E2-01b：版本化生成媒体 + 图片编辑/生成 Provider + 主图/详情图确认。当前图片 tab 仍明确显示未接入，不可标 E2-01 完成。

涉及文件：services/api/src/catalog-generation.provider.ts、catalog-generation.worker.ts、agent-tasks.service.ts、app.ts、main.ts；apps/web/src/CatalogStudio.tsx、api.ts、petActivity.ts、employee.css、midnight.css；tests/catalog-generation-worker.test.ts；ADR-015 及状态/验证文档。

## 2026-10-03：E1-01b 已验收，下一任务 E2-01

新增 database/005_agent_tasks.sql、agent-tasks.schema/service、AgentTask API/OpenAPI 生成器、tests/agent-tasks.test.ts 与 ADR-014。核心恢复边界：claim 只取得本地租约；prepareExternalCall 才原子持久化 Provider/Model、费用预留和稳定 request_key，并重新检查 Membership。若租约在该边界前过期，可证明未调用外部服务并安全重试；边界后过期或外部结果不明必须 UNKNOWN→reconciliation，禁止直接重放。Artifact 固定输入版本/摘要/attempt/Provider/Model/source refs，追加版本不覆盖。

验证已完成：Docker/PostgreSQL 恢复后，隔离后端回归 25/25 通过；typecheck 通过；API/Web build 通过；docs/openapi.json 重新生成并报告 38 operations。验证中修复了 Artifact source_refs 的 JSONB 序列化问题，以及 UNKNOWN 成功对账把 state 误传入 strict schema 的问题。E1-01/E1-01b 已可标 DONE。

下一唯一任务是 E2-01。应复用现有 AgentTask/attempt/Artifact、LocalMediaStore 和 Provider Layer，不另造执行状态机；真实外部调用必须先走 prepareExternalCall，图片/字段成果必须固定 input_version/input_digest/provider/model/source_refs，失败或结果不明继续遵守 ADR-014 的 UNKNOWN/reconciliation 边界。没有真实 Provider 配置时必须显示能力不可用，不能伪造生成结果。


## 2026-10-03：E1-01a 素材与制作草稿持久化已验收

Owner：当前实施 AI；关联 P-12/P-15；依赖 E0-01、R0-02；设计依据 ADR-013。新增私有原图/预览、制作草稿与版本快照；支持保存未完成资料、刷新恢复、修改和移除当前素材。每任务8张、每张10MiB；图片实际解码、工作区隔离、CSRF、幂等、版本冲突与配额检查已覆盖。原件不覆盖，历史保留；普通保存不触发 AI。

2026-10-03 补修保存成功后的草稿下拉框竞态：当前草稿直接由保存回执渲染，不依赖最近列表及时返回。即使列表刷新失败，仍显示已保存草稿并可继续编辑。浏览器10/10通过（f9bdfde2-6097-43b0-ba12-4a64bc677fe4），包括中文名、刷新恢复、无变更保存不增版本、同名新建、移除、390px布局与原有审批/导出。后端20/20的2026-09-30证据与本轮类型/构建记录见 VALIDATION。004迁移已核实存在；上次中断测试库与素材目录均已不存在。

下一唯一执行指针：E1-01b——真实 AI 任务/成果持久化契约与执行恢复，随后进入 E2-01 图文生成。当前 catalog-tasks 只有 NEEDS_INPUT 人工制作进度；尚无生成任务、生成图/字段 Artifact、真实平台发布或自动客服。E1-01整体仍为 DOING。生产对象存储、扫描隔离、原生客户端与Windows重新打包不在本切片验收范围。

2026-10-03收尾运行状态：Runner在线但共享并发4/4已满。开发预览Job detached_985d17da5b4fc8fc53e0ccb7cfcbf311f2949c1aae8d8290a6f1b368fbf1befc 与健康检查 ea04d177-9550-4f92-8dc1-babffc6d8146 仍为 agent_queued，尚未确认5173/4100上线。后续先观察这两个Job，不重复启动；不停止其他项目任务。Docker本轮Job detached_58dfc42ce697fb05645feff971d6d6ce9a7665d89a03f227d0f963933622a288 正在运行，具有一小时上限。

涉及文件：database/004_catalog_materials.sql；API catalog-tasks.service/catalog-materials.schema/media-store/app；Web CatalogStudio/api/midnight.css；scripts migrate/test-runner/material-openapi/generate-openapi；素材后端与浏览器测试。原图和预览备份须与数据库配套，恢复/配额限制见 RUNBOOK_LOCAL。工具启动的开发服务与 Docker 有一小时运行上限；长期体验请在本机按运行手册启动，避免测试中途超时。



## 2026-09-30：深色界面、精灵日常动态与测试隔离

用户最新授权优先于下方历史黑白灰方案：深石墨底、暖白文字、淡紫主操作、暖金待确认提示；无绿色主题。工作台保持经营/任务/审批总览，商品中心保持左资料右图片。

E1-UI5 已实现：midnight.css 统一六中心、表单、审批和伙伴浮层；EmployeeHome 增加真实状态概览；workPet.css 增加待机张望、轻浮与缓慢星环流光。工作、等待、完成、异常仍跟随原有状态；暂停与系统减少动态效果覆盖新增动画。页面未执行 AI 时，不显示虚构进度。

R0-02 已完成：npm test / npm run test:e2e 经 scripts/test-runner.ts 创建独立 commerce_test_<随机值> 数据库，自动迁移/样例初始化，结束只清理本次创建的临时库。测试配置不回落至 .local/runtime.json；拒绝演示库、生产模式、远端与连接参数覆盖。浏览器测试独立使用 4101/5174，拒绝复用已有服务。真实模型凭据不带入测试。

证据：12 项后端/保护测试通过（f86fb084-dd69-456e-b4e7-b709891b80bb）；9 项浏览器回归通过（c4677f50-eefd-4c34-afb4-ef96f2702485），覆盖审批导出、工作流、MCP、手机与精灵暂停/减少动态。测试前后演示库 15 张业务表的行数及内容摘要相同。桌面总览、商品双栏、390px 手机和客服截图已审阅；补修客服空态与次要文字深色对比度。

当前下一任务为 E1-01：商品素材上传、任务与成果持久化；然后 E2-01 图文生成。真实图片生成、自动填资料、平台发布和自动客服仍未接通，不能标记交付。主服务仍为 5173/4100，本轮恢复 Docker 与本地开发服务。Web/桌面共享源码已更新，未重新生成 Windows 安装包，原生移动 UI 未同步。

测试失败记录：首次因 Docker 未运行导致登录失败；隔离后的 Vite 在 Windows 默认监听 localhost/IPv6，修为显式 --host 127.0.0.1 后九项回归通过。没有删除既有演示测试记录，保持历史数据。


## 参考图精灵换肤（2026-09-29）

E1-UI4 DONE；Owner 当前实施 AI；P-15；依赖用户提供图片与换肤授权。按用户提供的奶油白像素精灵、深色长眼睛、淡紫/暖金星环重绘分层 SVG（Spirit.tsx），替换机器人；保留 WorkPet 状态与任务入口，不改业务接口。待机轻浮眨眼、工作星环流动、待确认资料牌、完成轻跳、异常静止提醒。原始 PNG 导入被连接器 trusted OAuth client 限制，当前是参考图矢量重绘，并非原图像素级贴图；已向用户说明。没有绕过导入限制传输原图。

验证：npm run typecheck 通过（354b0800-e487-43cf-ad4e-2e0a9f7eab46）；工作伙伴 Playwright 两项通过（805d75fe-880a-4477-965b-b2fd3c69ca02），覆盖真实请求状态、错误、动画暂停、减少动态效果和390px布局。桌面局部与手机截图 spirit-preview.jpg、spirit-mobile.jpg 已直接审阅。此前一次写入超时，重新读取确认未改变后才重试。下一执行指针与尚未接入的业务能力保持原有范围。


## AI 工作伙伴「小墨」（2026-09-28）

E1-UI3 DONE；Owner：当前实施 AI；需求 P-15；依据用户要求将 AI 工作具象化。新增 WorkPet.tsx、workPet.css、petActivity.ts；App 全局挂载，api.ts 仅观察本页 AI 建议与商品工作流 POST 请求生命周期，不改变请求/权限/审批契约。

黑白灰 SVG 小机器人：待机呼吸/眨眼，执行敲键盘，待确认举牌，成功庆祝，错误/未知提醒。右下角可展开任务入口、收起和暂停动画，尊重 prefers-reduced-motion。并发请求计数，退出清空状态，旧会话回调不恢复状态。普通读取/保存商品不伪装 AI 工作。

当前仅反映本页发起的请求及最后回执，未实现跨端后台任务推送；刷新后以任务页记录为准。未来图片生成应复用同一状态接口，未接入能力不播放假执行。小宠物不是 ChatGPT 宠物插件，无额外图像服务依赖。

验证：类型检查 02599a36-b3db-46b6-a807-ed7473b9ec9c；构建 6cb47d12-353b-45a7-a351-d3d673c6001f；浏览器 9/9（7.9s）04db0123-6c69-46ef-9200-8e3d70460904。新增测试使用拦截响应检查工作/完成/等待/未知/HTTP失败、注销重置、动画暂停/减少动态效果和390px布局，不调用真实模型。桌面/手机截图 test-results/pet-desktop.jpg、pet-mobile.jpg 已查看。既有产品中心布局及实际业务能力边界不变；下一步仍按用户 UI 反馈和现有任务指针推进。


## 最新 UI 修订（2026-09-28，覆盖下文历史布局）

用户最新 UI 指令优先：工作台为经营/任务/审批整体总览；素材上传和发布制作集中在商品中心，左侧发布资料、右侧原图/主图/详情预览；全局黑白灰，无绿色主题。当前仅本页原图预览与既有文字草稿保存，AI 图文生成、图片持久化和平台自动发布待接入。

E1-UI2 已完成（Owner：当前实施 AI；P-12/P-15；依赖用户最新 UI 授权）。类型检查、构建与 7 项浏览器回归通过，桌面/手机截图已检查，详见 UI_IMPLEMENTATION。


更新：2026-09-28。项目：`D:\AI Lab\AI Library\Item Workspace\AI Commerce OS`。当前代码和文档优先于历史对话。

## 接手入口

阅读 AGENTS、README、PROJECT_STATUS、TASKS、ARCHITECTURE，再按范围读 IMPLEMENTATION_SCOPE、RUNBOOK_LOCAL 和 ADR-008/010/011。内部实施已授权，不应再次把项目当成只含设计文件。保留全部既有未提交文件，不删除或重建工程。

## 本轮目标与改动

任务 R0-01：完成新增页面回归和交接闭环。App.tsx 固定 AI 导航可访问名称、移除已实现模块的建设中标记，并在进入业务列表时重新读取服务端状态；styles.css 允许矮窗口侧栏滚动；tests/browser/workflow-mcp.spec.ts 覆盖等待分离审批、刷新后继续、单个发布包下载及 MCP 凭据隐藏/撤销/权限界面。既有浏览器用例仍保留。

验证证据集中在 VALIDATION.md；状态、准备清单和 README 已按当前实现更新。格式化仅涉及本轮相关文件，未进行架构重写。

## 当前运行入口

`npm run dev` 提供 Web 5173/API 4100；开发服务可能仍在运行，启动前观察进程，勿误停其他项目。Compose 使用 PostgreSQL 55439、Redis 56380。凭据保存在被忽略的本地配置，勿打印或提交。详见 RUNBOOK_LOCAL。

## 新增产品基线（20:37）

用户要求 AI 主入口、图片自动制作商品、确认后发布/优化、可查看对话的自动客服、店铺数据分析。已建立 AI_EMPLOYEE_PRODUCT、ADR-012，修订 PRD/MVP/UI/任务。不要继续将“只能给建议”作为最终客服目标；规则内自动接待需店铺管理员明确启用，人工可接管。随后用户在 20:48 指定先做好 UI，E1-UI 已实现；真实集成与任务持久化尚未实现。

## UI 实施交接

新增 EmployeeHome.tsx、BusinessPanels.tsx、employee.css；App.tsx 接入六中心与新工作台，main.tsx 保证新主题在基础样式之后加载。图片用本地 object URL 预览，离开工作台销毁，页面明确未保存未执行。客服真实消息通道尚未接入，知识建议在独立 tab 中保留。employee-ui.spec.ts 验证预览不发起业务写请求、导航/手机布局；commerce.spec.ts 仅适配新增知识建议 tab。完整验证见 UI_IMPLEMENTATION。不要将插画式文档封面当商品照片，也不要把店铺平台卡当已授权连接。

## 下一任务

E1-01：商品素材/任务成果持久化。R0-02 已完成；开发前读取 DATA_MODEL、API_DESIGN、PERMISSIONS 与 CatalogStudio，先补媒体归属、大小/格式校验、原件/生成图版本及失败恢复契约，再实现上传服务和商品制作台。保留现有审批与导出能力，不把本地预览认作已保存或已生成。

## 保留限制

未签名 Windows 预览包不是独立 SaaS；Android/iOS JS bundle 不是 APK/IPA；macOS/iOS 需要 Apple 构建资源。正式身份、真实 AI 质量、通用工作流、平台发布、计费和生产恢复门槛均未完成。没有真实店铺授权，不可启用外部写入。

