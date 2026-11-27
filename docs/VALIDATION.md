# VALIDATION — 本地预览验证记录

## 2026-11-14 夜：v3 逻辑备份 Ed25519 完整性与防回滚验收

**收尾实测（2026-11-14 夜）：** `npm run build`（API tsc/Web Vite 1594模块）通过、Prettier 新增代码检查通过、`git diff --check` 返回0（历史 LF/CRLF 警告，无校验错误），D盘本项目隔离 PostgreSQL 已停止；冷态/逻辑恢复沙盒与 v3 离线临时测试目录均不存在。保留约 59.67MiB 可复用隔离 PostgreSQL 及 74.90MiB 官方已验来源 PostgreSQL 17.12 CLI。原有 dirty main 全部保留；未 commit/push/发布、未访问 C盘/真实店铺/付费 Provider。

- 新增 `scripts/logical-recovery-checkpoint.ts`、`tests/logical-recovery-checkpoint.test.ts`：`PGDMP` 格式识别、流式 SHA-256/字节数上限100GiB、非普通文件/软链接拒绝，签名域 `AI-COMMERCE-OS/LOGICAL-RECOVERY-CHECKPOINT/3`，绑定逻辑 dump、签名媒体清单、范围、备份 ID、generation。v3 不复用 v2 `postgres-pgdata-cold` 结构。
- 第一轮离线测试有 **4项失败**，原因是测试夹具的虚构文件长度超出100GiB安全上限，修正夹具后完整签名相关 `18/18` 通过；严格 TS 类型检查通过；未放宽上限或删用例。
- `npm run test:restore:logical` **通过**：真实隔离 PG17.10 + 官方已验来源17.12 `pg_dump -Fc/pg_restore`，在新 `commerce_test_*` 恢复后执行带签名的 `media:verify --logical-*`，完整文件、签名、媒体和独立高水位通过；真实 dump 改字节被 `LOGICAL_CHECKPOINT_ARTIFACT_MISMATCH` 拒绝；签名有效但 generation 11 低于 policy 12 被拒绝；缺签名三件套被拒绝。此前所有业务表/UNKNOWN/租户/媒体双 SHA-256 回归继续通过，冷备恢复脚本也通过。
- `npm run test:embedded`：真实隔离 PG **64/64通过**；`npm run test:e2e:embedded -- --workers=1`：构建 Web + Chromium **11/11通过**；API/Web typecheck 通过。生产构建/格式检查单独留最终收尾记录。
- **限制：** 依然没有数据库+媒体同时刻的可靠运营切点或复原源关联证明；读取/验证与恢复之间存在可能被改写的备份文件风险，生产应先固定不可变/受控快照并从同一受信 staging 恢复；无真实密钥或公钥发布、跨机灾备、实际模型调用。测试密钥为进程临时 Fixture。



## 2026-11-14 晚：PostgreSQL 17.12 CLI 来源校验与真实 `pg_dump/pg_restore` 演练

- 供应：官方 `https://get.enterprisedb.com/postgresql/postgresql-17.12-1-windows-x64-binaries.zip`、对应官方 `.zip.sha256` 经 HTTPS 获取，ZIP SHA-256 为 `a2cd8a774389347b70be7748ac4a37ef43cb6ee539c5fc3e85ae264b15e4a04c`，**校验通过**；ZIP 长度 **386263884字节**。仅解压 `pgsql/bin` 68 个命令行程序及 DLL，共 **78539410字节**，双方 `--version` 为17.12。ZIP 在验证完成后清理，未全盘安装、未写 C盘。
- `npm run test:pg-client:verify`：复用目录校验通过。`npm run test:restore:logical`：两次独立完成（均 exit 0）：当前隔离 PG17.10 独立恢复数据库中 `pg_dump --format=custom` 生成 `PGDMP`、`pg_restore --single-transaction --exit-on-error` 导入新随机数据库，全 public 表名/行数一致、`UNKNOWN` task/attempt state+reserve 正确、租户隔离及媒体清单双 SHA-256 匹配。对真实 dump 等长篡改后 SHA-256 不同；完成删除本次测试库与冷态恢复沙盒。先前冷态物理恢复功能仍通过。
- 仅为 **同一隔离 PG 服务上的另一个数据库**做逻辑恢复，不是另一台服务器的跨机灾备；图片文件本身不包含在 dump 中，而是依赖独立媒体备份。完整运营备份必须建立可靠 DB 快照/媒体切点、加密和备份签名/高水位管理。v2 目前只签署冷 PGDATA，不适用于该 dump。未调用真实 AI 模型、未接入用户/演示/生产库。



## 2026-11-14：P1 数据库冷备字节 + 媒体 v2 联合签名与负例

