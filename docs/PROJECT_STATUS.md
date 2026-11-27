# PROJECT_STATUS — 当前执行指针

**2026-11-16 · 日常热更新/快速反馈规范（不调整 P1 产品任务）**：经用户批准新增根项目 `npm run check:quick`（调用已有 `npm run typecheck`；API + Web `tsc --noEmit`）。本机 Windows 实际执行 PASS，未生成 EXE/安装包、没有启动数据库、外部平台或付费模型。`README.md`、`AGENTS.md` 已注明 Dev/HMR、定向单测、隔离数据库和桌面原生的不同质量门槛；在重要业务/Schema/权限更改时，不能仅以此检查代替正式测试。既有 P1 备份一致性/恢复主线和下一动作不变，仓库其它未提交改动均保留。


## 2026-11-14 夜：P1 v3 逻辑 dump + 私有媒体签名恢复检查点（隔离验收）

新增 `scripts/logical-recovery-checkpoint.ts` 与 `tests/logical-recovery-checkpoint.test.ts`。对真实 `pg_dump -Fc` 输出的 `PGDMP` 文件执行只读、流式 SHA-256/文件长度校验（100GiB 上限，拒绝非普通文件、软链接与非法格式），**v3 独立 Ed25519 签名域**绑定逻辑备份摘要、媒体清单摘要、scope UUID、backup UUID 与 generation。外部必须提供独立受信公钥和最低版本 `minimum_generation`；v1 只认证媒体、v2 只认证停止运行的 PGDATA 冷态物理备份，三者不互换。

`media:verify` 新增相互排斥的 v3 参数 `--logical-checkpoint`、`--logical-checkpoint-signature`、`--logical-dump`，还强制原有媒体清单签名三参数和外部 `--trusted-recovery-policy`；缺任何一件、混用 v1/v2/v3、备份字节变化或有效旧签名低于可信高水位均拒绝。成功结果为 `SIGNED_MEDIA_AND_LOGICAL_DUMP_MATCHED`，并**不自动证明**当前连接的恢复库确实来自该 dump，也不证明 DB 与私有媒体在同一事务快照/业务切点。

**实测：** v3+旧签名协议相关 **18/18 离线通过**；`npm run test:restore:logical` 在真实 D 盘隔离 PostgreSQL 17.10 上，使用已校验来源的 17.12 `pg_dump -Fc/pg_restore` 将全库逻辑备份恢复到新 `commerce_test_*` 库，完整签名 CLI 通过、真实 dump 字节被篡改时 CLI 失败、有效旧 v3 签名遭外部高水位拒绝、缺少 v3 部分参数拒绝；业务表、UNKNOWN 金额/attempt、租户和媒体双哈希继续通过；`npm run test:embedded` **64/64**、Chromium `test:e2e:embedded` **11/11**、严格 TS 检查通过。所有测试使用合成数据与仅在测试进程内的临时 Ed25519 私钥；未动生产库、C盘、付费模型或平台。

**尚未完成：** 生产签名密钥托管/公钥独立分发及轮换、外部高水位的不可回滚持久化、真正在线 DB+媒体一致性、对已验证备份使用不可变 staging 后恢复的来源证明、跨主机 RPO/RTO 演练、自动保留/加密及真实图片 Provider 质量与发票核验。ADR-018 仍 Proposed，产品仍 0.1 内部预览；未提交推送发布。



## 2026-11-14 晚：P1 真正 PostgreSQL 逻辑备份恢复测试通过

首次在本项目真实 D盘隔离 PostgreSQL 中完成 `pg_dump -Fc` → `pg_restore` 到**独立全新 `commerce_test_*` 数据库**。测试复用先前独立物理恢复脚本，在被隔离启动的 PostgreSQL 17.10 上验证恢复结果：所有 public 表的 schema 集合和逐表行数一致、`UNKNOWN` task/attempt 及 2468 微单位内部 reserve 完好、不同租户无越权、原件/预览媒体签名清单对应的文件仍匹配；另外对真实 `PGDMP` 文件施加等长字节篡改，SHA-256 变化被检测。连续两次 `npm run test:restore:logical` **通过**，冷态恢复本来测试继续通过，两个临时数据库和完整演练沙盒被清理。

通过 EDB 官方 HTTPS SHA-256 sidecar 核验 `postgresql-17.12-1-windows-x64-binaries.zip`，下载后只保留 `.local/postgres-client-17.12-test/bin` 下 68 个 CLI + DLL 文件（`pg_dump --version`、`pg_restore --version` 均显示 PostgreSQL 17.12），删去已验证的 **386,263,884 字节** ZIP，未安装软件服务、修改系统 PATH 或触碰 C盘。`scripts/pg-test-client-setup.mjs` 供复用校验/显式受控下载，`scripts/test-embedded-restore.mjs --logical` 是独立可复现真实逻辑恢复路径，原 `test:restore:embedded` 仍保持冷态用途。

这次验收不包含生产定时备份、逻辑 dump + 私有媒体**跨写入时点一致性**、跨机器/跨实例恢复、正式签名/加密/密钥托管或 Provider 发票。`pg_dump` 输出的散列已在 Fixture 内校验，**还未签署为逻辑备份 v3 检查点**；不可将 v2 PGDATA 冷态签名误用为逻辑 dump 签名。产品仍 0.1 内部预览，所有既有 dirty 文件保留，未提交推送发布。



## 2026-11-14：P1 v2 数据库冷备字节 + 私有媒体清单联合签名（隔离验收）

新增 `scripts/database-backup-fingerprint.ts`、`scripts/database-bound-checkpoint.ts`、`tests/database-bound-checkpoint.test.ts`。对**已经干净停止**的 PostgreSQL PGDATA 备份副本，按稳定相对路径计算逐文件 SHA-256 与长度，域分离汇总为整个目录的 SHA-256/字节总数/文件总数；不输出敏感路径或内容，拒绝软链接、运行中的 `postmaster.pid`、缺核心文件和过大/过多文件。v2 签名检查点同时绑定该真实冷备字节指纹、媒体清单摘要、组织范围、backup_id 和 generation，使用**备份包外**独立可信公钥和最低版本基线校验；v1 媒体签名及旧检查点保持兼容，但不能声称已绑定数据库。

`media:verify` 增加一组可选强校验参数 `--database-checkpoint`、`--database-checkpoint-signature`、`--cold-pgdata`，与原有清单三参数和 `--trusted-recovery-policy` 同时提供；任一缺失或与 v1 检查点混用直接拒绝。正确时显示 `SIGNED_MEDIA_AND_COLD_PGDATA_MATCHED`，含义**仅为冷备原始字节和恢复媒体匹配且签名/最低版本验证通过**，并不自动证明当前已连接的恢复数据库与这套冷备字节是同一个一致性快照。

本轮测试：新 v2 4 项离线用例，联合旧检查点/清单签名 **13/13 通过**；`npm run test:embedded` 真正隔离 PostgreSQL **59/59 通过**；`npm run test:restore:embedded` 冷态完整数据库+媒体恢复通过，另外实测数据库备份字节篡改与有效但过期 v2 签名均使 CLI 失败；`npm run test:e2e:embedded -- --workers=1` Chromium **11/11 通过**；严格 TS、API/Web 构建通过。隔离测试数据库/媒体和冷态复制沙盒自动清理，复用 D 盘测试集群不重复初始化。C 盘与正式店铺、付费模型均未操作。

**下一目标仍为真 `pg_dump`/`pg_restore` 逻辑备份及恢复验证**（现有 Windows PG 包不含工具，不能改写为“已完成”）；随后在被授权的备份服务中实现独立密钥托管/轮换、外部不可回滚版本记录、快照时点一致性与跨机恢复。ADR-018 仍 Proposed；现有 main dirty 修改全部保留，不提交/推送/发布。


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


## 2026-11-14：P1 私有媒体清单签名验证链路通过（仍非生产信任根）

新增 `scripts/media-manifest-signature.ts`、`tests/media-manifest-signature.test.ts`，用 Node 内建 **Ed25519** 为严格规范化的原图/预览 SHA-256 清单做域分离签名，并用独立受信公钥验签。`scripts/media-verify.ts` 只有在明确提供清单+签名侧车+受信公钥且全部正确时才允许返回 `SIGNED_MANIFEST_MATCHED`；此前未签名 `--trusted-manifest` 命令已改为 fail-closed。单纯只读扫描仍可运行，但不声明签名可信。

**实测：** 新增 4 项签名负例后，`npm run test:embedded` **50/50 通过**；`npm run test:restore:embedded` 真实隔离 PostgreSQL 冷态恢复成功，同时验证完整签名成功、缺签名/替换签名和预览图被同大小篡改时 CLI 明确失败。签名用私钥仅为进程内的 Fixture，不是生产密钥；没有任何真实业务资料/供应商调用。ADR-018（Proposed）和恢复规程已记录信任来源、历史版本重放、生产私钥轮换/吊销及备份一致性缺口。