- 新增 `scripts/database-backup-fingerprint.ts`：已停止 PGDATA 的真实相对文件名、内容 SHA256、字节长度和总文件数确定性摘要。扫描限 100,000 文件/目录和 100GiB；拒绝软链接、存在 `postmaster.pid`、缺 `PG_VERSION` / `global/pg_control`。**不能对运行中的 PGDATA 使用或冒充在线快照**。新增 `scripts/database-bound-checkpoint.ts` v2 域分离签名绑定 PGDATA 指纹+媒体清单摘要、范围、backup_id、generation 与独立高水位。
- `node node_modules/tsx/dist/cli.mjs --test tests/database-bound-checkpoint.test.ts tests/backup-recovery-checkpoint.test.ts tests/media-manifest-signature.test.ts`：**13/13 pass**；新文件和 CLI `tsc --noEmit --strict`：**通过**。
- `npm run test:restore:embedded`：**通过**，使用 D盘真实隔离 PostgreSQL 冷态复制+独立恢复，先确认源与恢复 PGDATA 字节指纹一致，再运行 CLI v2：完整签名通过、篡改**已停止测试备份**的 PG_VERSION 单字节导致 `DATABASE_CHECKPOINT_ARTIFACT_MISMATCH`、签名合法但 generation=11 低于外部 policy=12 导致 `DATABASE_CHECKPOINT_ROLLBACK_DETECTED`，原测试文件恢复，临时沙盒清理。原有媒体签名/图片预览等长篡改负例也保留并通过。
- `npm run test:embedded`：**59/59 pass, 0 fail**，新建 `commerce_test_*` 自动迁移/seed/清理；`npm run test:e2e:embedded -- --workers=1`：Chromium **11/11 pass, 0 fail**，隔离测试库和媒体清理；API/Web 生产构建与严格 TypeScript 检查通过。本轮仅单独运行 v2 静态严格类型检查，不把其当生产备份验收。
- **未实现/未验证：** `pg_dump`/`pg_restore` 逻辑备份；在线/跨机原子备份，PGDATA 与私有媒体时间切点一致性；真实生产密钥、公钥独立分发和高水位的持久推进；已连接数据库实例与冷备物理目录的字节级来源关联；实际模型/Provider 发票与真实店铺发布。仍是 0.1 内部预览。


## 2026-11-14：E2E 使用构建后的 Web 预览服务（稳定性改进）

**收尾补验收：** 本轮在修改测试 runner 后重新执行 `npm run test:embedded`，真实隔离 PostgreSQL **55/55 通过**；`npm run typecheck`、`npm run build`、Prettier 与 `git diff --check` 均通过（Git 有历史 LF→CRLF 规范化警告，但无差异检查错误）。再次确认本轮创建的 3 个 `commerce_test_*` 独立数据库对应媒体目录均不存在，测试专属 PostgreSQL 已停止，冷态恢复沙盒不存在；保留约 **59.59 MiB** 项目内可复用 PostgreSQL 目录和必要 Playwright 测试报告。无正式发布、提交或推送、未处理 C 盘。

**已实施：** D盘项目隔离 `npm run test:e2e:embedded -- --workers=1` 默认设置 `COMMERCE_E2E_COMPILED_API=1`、`COMMERCE_E2E_BUILT_WEB=1`。`scripts/test-runner.ts` 每次运行浏览器测试之前重新编译现有 API 和**当前 Web 源码**（构建子进程明确 `NODE_ENV=production`），重用 `apps/web/dist` 而非新建缓存目录。Playwright `webServer` 使用 `vite preview --strictPort --host 127.0.0.1 --port 5174`，`apps/web/vite.config.ts` 让 preview 使用与 dev 相同的仅本地 `/api` 代理。日常 `npm run dev` 及常规未设置 `COMMERCE_E2E_BUILT_WEB` 的调试测试仍使用原开发服务器模式，未改变业务路由、权限或断言。

**实测：** 改造后完整真实隔离 PostgreSQL + Chromium **11/11 通过（两次连续独立执行，各自重新建库/迁移/seed/清理）**；单独 `npm run typecheck` 通过，第二次 Web 生产构建包约 **298.54 kB JS / 56.16 kB CSS**。第一次编译继承 `NODE_ENV=test` 形成约606.85kB的非生产规格 JS，已限定构建子进程环境为 `production` 并用第二次全通过复验。Playwright 不含任何测试重试/跳过，仍使用单 Worker 并真实断言。

**剩余风险：** 过去使用 Vite dev 服务时曾有 `Failed to fetch` 和 5174 端口拒绝连接，曾经复跑通过；本轮的构建预览方案减少 HMR/转译开销，但尚无证据证明旧故障的唯一根因，长期稳定性仍需观察。不会以改端口/自动重试掩盖未来失败。所有真实店铺/供应商模型调用依旧关闭；P1 生产备份与实际费用验收尚未完成。


## 2026-11-14：P1 防旧合法备份重放检查点（当前验收）

- 本轮完整回归结论（2026-11-14）：`npm run test:embedded` 在 D盘真实隔离 PostgreSQL **55/55 通过**；`npm run test:restore:embedded` 冷态恢复 + 新检查点版本门禁通过；`npm run typecheck`、`npm run build` 和 Prettier / `git diff --check` 通过。Chromium E2E 本轮首次 **4/11通过，余7失败**：第5项客服知识建议出现 `Failed to fetch`、后续前端服务端口5174拒绝连接，原因**尚未最终定位**；随后该知识用例在新隔离库**单项1/1通过**，再重跑完整 Chromium E2E **11/11通过**，独立数据库/媒体均自动清理。保留失败记录，不能抹去首次不稳定性或宣布已修根因。未修改业务 UI/API 来绕开断言。


- 新增 `scripts/backup-recovery-checkpoint.ts` 与 `tests/backup-recovery-checkpoint.test.ts`。检查点绑定 scope UUID、backup UUID、精确十进制 generation 字符串及媒体清单摘要，使用与媒体清单不同的 Ed25519 签名域；外部受信 policy 约束 `minimum_generation` 及可选备份 ID。算法/版本/额外字段/非法 UUID/不规范数字均拒绝。签名有效≠备份最新，policy 若过期也不能防回滚。
- 离线检查点 5/5 通过，联合旧的媒体签名/清单测试 11/11 通过；独立 TypeScript 严格检查通过。首次测试发现自建 UUID 正则少一段，修正后11/11通过，未隐藏失败。
- `npm run test:restore:embedded` 在真实隔离 PostgreSQL 冷态副本中**通过**：新 CLI 参数与外部最低版本为12的夹具检查点可匹配；改为合法 Ed25519 签名的旧版本11，CLI 拒绝并报 `RECOVERY_CHECKPOINT_ROLLBACK_DETECTED`。仍验证普通清单签名和媒体内容哈希。
- 未运行正式业务库、未新增或修改生产签名私钥、没有向真实供应商发请求。**不包含数据库 dump/restore 和备份数据内容摘要绑定**；生产可信高水位/公钥的存储、签名版本撤销和回滚政策需要另案授权验收。