**下一执行点：** 在单独授权的环境补 `pg_dump`/`pg_restore` 全库恢复，设计实际公钥固定、私钥托管和签发流程、可靠快照与回滚检测；真实模型与费用仍需明确额度后验收。不得宣称生产备份完成。保留既有未提交工作区；用户负责 C 盘，本任务不处理。


## 2026-11-14：P1 实机隔离验收已通过；增加无需 Docker 的可复现测试入口

收尾：`npm run test:ui` 独立 Chromium Fixture **1/1**，API/Web typecheck 与生产 build 通过；README 已补 Windows/D 盘 Docker-free 测试入口。测试成功状态限于内部预览环境。

项目内已有 `@embedded-postgres/windows-x64` PostgreSQL **17.10** 二进制，现新增 `scripts/test-embedded-postgres.mjs`、`scripts/test-embedded-restore.mjs` 与 package.json 的 `test:embedded`、`test:e2e:embedded`、`test:restore:embedded` 三个脚本。Windows/D 盘专用：只在本项目 `.local/embedded-postgres-17-test/` 建立一套可复用、有归属标记、密码本地保护的隔离 PG 集群，随机本机环回端口，测试各自创建并清理 `commerce_test_*` 数据库；完成后以 `pg_ctl` 精确停止本项目专属 PG。没有安装新的系统软件、启动 Docker、触碰用户业务库或真实图片供应商。

**实际验证：** `npm run test:embedded` 完整后端含 P0/P1 实际 PostgreSQL **46/46通过**（含 007 迁移拒绝旧重复任务、P1 私有媒体真文件恢复/哈希对比、UNKNOWN 只读快照租户范围）；`npm run test:e2e:embedded -- --workers=1` Chromium **11/11 通过**。`npm run test:restore:embedded` **冷态物理复制/恢复演练通过**：只读复制已停止的测试 PGDATA 为独立来源，在测试数据库生成真实图像文件和 UNKNOWN 费用证据，停写后复制数据库与媒体至另一独立实例，恢复检查记录数/租户隔离/UNKNOWN reserve/原件+预览 SHA-256，并故意篡改同大小预览验证哈希差异。恢复演练临时源、目标、媒体目录在确认 PG 停止后自动清理；可复用集群约 59MiB 保留。相关事实见 VALIDATION/RUNBOOK_LOCAL/MEDIA_BACKUP_RECOVERY。

**剩余门槛：** 内置包没有 `pg_dump`/`pg_restore` 二进制，本轮**没有**逻辑备份恢复验证；冷态拷贝不替代生产在线一致性备份、跨机器灾备、独立签名清单、真实模型质量/供应商账单对账或正式店铺权限。ADR-017 仍 Proposed、产品仍为 0.1 内部预览。保留全部 dirty worktree、未提交推送；C 盘由用户自行处理，本轮不检查、清理或迁移。


## 2026-11-14：P1 PostgreSQL 媒体与 UNKNOWN 对账集成测试已补，环境尚不可运行

按 AGENTS 接手后，Git main `7307445` 与 `origin/main` 同步，现有 Tauri、Medusa、P0 和 P1 dirty 文件均原样保留。本地 Docker Engine 不在线，本地 PostgreSQL TCP 端口拒绝连接，因此本轮**没有在真实 PostgreSQL 运行集成测试**，也未启动系统服务或清理任何系统缓存。

在已有 `tests/catalog-image-worker.test.ts` 后追加一个只在 `commerce_test_*` 隔离测试环境执行的集成测试：使用测试 Fixture 创建两个草稿和图片任务，用单事务构建合法 `UNKNOWN` attempt 与 2468 微美元内部 reserve，调用 `inspectScopedImageTasks` 验证任务汇总、`partial_scan`、跨租户不受影响、只读不改变状态/费用以及 ID 不外泄。上轮图片原件+生成媒体的双 SHA-256 恢复集成测试仍保留待执行。新增用例严格 TypeScript 检查、API/Web 项目 typecheck 通过；**10/10 离线回归通过**。这不证明真实 SQL 已通过，不证明供应商账单、正式全库恢复或生产上线。C 盘问题由用户自行处理，本轮没有检查或操作。


## 2026-11-13 夜：P1 分租户只读对账快照适配器

新增 `scripts/image-reconciliation-snapshot.ts` 与 `tests/image-reconciliation-snapshot.test.ts`：接收调用方已经授权的组织/工作区 UUID，在 PostgreSQL REPEATABLE READ READ ONLY 事务中只读取 `CATALOG_IMAGE_GENERATION` 任务和 attempt，使用参数化租户/空间过滤、最大500任务的有界查询，对敏感请求键和供应商操作引用只取得“存在性”标识，返回无 ID 的聚合结果及 `partial_scan` 标记，不写状态、不触碰模型。独立离线模拟查询与费用/媒体测试 **10/10 通过**，新模块严格 TypeScript 检查通过；尚未连接真实 PostgreSQL 验证执行 SQL，也没有开放 HTTP/MCP 对账权限。当前仅为运营工具的内部基础模块，不是已完成供应商账单对账。


## 2026-11-13 夜：P1 图片费用与 UNKNOWN 只读预检基础

已新增 `scripts/image-reconciliation-preflight.ts` 和 `tests/image-reconciliation-preflight.test.ts`，作为不依赖数据库/Provider 的**纯函数预检层**：按 bigint 检查内部 budget/spent/reserved 与已结算 attempt 成本、attempt 序列和 REQUEST_KEY 存在性，对 UNKNOWN 缺预留/最后一次 attempt 状态/Provider-Model 外部边界证据给出异常代码；仅输出聚合问题数，不输出 task id、provider operation ref 或密钥。**任何 UNKNOWN 都仍需人工/供应商凭据对账；所有预算/成本输出均不代表供应商发票，也不提供自动重试或结案。**

本轮本地运行离线 `image-reconciliation-preflight` 4 项+媒体恢复/清单 3 项，合计 **7/7 通过**；项目 API/Web typecheck、新模块严格类型检查通过。此功能尚未接入正式数据库查询、管理 UI 或对账写入，不会操作用户素材、供应商或真实店铺；P1 仍未完成。继续保护上一轮 P0/P1 与现存 dirty 工作区，C 盘由用户处理、未检查或清理。


## 2026-11-13 晚：P1 私有媒体恢复清单契约（无供应商费用）

新增 `scripts/media-manifest.ts` 严格的双文件 SHA-256 备份清单生成/解析/比对，`media:verify` 支持显式只读 `--media-root` 与 `--trusted-manifest`；同时强化媒体审计的 UUID 路径预校验。离线文件恢复 + 清单模块 **3/3 测试通过**，独立 TypeScript 检查通过，未接触正式数据库/用户原图/真实模型。清单含内部对象标识，需要由独立受控备份系统加密和签名，本项目尚未实现自动备份、pg_dump/pg_restore 或生产可信快照。现有 PostgreSQL 媒体恢复集成回归已补清单断言但尚未运行。C 盘由用户自行处理，本轮不操作或检查；P1 仍进行中，详见 MEDIA_BACKUP_RECOVERY 与 VALIDATION。


## 2026-11-13：P1 私有媒体恢复准备（无需真实模型费用）

新增 `scripts/media-integrity.ts` 只读 DB↔文件完整性审计与 `npm run media:verify -- --read-only` 显式执行入口；检查 `media_assets` / `generated_media_versions` 中的原件与预览对象键、常规文件及 symlink 边界、原件 SHA-256、两者字节数并计算双文件哈希，输出仅统计摘要，不公开媒体/组织路径。超过扫描条数直接失败，不会把抽样当成全部通过。当前数据库未存预览 SHA-256，因此只有与备份源的双哈希清单对比才能识别相同大小的预览损坏；在线校验不保证一致性快照。

`tests/media-integrity-offline.test.ts` 离线复制/恢复与篡改/缺失/非法对象键/条数上限测试 **1/1 通过**，运行后删除该测试新建的精确媒体目录。已在 `tests/catalog-image-worker.test.ts` 增加隔离 PostgreSQL + 真实 `GeneratedMediaService.persist` 媒体恢复演练，**尚未在数据库运行**。新增 `docs/MEDIA_BACKUP_RECOVERY.md` 定义完整备份、哈希清单、恢复边界和人工授权。独立 TS 检查、API/Web 生产构建通过。当前 C 盘仅约0.79 GiB，Docker Engine 未就绪；不启动高风险容器/清理共享缓存。生产 DB + 私有媒体全量恢复、供应商真实计费与结构保真仍未验收，ADR-017 保持 Proposed。

## 2026-11-13：E2-01b P0 图片任务重复执行防护已通过隔离验收