## 2026-11-14：Ed25519 清单签名与真实隔离恢复联调

- 新增 `scripts/media-manifest-signature.ts` 使用 Node 内建 Ed25519 对严格清单 schema 版本化域分离签名，`tests/media-manifest-signature.test.ts` 用仅在进程内存在的 Fixture 键验证4类负例：清单哈希篡改/重排/注入、错误受信公钥/伪造签名、算法降级/错误版本、非 Ed25519 密钥。`media:verify` 在提供 `--trusted-manifest` 时强制同时提供 `--manifest-signature` 与 `--trusted-public-key`；无签名旧模式 fail-closed，不打开危险写入权限。
- `node node_modules/tsx/dist/cli.mjs --test tests/media-manifest-signature.test.ts tests/media-manifest.test.ts tests/media-integrity-offline.test.ts` **7/7 通过**；新增模块严格 TypeScript 检查通过，标准 API/Web typecheck 通过。
- `npm run test:embedded` **50/50 通过，0失败**（本地复用 PG 17.10，隔离 `commerce_test_*` 自动清理，包含此前全部 P0/P1 SQL 回归与4个新增签名测试）。
- `npm run test:restore:embedded` **通过**：隔离 PostgreSQL 冷态物理副本+合成原件/预览真文件恢复；对独立签名侧车执行实际 CLI 验签，原件+预览完整可返回 `SIGNED_MANIFEST_MATCHED`；缺签名、替换签名、以及只改同尺寸预览字节时 CLI 非0退出且无法宣称成功；独立测试副本在停止 PostgreSQL 后清理。
- **未验证/未实施：** 真实备份控制面、生产 Ed25519 密钥发行与安全托管、受信公钥的独立分发/轮换/吊销、防合法旧清单重放、逻辑 `pg_dump/pg_restore`、生产在线一致性快照、跨机器灾备、收费图片模型/供应商发票。此前 11/11 Chromium E2E 仍为上轮真实通过记录，未假称本轮重新运行。当前仅内部预览。


## 2026-11-14：P1 无 Docker 真实数据库/浏览器与冷态物理恢复实测

- 收尾补验收：`npm run test:ui` 独立 Chromium Fixture **1/1 通过**（商品图片主图/详情预览、人工确认、UNKNOWN 禁止新建）；`npm run typecheck`（API+Web）通过，`npm run build`（API+Web）通过。此 UI Fixture 仍全部使用模拟 API/图片，不可冒充真实模型。

- 环境：Windows 11、本项目 D 盘，`node_modules/@embedded-postgres/windows-x64/native/bin` 提供 PostgreSQL **17.10** 的 `postgres.exe`/`initdb.exe`/`pg_ctl.exe`（均成功返回版本）。新增 `scripts/test-embedded-postgres.mjs` 通过 `pg_ctl` 只管理当前项目 `.local/embedded-postgres-17-test/data`，端口仅在 127.0.0.1 随机选取，验证 PGDATA 身份；将 TEMP/TMP/TMPDIR 指向 D 盘项目内，API/AI 模型密钥置空。内置包**未提供** `pg_dump.exe`/`pg_restore.exe`。
- `npm run test:embedded`：**46/46 pass, 0 fail**（真实隔离 PostgreSQL，包含本轮前一直未跑的 `tests/catalog-image-worker.test.ts` P1 私有媒体副本/缺失/等长篡改校验、UNKNOWN scoped REPEATABLE READ READ ONLY SQL 及租户隔离；并覆盖 007 索引迁移安全）。两次独立执行均通过，最新运行约 10.6s；迁移与种子完成，临时数据库/媒体自动删除。
- `npm run test:e2e:embedded -- --workers=1`：**Chromium 11/11 pass, 0 fail**（商品/媒体/审批/移动/宠物/MCP），最新运行约27.3s；独立 PG 数据库与媒体自动清理。第一次全量 E2E 曾在 Vite 连接 5174 前失败11项；随后单项调试 1/1、完整 E2E 两次 11/11 通过。Vite 单独就绪探针返回 HTTP 200，**未充分证明首次失败的唯一根因**，不删除这段失败记录。
- `npm run test:restore:embedded`：**独立冷态物理恢复演练通过**（再次通过脚本原生命令入口）。先确认项目复用 PG 集群已停止，复制 PGDATA 到本轮独立来源并启动，运行 001–007 迁移及本地开发种子，写入合成图片的 media_assets 与 UNKNOWN agent_task/attempt、内部预留 2468 微单位；验证源媒体扫描清单；停止来源 PG 后再复制**完整测试数据库数据目录与私有媒体**到独立恢复目录并启动，检查商品行数、UNKNOWN 状态/余额、其它租户无 UNKNOWN、原件和预览双 SHA-256 及同大小预览损坏被清单检出，随后精确停止 PG 并清理本轮源/恢复沙盒。
- 一次冷态脚本因 Windows 子进程继承输出管道而卡住：精确对本轮 `physical-restore-drill/source-data` 调用 `pg_ctl stop`，修复为等待 `exit` 而非 `close`；确认唯一标记/无正在运行 PG 后，只删除本次错误演练的**55.45MiB** 封闭源副本，随后测试通过。正式脚本成功后自动清理新副本。可复用隔离 PG 主集群约59MiB保留，不清空缓存或用户文件。
- **未验收：** `pg_dump/pg_restore` 逻辑备份、生产不停机/一致性快照、加密与独立可信签名、跨机器运行、实际图片模型及供应商发票计费、正式业务库/电商平台发布。C盘由用户自行处理，本轮未做磁盘清理/迁移。