在同步的 main `7307445` 本地工作区完成：`AgentTasks.create` 对 `CATALOG_IMAGE_GENERATION` 获取同草稿 `FOR UPDATE` 事务锁，并检查组织/工作区/草稿的活跃图片任务；另增 `007_agent_image_task_active_guard.sql` 局部唯一索引，防止不同 Idempotency-Key 或绕过 API 的重复任务。冲突返回 `409 IMAGE_TASK_ALREADY_ACTIVE`；相同 Key 仍原样幂等重放，已完成/明确终止的任务可生成新版本。锁定状态包含 QUEUED/RUNNING/WAITING_RETRY/WAITING_CONFIRMATION/UNKNOWN。迁移发现旧重复任务直接失败，**不自动删除或改写历史**。

**实际验收：** 新增并发与迁移回滚负例后，隔离 PostgreSQL 单测 **34/34 通过**；预编译 API + Chromium 单 Worker 的完整 `npm run test:e2e -- --workers=1` **11/11 通过**；独立 UI Fixture **1/1 通过**；API/Web typecheck 与 build 已通过。真实 PostgreSQL 测试库及媒体由脚本删除，未触碰演示数据库、用户文件或真实店铺；详见 VALIDATION。早期本日文档中的 E2E/内存阻塞属于历史记录，已在本次连续启动 Docker→准备测试 DB→运行 E2E 的流程中解决。

**当前阶段仍是内部预览，不是产品上线：** 尚未使用真实图片模型校验结构保真与供应商实际账单/部分成功对账；未验收生产迁移（尤其历史重复任务排查）、对象存储与私有媒体备份恢复、正式身份/额度/审计及真实平台官方授权。ADR-017 维持 Proposed，OS-01 Medusa 仍是隔离研究候选，未经批准不会改主架构。

## 2026-11-13：E2-01b 浏览器 UI 冒烟与 UNKNOWN 保护补验收

经核实 UI 存在 UNKNOWN 图片任务可手动再次创建的漏洞，已在 CatalogStudio 将待对账任务禁用生成按钮并显示原因。新增 `npm run test:ui` 独立 Chromium/React 实际界面冒烟测试（全部 API 和生成图为明确 Fixture），**1/1 通过**：原图保存门槛、主图/详情图切换、图片解码、逐版本人工确认、确认请求 If-Match/幂等键、刷新后 UNKNOWN 禁止再次生成。修正两条历史 Playwright 文字断言；新增正式数据库 E2E 图片页面测试待运行。API/Web typecheck、build、格式/差异检查均通过；此前后端隔离 32/32 通过。

**正式 E2E 仍未验收**：Docker Desktop 在本轮重试报 Image API 502，此前 Node Zone Allocation 与 Docker Go OOM 已归档；测试在数据库/页面断言前被环境阻断。没有通过真实模型质量、真实数据库浏览器组合回归、真实店铺或发布验证。保持 E2-01b 内部预览/待完整验收与 ADR-017 Proposed；Medusa 继续隔离候选，未进主系统。详见 VALIDATION。

## 2026-11-13：E2-01b 商品 AI 图片生成现有代码与安全验收（未完结）

基于同步后的 main `7307445`，已核实 006_generated_media、OpenAI 图片编辑 Provider、后台 Worker、私有媒体版本/受限预览、IMAGE/DETAIL_IMAGE Artifact 与人工确认实际存在，过期的“图片尚未接入”文案已在 README、API_DESIGN、IMPLEMENTATION_SCOPE、RUNBOOK_LOCAL 更正。复用已有工作流和版本输入，不改正式商品/平台发布权限。已修复两次外部编辑的 429/5xx 自动重放隐患：现在进入 UNKNOWN 保留费用预留；输出缺图不能标为成功。新增3项 Fixture 负例后 `npm test` 32/32 通过，`npm run typecheck` 通过；见 docs/VALIDATION.md 与 Proposed ADR-017。

浏览器 E2E 尚未完成。Playwright 缺少 Chromium 组件已通过官方安装解决，但测试 webServer 启动遇到 Node 内存分配失败；再次调试 Docker Go 进程也出现内存分配失败。本机可用提交/虚拟内存不足，未通过浏览器 10 项 UI 断言。测试专属数据库/媒体已自动清理，没有改演示数据、真实平台或其它工程缓存。**当前可标为 E2-01b 后端 Fixture 回归通过，不能标最终交付或真实模型效果通过。** 后续恢复内存环境后完成 UI 回归、真实模型保真/费用/备份验收。OS-01 Medusa 仍为独立 Proposed 候选，未进入生产架构。


## 2026-10-27：OS-01 Medusa 独立 POC 真实库存与数据库权限（仍为候选）

隔离实验固定 Medusa 2.22.0，现包含 Product、Inventory、Stock Location。已两次运行临时 PostgreSQL 完成迁移与真实商品、选项/变体/SKU、库存项目、仓库及库存数量的创建读取；隔离容器由测试脚本清理。TypeScript 检查与本地适配器 3/3 权限回归通过。在临时独立映射表启用 PostgreSQL RLS，并用非超级用户角色验证跨组织/工作区读不可见、跨组织写入被拒绝；这**不是 Medusa 原生 Product/Inventory 表的 RLS 或生产 Membership 集成**。

此前 MODULE_NOT_FOUND 已定位：MedusaApp 在**初始化 Link 模块**时尝试加载未安装的 @medusajs/medusa/link-modules，并捕获警告，实际基础 CRUD 可执行；并非先前判断的关闭异常。官方原生 ProductVariant↔Inventory Link 尚未验收，不能用 POC 映射替代。许可证扫描覆盖锁文件中 636 个依赖节点；@medusajs/framework、types、utils 的安装版 LICENSE 明确包含 MIT 与 Enterprise 专有材料，商业发行前需逐文件权利审查。详情见 OPEN_SOURCE_FEASIBILITY 与 experiments/medusa-kernel/README.md。ADR-016 保持 Proposed，业务代码/数据库未迁移，E2-01b 仍是产品功能执行指针。

## 2026-10-25：AI Commerce 相似项目调研与 Medusa POC

新候选已记录在 OPEN_SOURCE_FEASIBILITY：Agentful（MCP 商家操作面，源码/许可证尚待核实）、eCommerce-Skills（MIT 技能库）、AI-Cross-Border-Ecommerce-Agent-Toolkit（MIT 声明但随附原始 SOP PDF 需单独核权）、alex-hahn/agentic-commerce（MIT 安全授权参考）、anlan-dev/cross-border-ai（GPL-3.0）及 ACP 协议。结论为分层复用，不用 Skills 仓库替代平台，不将 GPL 代码直接纳入闭源内核。

Medusa POC 位于 experiments/medusa-kernel，锁定 @medusajs/product、@medusajs/inventory、@medusajs/framework 2.22.0；Product/Inventory 模块包 npm 元数据标注 MIT。POC typecheck 通过，边界测试 3/3 通过，隔离 PostgreSQL 中真实迁移、Product create/read 与 Inventory item create/read 已通过，跨组织/工作区/撤权拒绝测试通过（scope 映射为内存 POC，不代表数据库级隔离）。模块关闭时出现 MODULE_NOT_FOUND 堆栈，生命周期异常仍待定位，故 POC 尚未完整验收。未改主项目依赖/业务数据库，真实平台写入仍关闭；E2-01b 仍是产品功能的原执行指针。

## 2026-10-23：OS-01 商业开源底座候选（Proposed，非已迁移）

新增 OPEN_SOURCE_FEASIBILITY 与 Proposed ADR-016。Medusa MIT Commerce Modules 为 Product/Inventory 独立实验首选，Vendure/现有自研对照，Chatwoot 为独立客服候选；尚未完成指定版本与传递依赖许可核查或实际模块集成。已 npm ci 并通过 npm run typecheck；Docker Desktop Engine 未就绪导致 local:setup 失败，数据库 POC 尚未执行。E2-01b 图片代码存在但仍须按原指针完成隔离回归验收，真实平台写入未开放。

## 2026-10-03：E2-01a 已验收，执行指针转 E2-01b

E2-01a 已按 ADR-015 接通真实商品视觉字段 Provider/Worker 边界：AgentTask 固定制作草稿输入版本后读取私有原图，Provider 返回结构化标题、分类、说明、attributes、unknowns 与 evidence，结果以不可变 FIELD_DRAFT/PROVIDER_RECEIPT Artifact 保存。商品中心会读取能力状态、创建任务并轮询持久化结果；生成内容只作为待确认建议，用户点击“应用到草稿”后仅填入标题/分类/说明，价格、SKU 和平台写入均不由 AI 自动改变。OPENAI_API_KEY/AI_MODEL 未配置时不领取任务、不伪造执行。