## 2026-11-14：P1 PostgreSQL 媒体/费用集成回归准备（未跑数据库）

- 检查 Docker Engine：本机 Docker Desktop Linux daemon 无可连接 pipe；仅通过本地 TCP 探测 `.local/runtime.json` 目标为 `127.0.0.1` 的 PostgreSQL 端口，返回 `ECONNREFUSED`。没有启动 Docker、写入既有数据库、运行迁移或访问业务数据。
- 实际修改：`tests/catalog-image-worker.test.ts` 新增 P1 `inspectScopedImageTasks` 实际 SQL/隔离范围回归：2 条测试图片任务、原子构造 UNKNOWN+attempt/reserve Fixture、跨租户读数隔离、扫描超过上限明确标记、只读不修改内部费用、汇总不泄露 tenant/task ID。该用例**已编译，未在 PostgreSQL 运行**；上轮加入的 P1 媒体私有文件恢复用例同样尚未运行。
- 已通过：`node node_modules/tsx/dist/cli.mjs --test tests/image-reconciliation-preflight.test.ts tests/image-reconciliation-snapshot.test.ts tests/media-integrity-offline.test.ts tests/media-manifest.test.ts`：**10/10、0 失败**；`npm run typecheck`：API/Web 通过；`tsc --noEmit --strict --experimentalDecorators --emitDecoratorMetadata ... tests/catalog-image-worker.test.ts` 严格静态检查通过。
- 仍未验证：独立 PostgreSQL 上的集成测试（含真实 SQL 与媒体文件恢复）、pg_dump/pg_restore 完整恢复、生产级快照、供应商实际开票和人工 UNKNOWN 对账。前轮 P0 的 34/34 + Chromium E2E 11/11 是此前已通过证据，**并非本轮重测**。


## 2026-11-13 夜：P1 范围化只读数据库快照模拟验证

- 新增 `scripts/image-reconciliation-snapshot.ts` 和 `tests/image-reconciliation-snapshot.test.ts`：参数化 scope 和 limit（最多500项），只读重复读事务，attempt 的请求标识/供应商操作引用只取布尔存在性，查询失败 ROLLBACK，且不在返回值中泄漏租户、task ID 或密钥；扫描超限明确 `partial_scan`，防止误称所有任务已查。
- 执行 `node node_modules/tsx/dist/cli.mjs --test tests/image-reconciliation-preflight.test.ts tests/image-reconciliation-snapshot.test.ts tests/media-integrity-offline.test.ts tests/media-manifest.test.ts`：**10/10 通过、0失败**（4 对账规则 +3 快照模拟 +3 媒体恢复）。新增 TS 严格类型检查通过。所有测试只使用模拟数据库或测试拥有的本地媒体，不接触真实账本。
- **未验证范围**：PostgreSQL 上真实 SQL/租户隔离、权限接入、真实供应商发票、UNKNOWN 对账和全库恢复；本轮未运行 Docker 或数据库集成测试。


## 2026-11-13 夜：P1 图片费用/UNKNOWN 只读预检本地回归

- **已创建文件：** `scripts/image-reconciliation-preflight.ts`、`tests/image-reconciliation-preflight.test.ts`。仅内存计算、不访问数据库、不读取实际账单、不泄露提供商密钥/operation ref、不执行 reconciliation 或重试。覆盖 UNKNOWN 状态、预留和外部边界缺失、attempt 序号/数量、内部成本合计及 bigint 精度/预算超额，明示 invoice_verified=false。
- 执行 `node node_modules/tsx/dist/cli.mjs --test tests/image-reconciliation-preflight.test.ts tests/media-integrity-offline.test.ts tests/media-manifest.test.ts`：**7/7 通过、0失败**。新增模块严格 TypeScript 检查、项目 `npm run typecheck`（API/Web）通过；没有运行 Docker 或 PostgreSQL 端到端测试。前轮历史 P0 34/34、E2E 11/11 的结果不是本次重测。
- **限制：** 未从数据库读取快照、未验证跨租户授权和实际 PG 聚合、未获得供应商实际发票/操作回执、未在真实项目中解除任何 UNKNOWN，也未进入正式商用计费。只读聚合结果不应被称为费用对账完成。用户自行处理 C 盘，本轮没有检查/清理它。


## 2026-11-13 晚：P1 双文件可信清单离线回归