验证：`npm test` 27/27、`npm run test:e2e` 10/10、`npm run typecheck` 通过；`@commerce/api` 与 `@commerce/web` 分别 build 通过。测试 Provider 为 fixture，不调用真实 OpenAI。一次全 workspace build 因既有 contracts workspace 没有 build script 退出 1，实际 API/Web 构建均已单独复验通过。费用字段当前采用可配置 reserve 估计做预算保护，并明确不是供应商发票/正式计费。

当前唯一执行指针：E2-01b——接图片生成/编辑 Provider，建立版本化私有生成媒体及主图/详情图预览确认；必须保留真实商品主体、输入版本、来源、Provider/Model 和 UNKNOWN 恢复边界。E2-01 仍为 DOING，真实平台发布/自动客服不在当前切片。

## 2026-10-03：E1-01b 已验收，执行指针转 E2-01

已新增 ADR-014 与 005_agent_tasks：真正的 AgentTask/attempt/Artifact 与人工 catalog task 分离；AI 任务创建时固定 catalog_task_versions 的 input_version/input_digest/plan_version，保存任务级预算、attempt、Provider/Model 来源和追加式 Artifact 版本。内部 Worker 使用短租约和稳定 request_key；prepareExternalCall 原子记录外部执行边界并再次检查创建者 Membership。边界前崩溃可按已知失败安全重试，边界后结果不明进入 UNKNOWN 并保留预算预留，必须对账后才能继续。

当前公开 API 只增加 AgentTask 创建/列表/详情；创建 QUEUED 任务不会调用真实模型。验证期间发现并修复两处真实缺陷：agent_artifacts.source_refs 需显式 JSON 序列化；UNKNOWN 成功对账进入严格结果 schema 前需剥离 state。恢复 Docker/PostgreSQL 后，npm test 25/25、npm run typecheck、npm run build 均通过，OpenAPI 成功生成 38 operations；隔离测试库和测试媒体目录正常清理。

当前唯一执行指针：E2-01——接入真实图像/字段生成 Provider、把生成图片纳入版本化媒体/Artifact，并完成成果编辑确认与费用/失败恢复闭环。E1-01/E1-01b 已 DONE，但这不表示真实模型、真实平台发布或自动客服已经交付。


## 2026-10-03：E1-01a 素材与制作草稿持久化已验收

Owner：当前实施 AI；关联 P-12/P-15；依赖 E0-01、R0-02；设计依据 ADR-013。新增私有原图/预览、制作草稿与版本快照；支持保存未完成资料、刷新恢复、修改和移除当前素材。每任务8张、每张10MiB；图片实际解码、工作区隔离、CSRF、幂等、版本冲突与配额检查已覆盖。原件不覆盖，历史保留；普通保存不触发 AI。

2026-10-03 补修保存成功后的草稿下拉框竞态：当前草稿直接由保存回执渲染，不依赖最近列表及时返回。即使列表刷新失败，仍显示已保存草稿并可继续编辑。浏览器10/10通过（f9bdfde2-6097-43b0-ba12-4a64bc677fe4），包括中文名、刷新恢复、无变更保存不增版本、同名新建、移除、390px布局与原有审批/导出。后端20/20的2026-09-30证据与本轮类型/构建记录见 VALIDATION。004迁移已核实存在；上次中断测试库与素材目录均已不存在。

下一唯一执行指针：E1-01b——真实 AI 任务/成果持久化契约与执行恢复，随后进入 E2-01 图文生成。当前 catalog-tasks 只有 NEEDS_INPUT 人工制作进度；尚无生成任务、生成图/字段 Artifact、真实平台发布或自动客服。E1-01整体仍为 DOING。生产对象存储、扫描隔离、原生客户端与Windows重新打包不在本切片验收范围。



## 2026-09-30：深色界面、精灵日常动态与测试隔离

用户最新授权优先于下方历史黑白灰方案：深石墨底、暖白文字、淡紫主操作、暖金待确认提示；无绿色主题。工作台保持经营/任务/审批总览，商品中心保持左资料右图片。

E1-UI5 已实现：midnight.css 统一六中心、表单、审批和伙伴浮层；EmployeeHome 增加真实状态概览；workPet.css 增加待机张望、轻浮与缓慢星环流光。工作、等待、完成、异常仍跟随原有状态；暂停与系统减少动态效果覆盖新增动画。页面未执行 AI 时，不显示虚构进度。

R0-02 已完成：npm test / npm run test:e2e 经 scripts/test-runner.ts 创建独立 commerce_test_<随机值> 数据库，自动迁移/样例初始化，结束只清理本次创建的临时库。测试配置不回落至 .local/runtime.json；拒绝演示库、生产模式、远端与连接参数覆盖。浏览器测试独立使用 4101/5174，拒绝复用已有服务。真实模型凭据不带入测试。