- 真实修改：新增 `scripts/media-manifest.ts` 的确定性原件/预览哈希清单、严格 JSON 校验、重复/缺失与异物检测、只输出匹配统计；CLI `--trusted-manifest` 与 `--media-root` 只读入口；媒体扫描先拒绝非法数据库组织/媒体 UUID 后才可访问磁盘；测试也加入等长预览损坏的清单比对。
- 实测 `node node_modules/tsx/dist/cli.mjs --test tests/media-integrity-offline.test.ts tests/media-manifest.test.ts`：**3/3 通过**；独立 TypeScript 检查通过。未调用外部模型，没有连接业务数据库。隔离 PostgreSQL 的 `GeneratedMediaService.persist` 联合媒体恢复测试已加新断言但**尚未执行**；旧 P0 后端 34/34、E2E 11/11 仅为前轮通过记录。
- 未完成：可靠一致快照、清单的外部签名与加密、真实 pg_dump/pg_restore 到第二个隔离库及权限/UNKNOWN/成本状态恢复、供应商实际账单。恢复规程见 `docs/MEDIA_BACKUP_RECOVERY.md`；本轮不检查或处理由用户自行负责的 C 盘。


## 2026-11-13：P1 媒体完整性审计与隔离恢复准备（阶段性）

- 新增 `scripts/media-integrity.ts`、CLI `scripts/media-verify.ts` / `npm run media:verify -- --read-only`：从 `media_assets` 与 `generated_media_versions` 只读查询私有媒体引用，校验原件/预览路径是否被篡改，拒绝 symlink、检查双方字节数与原件 SHA-256、计算预览 SHA-256 指纹供备份比对。默认超过1万条记录直接失败而非误报全面通过。CLI 仅打印聚合数量/错误类型，不写或删除数据。**未在真实演示/生产 DB 运行 CLI。**
- `node node_modules/tsx/dist/cli.mjs --test tests/media-integrity-offline.test.ts`：**1/1 通过**；模拟数据库行与 D 盘项目 `.local` 下全新测试媒体文件复制/恢复，验证双哈希清单、等长原件篡改、同大小预览篡改须对比清单、缺失预览、非法路径、扫描超限。测试新建的 `.local/p1-media-audit-offline` 精确目录已删除。**未使用用户原图。**
- 在 `tests/catalog-image-worker.test.ts` 新增基于隔离 PostgreSQL、现有上传 API 与 `GeneratedMediaService.persist` 的恢复负例，但**尚未运行**；此前 34/34 后端与 11/11 浏览器通过记录来自前一轮，不能视为包含该新用例。
- 新增 `docs/MEDIA_BACKUP_RECOVERY.md` 作为未获生产授权的恢复规程，要求完整 DB/媒体快照、全文件哈希、独立恢复数据库与权限/审计校验。当前 DB 未保存预览哈希，只有 live 数据库大小检查不能检测同尺寸预览内容损坏。在线扫描无原子快照保证。
- 已通过独立 TypeScript 静态检查（媒体审计、CLI、离线测试）、`npm run typecheck`（API/Web）与 `npm run build`（API/Web）。C 盘最后检查约 **0.79GiB**，D 盘约25.07GiB；Docker Engine 未连接，避免因 C 盘不足触发容器再次崩溃；未清理共享依赖、缓存或历史数据。**尚未完成 pg_dump/pg_restore、真实模型调用、供应商账单/UNKNOWN 对账、生产恢复演练。**

## 2026-11-13：E2-01b API 图片防重复任务 P0 最终隔离验收

- 收尾实测：API/Web 测试端口 4100/4101/5173/5174 均未监听；`test-results` 留存 9 个验收文件、合计约 2.781MiB（含必要 Playwright 截图，未删）。`.local/test-media/commerce_test_21cf8e8e43acb617` 为 2026-10-03 旧遗留（约 0.004MiB，不属于本轮自动生成数据库），归属待核实，未删除。本轮手动清理量为0、未测量释放字节；三个本轮独立测试库及同名媒体目录均由测试脚本自动清除。Docker Desktop 的 Engine 在验收后再次失联，未将此归结为测试失败，也未尝试修改全局 Docker/系统资源。


- 基线 Git main `7307445`（与 origin/main 同步），**所有变更只在未提交本地工作区**。P0 修改：`AgentTasks.create` 的草稿行事务锁/活跃图片任务检查，409 `IMAGE_TASK_ALREADY_ACTIVE`；`007_agent_image_task_active_guard.sql` 对组织/工作区/草稿建立活跃图片任务局部唯一索引，状态 QUEUED/RUNNING/WAITING_RETRY/WAITING_CONFIRMATION/UNKNOWN。保留既有 CatalogService 的相同 Key 幂等响应；终态后仍允许再次生成新版本。
- `npm test`：隔离 PostgreSQL **34/34 通过，0 失败**。新增案例覆盖两个不同 Key 并发只能建1单、直接数据库绕过 API 重复插入遭 SQLSTATE 23505、相同 Key 重放、跨租户 404、RUNNING/UNKNOWN/WAITING_RETRY 409、SUCCEEDED 后可以创建新版本。新增迁移安全负例：在隔离事务中 DROP INDEX + 构造旧重复记录，执行 007 必须报错；ROLLBACK 后唯一索引仍存在、只保留原单，未清理任何旧数据。
- 完整 `npm run test:e2e -- --workers=1`：**Chromium 11/11 通过，约31.2秒**（含 `tests/browser/catalog-images.spec.ts` 的实际 API 登录、素材保存和 Fixture 成果确认）。运行使用 `COMMERCE_E2E_COMPILED_API=1`，同一 PowerShell 流程先启动 Docker、再 `npm run local:setup`，避免容器停用时 PostgreSQL `127.0.0.1:55439 ECONNREFUSED`。这是第一次成功完成完整11项数据库 E2E，不能归因于预编译必然治愈内存问题；没有对比基准。
- 独立 `npm run test:ui`：Chromium 真实 React 页面 + 模拟所有 API/图片，**1/1 通过**（含390px窄屏），不使用数据库/Provider。API 与 Web 的 `npm run typecheck`、`npm run build` 通过。测试执行没有真实 OpenAI 图片 API、账单或真实店铺写入。
- 两轮数据库单测的临时库 `commerce_test_df514b34872218e7`、`commerce_test_39668325961b2e82` 和 E2E 临时库 `commerce_test_bdb4a02ff9bad42d` 均按测试脚本自动删除；对应独立媒体目录也已删除。C 盘一度剩余0导致 StorageFull，复查恢复至约6.17GiB，Docker 启动后曾测3.34GiB；未清理用户文件、Docker 共享卷或任何全局缓存。
- **未验收：** 真实模型生成质量及实物保真、两次外部编辑的供应商级请求幂等/实际费用与 UNKNOWN 对账、原图+数据库+私有媒体的一致性备份/恢复、生产环境旧重复任务迁移预检及正式商用上线。旧 2026-11-13 “E2E 未通过”记录仅是历史中间状态，以本段最新证据为准。

## 2026-11-13 E2-01b：不依赖 Docker 的真实浏览器 UI 冒烟验收

- 修复页面逻辑缺口：图片生成任务为 `UNKNOWN` 时，`apps/web/src/CatalogStudio.tsx` 现在**禁用新建图片任务**，明确显示“图片任务待对账，暂不可再次生成”。此措施配合 Worker 的 UNKNOWN 保留预算/不自动重试，防止用户通过 UI 重复触发可能已计费的任务。
- 纠正已有 Playwright E2E 的旧界面断言：`tests/browser/catalog-materials.spec.ts`、`employee-ui.spec.ts` 不再期待已经废弃的“AI 图片生成待接入”“暂未生成图片”。新增 `tests/browser/catalog-images.spec.ts`，待真实数据库 E2E 环境稳定后跑完整 UI + 真实后端/模拟生成成果结合回归；**此文件还未运行通过**。
- 新增完全隔离的 `npm run test:ui`：Playwright + Chromium 真浏览器只启动 Vite 前端（端口 5181），挂载同一个生产 React `CatalogStudio` 组件。`tests/ui/catalog-studio.spec.ts` 对所有 API 与图片使用明确的测试 Fixture；不访问任何真实租户、用户、数据库、AI Provider 或店铺。第一轮因对拼接的预览文案进行严格整句匹配失败，定位为测试定位器过窄后改用实际的 `.canvas-label` 组件定位；**最终复验 1/1 通过（约 6.5s）**。实际覆盖原图保存前按钮禁用、保存后任务创建、主图/详情图解码与切换、分角色单独版本确认、Idempotency-Key 和 If-Match 请求、刷新后 UNKNOWN 禁用、390px 窄屏无水平溢出，确认只调用一次生成任务。
- 正式 `npm run test:e2e` **仍未通过**：本轮使用 Docker 同进程再试，出现 Docker Desktop Image API 502；这是前轮 Node Zone Allocation 失败、Docker Go OOM 后的新环境阻断。检查时空闲物理约 3.33 GiB、空闲虚拟约 1.96 GiB；没有进入正式 E2E 页面断言。现保留原标准 E2E 配置，额外提供 `COMMERCE_E2E_COMPILED_API=1` 选项：隔离测试 runner 先编译最新 API，再让 Playwright 启动预编译 JS，减少运行时 tsx 转译占用；此选项本轮因 Docker 提前失败，**尚未验证其实际效果**。
- 本轮 `npm run typecheck`、`npm run build`、Prettier 目标检查及 `git diff --check` 均通过；后端隔离测试 **32/32** 为此前本日已经取得的通过记录，本轮没有再次运行数据库后端测试。Playwright 下次成功运行已自动清理失败截图目录，`test-results` 仅保留约45字节的测试运行状态文件；浏览器/依赖/编译缓存保留复用，未修改共享应用、Windows 分页文件、Docker 卷或用户数据。


## 2026-11-13 E2-01b：图片生成 Worker 安全回归与当前未验收事项