证据：12 项后端/保护测试通过（f86fb084-dd69-456e-b4e7-b709891b80bb）；9 项浏览器回归通过（c4677f50-eefd-4c34-afb4-ef96f2702485），覆盖审批导出、工作流、MCP、手机与精灵暂停/减少动态。测试前后演示库 15 张业务表的行数及内容摘要相同。桌面总览、商品双栏、390px 手机和客服截图已审阅；补修客服空态与次要文字深色对比度。

当前下一任务为 E1-01：商品素材上传、任务与成果持久化；然后 E2-01 图文生成。真实图片生成、自动填资料、平台发布和自动客服仍未接通，不能标记交付。主服务仍为 5173/4100，本轮恢复 Docker 与本地开发服务。Web/桌面共享源码已更新，未重新生成 Windows 安装包，原生移动 UI 未同步。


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


更新：2026-09-28。阶段：**0.1 本地内部预览已实现，验收与生产基座待完善**。用户已授权持续实现，依据 ADR-008/010/011；原有 Proposed ADR 保留历史，不伪造单独评审记录。

## 实际已实现

- 本地 Git 仓库、npm workspace、React Web、NestJS API、PostgreSQL 三份迁移、Docker Compose 和 CI 配置。
- 商品建档、版本冲突、分离审批、人工发布包、租户/工作区过滤、CSRF、撤权和审计。
- 文本知识录入/负责人发布；商品与客服建议共用 Provider 适配器，校验来源与引文；未配置模型时不生成。
- 固定 catalog-review/v1 工作流：预检、等待审批、发起人恢复、幂等人工导出。不是通用工作流编辑器。
- 独立 stdio MCP：商品/运行状态只读工具、24 小时凭据、撤销与调用审计。不是远程 MCP 服务。
- Windows 未签名本地预览安装包存在；移动商品列表、搜索、详情与审批代码以及 Android/iOS JS 导出产物存在。macOS/移动原生包和真机未验收。

## 本轮收尾

修复 AI 导航残留标记导致的无障碍名称偏差；修复工作流后发布记录不刷新的问题；修复矮窗口侧栏退出按钮不可达。补充浏览器工作流与 MCP 凭据生命周期回归。命令与结果见 [VALIDATION](VALIDATION.md)。

## 明确未完成

正式 OIDC/PKCE、成员管理、完整响应契约、通用 worker/outbox 投递、向量检索与文件上传、真实模型质量评测、市场分析、真实平台连接、收费与生产部署均未验收。CI 文件存在不代表远端 CI 已运行。Web 手机尺寸测试不代表原生移动验收。

## 最新产品方向（2026-09-28 20:37）

用户明确 AI 员工主操作入口：图片→主图/详情图/发布字段→用户确认→授权发布；已发布商品优化、可见自动客服和店铺数据分析。已完成 E0-01 需求与交互规格修订（AI_EMPLOYEE_PRODUCT、ADR-012）；现已按用户“先把 UI 做好”完成 E1-UI 界面切片；图片生成、任务持久化与真实店铺/消息执行未实现，不能将 UI 预览认作目标业务交付。

## UI 优先实施（20:48 用户授权）

已落地六中心导航、AI 任务输入/本页图片预览、真实待审批成果卡与工作流动态；客服接待现场空态/知识建议切换、市场/数据缺数据态、三平台店铺接入状态。复用既有商品、审批、知识、MCP 与发布记录；没有修改数据库或外部接口。7 项浏览器回归通过，构建成功，桌面/手机截图已检查。详情与边界见 [UI_IMPLEMENTATION](UI_IMPLEMENTATION.md)。

## 唯一下一执行指针

TASKS 的 **E1-01：商品素材上传与持久化任务成果**。R0-02 测试隔离已完成并验证，旧演示库历史数据保留；正式身份基座仍依 M0-02 完成。平台授权、Apple 构建/签名资源分别记录在 G0-03、M0-05，不阻止无外部副作用的内部开发。

## 风险与技术债

- Windows 预览包加载回环 API 的 Web 构建；不包含后台、数据库或生产登录。
- AI 适配器测试使用假 provider，不等于真实模型已验证。
- API 文档为预览，响应 schema 尚不完整。
- 固定工作流只有有限恢复语义，通用崩溃恢复及故障分类仍需补齐。
- Git 尚无初始提交；没有远端归属/分支保护证据。