- 基线 Git：main `7307445`，上游 README/架构图已安全 fast-forward；保留此前 Tauri、开源选型、Medusa POC 和 workflow 未提交修改。本次只改图片 Worker 安全策略、补测试、更新状态与协议文档，没有引入 Medusa 到正式 API，也没有提交/推送。
- 复核现有功能：`006_generated_media.sql`、OpenAI 图片编辑 Provider/Worker、`generated_media_versions` 私有原件/WebP 预览、按角色追加版本、`agent_artifacts` 关联、人工确认、租户隔离均已有代码，旧文档说“图片未接入”已经过时。
- 修复 **两次外部图片编辑调用的重复收费/重复执行风险**：429/5xx 不能证明第一次编辑未执行，所以改为 UNKNOWN 并保留预算 reserve，禁止自动重试。若 Provider 不恰好返回 MAIN_IMAGE 和 DETAIL_IMAGE 各一张，也进入 UNKNOWN，不错误标成功或保存半套媒体。明确的非 429 4xx/结构错误依旧按已知非重试失败。新增 3 个 Fixture 回归，覆盖 429/503 UNKNOWN 禁止重放、缺角色不产生虚假成果、无原图零费用失败。
- `npm run typecheck`：API/Web 均通过。**`npm test`：32/32 项隔离后端测试通过**（原29项+新增3项）；测试库 `commerce_test_20491cc7ab0874cd` 和专属媒体目录已由测试脚本删除。测试使用 Fixture，不调用真实 OpenAI，不产生供应商费用。本轮最终 `npm run build` 已通过：API TypeScript 构建成功，Web Vite 1594 modules transformed、构建成功。
- 浏览器测试 **尚未通过**，不可写成 10/10：第一次尝试因为 Playwright v1243 Headless Shell 缺失，所有用例在浏览器启动前失败。已完成 `npx playwright install chromium`，对应 Chrome 和 Headless Shell 已安装到默认可复用缓存。重试后 `npm run test:e2e` 在 Playwright 启动测试 webServer 时因 Node `Zone Allocation failed - process out of memory` 异常退出；再次降低 Node 堆限制并尝试单 worker，Docker Compose 的 Go 进程也因内存分配失败退出。现有电脑约 15.69 GiB 物理内存，检查时可用物理约 3.49 GiB，可用虚拟约 1.68 GiB。**未通过浏览器页面断言**，不属于已定位的业务功能断言失败。Vite Web 和 API 单独启动均正常（按测试超时安全结束），Docker 的临时测试数据库和媒体在两次已创建的运行中都清理成功。
- 由于第三方容器/全局资源仍在使用，本轮**不修改 Windows 分页文件、不关闭其他应用、不清理 Playwright 全局缓存、Docker 卷或其他项目依赖**。下一次在可用提交内存充足且 Docker 稳定后，先执行 `npm run local:setup`，再运行原样 `npm run test:e2e`，补 E2-01b 商品主图/详情图预览/人工确认的 UI 回归；不得删除测试或放宽权限以伪造通过。
- 产品化遗留：真实 OpenAI 图片模型调用/主体结构一致性、人审 UX、实际供应商价格和部分成功账单对账、私有媒体备份恢复/对象存储、生产身份与平台官方授权尚未验收。ADR-017 标为 Proposed，E2-01b 为后端基本闭环已验证、端到端未验收。


## 2026-10-03 E2-01a：商品视觉字段生成与人工确认

- `npm test`：27/27 通过；隔离库 `commerce_test_2810c0e72002da4f` 与对应测试媒体正常删除。新增两项 Fake Provider 回归，覆盖固定 catalog input 版本、私有原图读取、Provider 边界、FIELD_DRAFT/PROVIDER_RECEIPT 来源、预算 reserve，以及无原图时在外部调用前失败且费用为 0。未使用真实 OpenAI 密钥。
- `npm run test:e2e`：10/10 通过；隔离库 `commerce_test_3bda05e102b61bce` 与媒体目录正常删除。既有素材保存/刷新恢复、审批导出、工作流、MCP、AI 伙伴、桌面与移动页面均未回归。
- `npm run typecheck`：API/Web 均通过；最终前端 AI 字段面板、任务轮询与应用建议逻辑已包含在该次检查。
- API build：`npm run build -w @commerce/api` 通过。Web build：`npm run build -w @commerce/web` 通过，Vite 1594 modules transformed。
- `npm run build --workspaces` 真实失败：Web 和 API 已成功构建，随后 npm 因既有 `packages/contracts` 没有 `build` script 返回 1。该命令不是项目约定的根 `npm run build`，且没有暴露 E2 代码错误；保留记录，不通过修改 contracts 掩盖。
- E2-01a 的“费用”仅为 `AI_FIELD_RESERVE_USD_MICROS` 配置的内部预算 reserve/扣减估计，默认 500000 微美元；不是供应商账单或正式计费。Provider 原始 usage 保存在 receipt，生产成本核算仍待实现。
- 当前真实 Provider 只有字段/视觉理解适配器；测试只证明契约与恢复闭环，不证明真实模型质量。图片生成/编辑、生成媒体版本、主图/详情图仍属于 E2-01b。

## 2026-10-03 E1-01b：AI 任务运行时与恢复契约

- `npm test`：25/25 通过；独立临时库 `commerce_test_c96ec8ec59b359a3` 完成迁移/seed/回归后正常删除，对应测试媒体目录也正常清理。新增覆盖固定 catalog input 版本与摘要、租户隔离、幂等创建、预算/重试、Artifact 来源、租约过期、UNKNOWN/reconciliation、外部调用前安全重试、撤权前置检查及 MCP 拒绝访问。
- `npm run typecheck`：通过，API 与 Web TypeScript 均无错误。
- `npm run build`：通过；API tsc 成功，Web Vite 1594 modules transformed，生产构建成功。
- `node node_modules/tsx/dist/cli.mjs scripts/generate-openapi.ts`：通过，`docs/openapi.json` 生成 38 operations。
- 首次业务回归为 23/25：暴露两处真实缺陷。其一，node-postgres 将 JS 字符串数组按 PostgreSQL array 编码，导致 `agent_artifacts.source_refs` 写 jsonb 失败；改为显式 JSON 序列化。其二，UNKNOWN 成功对账将判别字段 `state` 继续展开给 strict `agentAttemptResultInput`；改为先剥离 state 再映射到 outcome。修复后同一断言全量 25/25 通过。
- 更早两次 `npm test` 未进入测试用例，原因是 Docker/PostgreSQL 尚未运行；恢复 Docker Desktop 与项目 compose 后重新验证成功。保留这些失败作为环境证据，不冒充业务失败。
- E1-01b 不调用真实模型、不生成真实商品图、不执行平台写入。测试 Provider/Model 均为 fixture；E2-01 才接真实图像/字段生成与成果确认。

## 2026-10-03 E1-01a：素材与制作草稿收尾

- 浏览器10/10，26.7s；Job f9bdfde2-6097-43b0-ba12-4a64bc677fe4。临时库 commerce_test_40b54ca12916cbf9 及对应素材目录正常清理。覆盖中文文件名、保存/刷新恢复、修改/移除、无变化保存不增版本、同名新建、列表刷新503时当前草稿保持可用、390px布局，以及原有审批/导出、工作流、MCP与精灵状态。
- 类型检查通过：74d4c2ea-d925-4039-a042-4f8e8b3013f3。API/Web构建通过：50347c4d-22b3-4fac-b05a-2ddffeef24d2（API tsc、Web Vite均成功）。
- 后端20/20的前次已确认结果：6f713bdf-75fb-404a-8743-ef08c913befc（2026-09-30）。图片类型/解码/体积、私有预览、原件SHA、版本快照、CSRF/撤权、跨租户/同组织跨工作区、MCP拒绝、并发幂等、八图/空间配额均通过。本轮素材后端文件未改；只修Web选择框及回归用例，未无故重复全套后端测试。
- 桌面与手机截图 test-results/materials-restored.jpg、materials-mobile.jpg 已直接审阅，布局完整、深色风格延续、无横向溢出。
- 只读核实演示库已应用004_catalog_materials；前次中断的 commerce_test_53431b346554e9d9 库和对应媒体目录均已不存在。没有重置演示数据。
- 真实失败记录：前次 JSON 字段顺序误判造成多余版本已改逐字段比较；恢复的旧浏览器错误记录显示保存回执与最近列表异步更新导致下拉值短暂为空，本轮改为直接渲染当前草稿并通过503负例验证。前次Docker运行一小时超时、连接中断和当前早期docker info Job lost均不计通过；环境恢复后重新验证成功。
- 原图/人工草稿为本切片交付；AI图文生成、成果执行状态、生产对象存储/扫描隔离、Windows重新打包和移动原生验收仍未完成。历史章节按当时情况保留，以最新章节为准。



## 2026-09-30 E1-UI5 / R0-02

- npm test：12/12，通过独立临时库执行，数据库创建/清理均成功。Job f86fb084-dd69-456e-b4e7-b709891b80bb。
- npm run test:e2e：9/9（16.1s），使用4101/5174和新临时库，审批/导出、工作流、MCP、六中心、小屏、精灵暂停与减少动态通过。Job c4677f50-eefd-4c34-afb4-ef96f2702485。
- npm run typecheck：通过，e46157ef-7226-43d8-ad53-d8280a3cde4b。npm run build：通过，4d9a8f10-59c1-4418-81f9-c35a6b0cf3ab；最终文字色修订后另执行 Web build。
- 演示库15表行数及排序后的行摘要在浏览器回归前后完全一致。未删除既有演示记录。
- .local/midnight-overview.jpg、midnight-catalog.jpg、midnight-mobile.jpg、midnight-support.jpg 为本机实际页面截图，已审阅；空审批/空任务与客服/数据页次要文字追加验证。
- 初次失败为 Docker 未启动；恢复后后端通过。隔离浏览器首次因 Windows localhost/IPv6 监听与127.0.0.1探测不同而超时，显式 --host 127.0.0.1 修复后通过。保留真实失败原因，不算业务测试成功。
- 仅 Web/共享桌面源码验证；没有重新打包 Windows，未做原生手机和 macOS 构建。图像生成及真实平台写入未实现。



日期：2026-09-28。范围：R0-01 新页面回归与交接；不是生产/五端总体验收。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| npm test | 11/11 通过 | 7704abe7-0f5a-478c-ab7d-ea14d7f07c24；租户隔离、审批、CSRF、撤权、幂等、移动会话、知识/引用、工作流、stdio MCP |
| npm run test:e2e | 5/5 通过，5.6s | be9a5b49-76d0-4a30-a085-08246469bbde；商品审批导出、手机尺寸、知识发布/页面、工作流恢复下载、MCP 凭据生命周期 |
| npm run typecheck | 通过 | 1be81b47-143e-4d4b-b826-0d0937a151e6；后端与 Web |
| npm run build | 通过 | b2dc0fa7-3052-48c9-8ea9-55a8a8a3260b；最终源码 API tsc + Web Vite |
| Windows 既有包 | 文件存在，1,856,437 bytes | apps/desktop/src-tauri/target/release/bundle/nsis/AI Commerce OS_0.1.0_x64-setup.exe；本轮未重跑安装验收 |
| 移动既有导出 | dist/metadata.json 与 _expo 存在 | 仅确认产物存在；本轮未重跑移动构建，不能认作 APK/IPA/真机验证 |
| 工作区检查 | 未提交工程，无冲突 | 尚无 HEAD；tests/ 是正式回归用例，保留，不按临时文件删除 |

## 回归发现与修复

1. 知识库等导航被附加“建设中”的可访问名称导致定位失败：固定 aria-label，仅未开放市场分析保留状态标记。
2. 固定工作流成功后发布记录仍显示旧缓存：进入商品/审批/发布记录/概览时重新请求状态。
3. 矮窗口侧栏超出视口、退出按钮无法点击：增加侧栏纵向滚动并保持子元素尺寸。
4. 设置页不再硬编码模型“未配置”；实际可用状态由客服页面能力接口展示。

以上问题均先被浏览器用例复现，再修复；未以强制点击或放宽断言绕过缺陷。原始失败记录分别为 1837e471、c7011911 前缀的执行，最终结果以上表为准。

## 限制

本地测试仍写演示库，下一任务 R0-02 必须隔离。正式 OIDC、远端 CI、平台真实发布、实际模型质量、Apple/移动原生验收、安全与恢复演练未通过，不在本记录中冒充完成。dev 服务保留运行以供本地体验。此前对话的 npm audit 结果本轮没有重新核验。
