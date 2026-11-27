# TASKS — 开发顺序与验收

**工程流程调整（2026-11-16，已验收）**：`npm run check:quick` 仅复用 Web/API TypeScript 无输出检查，实际执行 PASS。此项不修改 P1 产品研发指针；业务安全、数据库恢复、真实平台接入及发布仍按下述任务门禁逐项验收。

## 2026-11-14 夜：P1 v3 逻辑备份联签（内部代码和恢复演练已完成）

**本轮已交付：** 独立 v3 检查点实现与 5项离线测试、`media:verify` v3 fail-closed 参数校验、真实 `PGDMP`→新测试库 `pg_restore` + 媒体签名/UNKNOWN+租户断言以及真实备份篡改、有效旧备份、缺参数负例。**实际通过：** 全隔离 PostgreSQL 后端 **64/64**、Chromium E2E **11/11**、签名相关 18/18 与实际逻辑恢复脚本。复用已有 D盘 Postgres 17.10 / 17.12 CLI，无新缓存/真实业务调用。

**下一工作指针：** 先设计并实证可靠的数据库与媒体同一切点/最小停写协议或统一快照；备份来源与恢复目标证明（优先新独立 PG 实例）、可防回滚的独立策略存储与密钥治理，配套恢复前不可变暂存、事务性恢复与失败回滚。生产部署和收费图片模型需专项授权。v3 验签成功不等于上述范围完成。



## 2026-11-14 晚：P1 真实逻辑备份与独立数据库恢复（隔离演练完成）

**完成：** 从官方 EDB 经 SHA-256 验证的 PostgreSQL 17.12 Windows CLI 提取本地 `pg_dump`/`pg_restore`，无需安装器/Docker；`npm run test:restore:logical` 两次通过。在隔离 PostgreSQL 17.10 内使用 `-Fc` 产生真 `PGDMP`，恢复到另一个随机新建 `commerce_test_*` 库，并比较完整 public 表集合/行数、UNKNOWN task+attempt 余额、租户和 media-assets 双文件指纹。故意篡改 dump 后校验哈希拒绝；结束只删除本轮临时库、备份及演练文件。物理冷备测试保持原入口不受影响。

**后续门槛（尚未完成）：** 逻辑 dump 的结构化可验证签名与备份身份/恢复版本绑定（不可偷改 v2 冷态 schema）；真实源库与媒体跨写入时点一致性、外部密钥及单调高水位、跨机器独立实例恢复、带授权的在线备份流程和运行恢复指标。真实模型图像保真/计费仍须先明确小额授权，禁止自动处理 UNKNOWN。正式生产数据库、用户照片和 C盘均不操作。



## 2026-11-14：P1 物理数据库冷备与媒体清单 v2 联合签名（本轮完成）

**已做且测试：** `scripts/database-backup-fingerprint.ts` 建立冷 PGDATA 完整字节清单摘要，`scripts/database-bound-checkpoint.ts` 新版 Ed25519 检查点绑定 DB 备份指纹与原图/预览媒体指纹。`media:verify` 可选择 v2 严格验证；独立公钥和策略仍必须从备份包外受信通道核实，v1 旧模式不宣称数据库认证。新增 v2 离线 4/4，现有隔离 PG 后端 **59/59**、冷态恢复含 DB 备份等长篡改/旧有效签名拒绝、Chromium E2E **11/11** 全部通过。只读流程，不生成生产签名密钥或操作真实数据库。

**下一个不能绕开的 P1 门槛：** 验证独立合法 `pg_dump` + `pg_restore` 创建的逻辑备份、真实内容摘要、恢复后的业务表和媒体源快照一致性；确认工具许可证/来源/成本和 D 盘资源，避免 C盘或全局系统改动。之后仍需外部可信公钥治理及防回滚高水位持久化/原子推进、在线一致性/跨机恢复及经明确额度授权的图片模型结构保真/供应商账单。冷 PGDATA 目录指纹校验不等于这些任务完成。


## 2026-11-14：E2E 使用构建后的 Web 预览服务（稳定性改进）

**已实施：** D盘项目隔离 `npm run test:e2e:embedded -- --workers=1` 默认设置 `COMMERCE_E2E_COMPILED_API=1`、`COMMERCE_E2E_BUILT_WEB=1`。`scripts/test-runner.ts` 每次运行浏览器测试之前重新编译现有 API 和**当前 Web 源码**（构建子进程明确 `NODE_ENV=production`），重用 `apps/web/dist` 而非新建缓存目录。Playwright `webServer` 使用 `vite preview --strictPort --host 127.0.0.1 --port 5174`，`apps/web/vite.config.ts` 让 preview 使用与 dev 相同的仅本地 `/api` 代理。日常 `npm run dev` 及常规未设置 `COMMERCE_E2E_BUILT_WEB` 的调试测试仍使用原开发服务器模式，未改变业务路由、权限或断言。

**实测：** 改造后完整真实隔离 PostgreSQL + Chromium **11/11 通过（两次连续独立执行，各自重新建库/迁移/seed/清理）**；单独 `npm run typecheck` 通过，第二次 Web 生产构建包约 **298.54 kB JS / 56.16 kB CSS**。第一次编译继承 `NODE_ENV=test` 形成约606.85kB的非生产规格 JS，已限定构建子进程环境为 `production` 并用第二次全通过复验。Playwright 不含任何测试重试/跳过，仍使用单 Worker 并真实断言。

**剩余风险：** 过去使用 Vite dev 服务时曾有 `Failed to fetch` 和 5174 端口拒绝连接，曾经复跑通过；本轮的构建预览方案减少 HMR/转译开销，但尚无证据证明旧故障的唯一根因，长期稳定性仍需观察。不会以改端口/自动重试掩盖未来失败。所有真实店铺/供应商模型调用依旧关闭；P1 生产备份与实际费用验收尚未完成。


## 2026-11-14：P1 备份检查点与独立高水位防回滚（隔离环境通过）

本轮完整回归结论（2026-11-14）：`npm run test:embedded` 在 D盘真实隔离 PostgreSQL **55/55 通过**；`npm run test:restore:embedded` 冷态恢复 + 新检查点版本门禁通过；`npm run typecheck`、`npm run build` 和 Prettier / `git diff --check` 通过。Chromium E2E 本轮首次 **4/11通过，余7失败**：第5项客服知识建议出现 `Failed to fetch`、后续前端服务端口5174拒绝连接，原因**尚未最终定位**；随后该知识用例在新隔离库**单项1/1通过**，再重跑完整 Chromium E2E **11/11通过**，独立数据库/媒体均自动清理。保留失败记录，不能抹去首次不稳定性或宣布已修根因。未修改业务 UI/API 来绕开断言。


本轮新增 `scripts/backup-recovery-checkpoint.ts`、`tests/backup-recovery-checkpoint.test.ts`：独立 Ed25519 域分离检查点签名绑定 `scope_id`、`backup_id`、字符串 `generation` 和**现有媒体清单内容的 SHA-256**。只有调用方从备份包**外部可信来源**给出 `minimum_generation`（可选 `expected_backup_id`）时，才能拒绝内容完好、签名合法却已过期的旧备份。外部基线/公钥不能在待恢复的同一可变备份目录中自我声明可信。

`media:verify` 在既有可选的已签名媒体清单模式外，增加更严格的 `--recovery-checkpoint`、`--checkpoint-signature`、`--trusted-recovery-policy` 三参数成组门禁；缺一个即失败。旧签名模式保留兼容，但输出不声称具有防回滚保证。**已通过：** 5项独立检查点负例、既有清单签名回归、D盘实际隔离 PostgreSQL 冷态恢复中“当前版本通过、旧版本虽有合法签名仍失败”的 CLI 联调。测试仅使用进程内临时 Ed25519 私钥，不产生任何正式签名密钥。

**仍不等于生产备份：** 高水位的独立持久化/原子更新/轮换与撤销尚未做，故本项目不会自动提升 `minimum_generation`；检查点当前只绑定媒体清单，不绑定真正 PostgreSQL 逻辑备份物理字节或一致性切点，不能证明数据库与图片同一快照。下一门槛：pg_dump/pg_restore 独立恢复、DB 备份内容摘要入签名上下文、备份控制面的外部信任与密钥治理、真实图片模型小额质量/实际发票。C盘由用户负责，保留所有未提交工作区。


## 2026-11-14：P1 签名备份清单可信性校验（内部机制完成）

**完成：** `scripts/media-manifest-signature.ts` 的 Ed25519 域分离签名/验签纯函数、严格 JSON 侧车解析及拒绝算法降级；`media:verify` 恢复模式升级为需要 `--trusted-manifest`、`--manifest-signature`、`--trusted-public-key` 三者同时存在。旧无签名恢复校验不再误报“可信”。新增签名用例4项，真实隔离 PostgreSQL 总回归 **50/50 通过**，冷态物理恢复演练及 CLI 缺签名/替换签名/预览数据篡改负例通过。ADR-018（Proposed）、RUNBOOK_LOCAL、MEDIA_BACKUP_RECOVERY 已记录迁移差异及限制。

**后续（尚未完成）：** 外部可信公钥固定、生产私钥托管/轮换/吊销与独立签发作业；防旧有效清单重放的备份序列/快照锚点；真正 PostgreSQL `pg_dump`/`pg_restore` 全库逻辑恢复及在线一致性备份；真实模型图像保真、供应商发票和 `UNKNOWN` 人工对账。**上述任一未通过前，不得宣称生产备份/实际计费验收。**


## 2026-11-14：P1 隔离数据库与冷态恢复演练验收完成（仍非生产备份）

**本次完成：** 复用项目已安装 PostgreSQL 17.10 Windows 二进制，新增 `scripts/test-embedded-postgres.mjs` 和 `scripts/test-embedded-restore.mjs` 的 Docker-free 测试入口；后端 **46/46**、Chromium E2E **11/11**，以及独立 PostgreSQL+真实图像 Fixture 的**冷态物理复制恢复**全部实际通过（见 VALIDATION）。测试独立数据库/媒体目录已清理，保留约59MiB可复用隔离 PG 目录。C 盘不由本任务处理。与先前“等待隔离数据库”的章节相比，本节为最新验收状态。

**后续 P1 P2 门槛：** 需要带合法授权的独立环境补真正 `pg_dump`/`pg_restore` 全库恢复、在线或停写一致性快照/加密及可信清单签名、跨机器与权限验收；还需在**明确最小付费额度**后进行真实图片 Provider 结构保真、两次图像编辑供应商账单和 UNKNOWN 证据核对。当前未开发线上备份功能、未执行生产迁移/发布，禁止自动清账或重发 UNKNOWN 请求。OS-01 Medusa 保持隔离研究，不擅改主架构。


## 2026-11-14：P1 数据库集成验收就绪（等待隔离 DB）

**本轮已完成：** 在 `tests/catalog-image-worker.test.ts` 加入真实 PostgreSQL `inspectScopedImageTasks` 的租户/工作区隔离、UNKNOWN 内部预算预留和 attempt 凭据存在性、有界扫描 `partial_scan`、无业务状态修改及输出脱敏回归；与此前已编写的 `GeneratedMediaService.persist` 原图/生成图完整性恢复负例一同纳入标准 `npm test`。静态类型检查通过、离线 10/10 通过。**本轮尚未运行含这两项的数据库 suite**：Docker Engine 不在线、PostgreSQL 不可达，无需为跑测试重新配置或操作用户的 C 盘。

**下一执行门槛：** 在已授权且稳定的**隔离**环境运行项目现有 `npm test`（`scripts/test-runner.ts` 只创建并清理新命名 `commerce_test_*` 库）并排查集成断言；再验证 `pg_dump` + `pg_restore` 到另一个独立恢复库，必须在已有可靠停写/快照和独立可信媒体清单条件下进行。真实模型、供应商账单、商用平台和正式数据仍不能被此测试替代；不得自动解除 UNKNOWN。


## 2026-11-13 夜：P1 有界只读对账快照

**已新增：** `inspectScopedImageTasks(pool, scope)` 限定组织+工作区 UUID 和不超过500任务，使用 REPEATABLE READ READ ONLY 快照，分别查询图片任务及其 attempt；不返回请求密钥/供应商引用，仅返回已检数量、异常类别与是否超过扫描上限。模拟数据库回归覆盖参数化 SQL、租户范围、超限、事务回滚与客户端释放；结合 P1 原纯函数与媒体离线共 **10/10 通过**。仍未使用真实数据库验证该 SQL，无对外接口/对账写权限。

**下阶段优先：** 在只对隔离 `commerce_test_*` 测试库操作的前提下补真正 PostgreSQL 查询/组织工作区隔离/UNKNOWN 余额一致性回归，再规划经授权管理工具与供应商凭据人工核对。不得把内部微单位预留当实际成本，或自动解除 UNKNOWN；C 盘由用户自行处理，不由本任务查改。


## 2026-11-13 夜：P1 UNKNOWN/图片费用预检纯函数（阶段完成）

**已实现：** `scripts/image-reconciliation-preflight.ts` 只接收已授权的任务和 attempt 状态快照，做 bigint 微单位精度、预算超额、内部已结算成本合计、执行记录序号、UNKNOWN 最后执行记录/Provider-Model/request key/预留存在性检查，输出无任务与凭据标识的异常摘要。**不读取/修改数据库，不发起模型调用、不自动重试、不对账结案；任何 UNKNOWN 仍须供应商证据与人工审批。** `tests/image-reconciliation-preflight.test.ts` 4/4 与现有离线媒体 3/3，合计7/7通过；完整生产账单/费用不因本次预检而得到认证。

**下一 P1 门槛：** 在独立隔离 PostgreSQL 中验证媒体/费用查询的真实字段、事务快照和租户范围，给管理人员设计需授权的**只读**对账队列视图（对敏感 request_key 只暴露是否存在），随后建立供应商实际账单和操作引用核对流程；不增加向普通 Web/MCP 暴露全租户/供应商凭据的接口。先完成备份与媒体联合恢复演练，再进入获批的小额真实图片质量/费用实验。用户负责 C 盘，本任务不触碰。


## 2026-11-13 晚：P1 恢复清单与校验入口

本地已新增 `scripts/media-manifest.ts` 可复用清单契约和只读 CLI `--trusted-manifest` / `--media-root` 支持，明确对象键为敏感信息、必须由备份系统独立验证清单来源，不能自认证。离线文件校验与清单负例 **3/3 通过**，无 Docker/模型/真实业务写入；数据库联合媒体恢复用例增加清单比对，**仍待隔离 PostgreSQL 实际执行**。下一 P1 门槛仍为受控数据库和媒体一致快照、全库 pg_dump/pg_restore 到独立实例、人工验收后再开放真实模型小额质量/费用实验。用户自行处理 C 盘，不由本项目任务清理或迁移系统数据。


## 2026-11-13：P1 只读媒体完整性与恢复预检

**已完成（非生产验收）：** 新增 `scripts/media-integrity.ts` / `scripts/media-verify.ts` 与 `npm run media:verify -- --read-only`；对真实媒体原件哈希/大小、预览大小/计算哈希、对象键/符号链接/缺失和扫描上限进行安全检查。新增不依赖 Docker 的 Fixture 恢复演练 **1/1 通过**，模拟等长篡改、预览等长损坏需双哈希清单对比、缺失及错误键。完整执行规程见 `docs/MEDIA_BACKUP_RECOVERY.md`；P0 的隔离后端34/34、浏览器11/11是上一轮已有通过证据，不是本轮重测。

**待完成 P1 验收：** 当 C 盘可用空间及 Docker 稳定后，运行新增 `tests/catalog-image-worker.test.ts` 中实际 PostgreSQL+生成媒体恢复演练并复测 API/Web；在授权的全新独立数据库完成 `pg_dump` + `pg_restore` 与原件/预览双哈希核验（不得覆盖现有库）；评估是否新增 preview_sha256 迁移，现阶段不擅自更改 Schema。后续真实 AI 图片调用/结构保真/实际计费/UNKNOWN 对账需明确费用、原图授权与预设额度后方可执行。**目前 P1 未完成，真实平台发布继续关闭。**

## 2026-11-13：P0 图片任务并发/UNKNOWN 防重复已通过（切换下阶段）

**已完成并验证：** 同制作草稿的图片任务事务串行、scope 检查和 `409 IMAGE_TASK_ALREADY_ACTIVE`，`007_agent_image_task_active_guard.sql` PostgreSQL 局部唯一索引，老数据重复时迁移 fail-closed；相同 Idempotency-Key 重放不受影响，终态后可追加版本。测试覆盖并发不同 Key、绕过 API 的重复写、跨租户不可见、RUNNING/UNKNOWN/WAITING_RETRY 拦截、SUCCEEDED 后重做、迁移对旧重复数据报错并事务回滚。**隔离后端 34/34、完整 Chromium E2E 11/11、独立 UI Fixture 1/1**，typecheck/build 均通过（见 VALIDATION）。本项 P0 在**内部预览和隔离测试范围**完成；不代表生产已部署。

**下一主线 P1：** 设计并经过用户授权后执行真实图片模型的小额度、可追溯实拍图质量评估（商品结构核对、费用估算与供应商对账，明确防重复/隐私约束），另验证私有媒体原件+数据库一致备份/恢复、部署历史重复数据预检与回滚预案。真实平台发布和自动修改店铺仍不授权；OS-01 Medusa 单独维持 Proposed，不能直接并入本项目 API。

## 2026-11-13：E2-01b 浏览器/UI 独立回归与恢复指针

已补 UI 对 `UNKNOWN` 图片任务的创建禁用和明确待对账提示，避免用户通过按钮重复计费。新增无 Docker 的 `npm run test:ui`（独立 Vite + Chromium，Fixture API/图片）**1/1 通过**，覆盖主图/详情图/人工确认/刷新恢复/UNKNOWN。新增正式数据库浏览器图片用例与修正旧文案断言，仍需在正式 `npm run test:e2e` 中执行。编译 API 作为可选低内存 E2E 启动模式 `COMMERCE_E2E_COMPILED_API=1`，未通过容器环境验证，不应称解决 OOM。

**下一执行指针：** 先稳定本机可用提交/虚拟内存与 Docker Desktop（不得擅改分页文件或杀其他应用），再重跑 `npm run local:setup`、`npm run test:e2e -- --workers=1`，检查新增真实后端浏览器图片用例。若默认 API 启动仍因 tsx 内存不足，可单独试编译 API 可选模式并记录对比。继续保留后端 32/32 的独立通过证据、UI Fixture 1/1 的独立通过证据，**两者不能合称完整 E2E**；通过后才考虑真实模型质量/成本/备份/多租户生产审查。OS-01 Medusa 选型仍 Proposed。

**P0 权限/费用门禁遗留：** 现阶段 UNKNOWN 禁用只覆盖可见 UI；审查 `AgentTasks.create` 时发现新 Idempotency-Key 的直接 API 创建路径尚未检查同一租户、工作区、制作草稿和意图是否已有 QUEUED/RUNNING/WAITING_RETRY/UNKNOWN 任务。下一轮必须在事务内做并发安全去重/状态门禁并补跨租户及未知结果负例，**不能把 UI 入口禁用视为 API 级重复计费保护已完成**。

## 2026-11-13：E2-01b 后端补验收 + 浏览器阻塞（优先级 P0）

E2-01b 现存图片 Provider/Worker、私有生成媒体与人工确认功能已核查；加入保护：两次顺序编辑可能部分成功后出现 429/5xx，此时 UNKNOWN 保留预算、不自动重放；缺主图/详情图不标成功。新增3项负例，隔离后端 32/32、TypeScript 检查通过。ADR-017 Proposed，README/RUNBOOK/API/实现范围文档已同步。

**下一步 P0：** 在不关闭他人软件、不擅改 Windows 分页文件、不删除缓存的前提下解决测试环境提交内存不足，确保 Docker 稳定；重新运行原样 `npm run test:e2e`，核对商品中心真实 UI 的主图/详情图切换、图片预览、确认、未配置 Provider/移动端状态。当前 Playwright Chromium 已安装，阻塞在测试 webServer Node/Go 内存分配，尚未执行页面断言。之后再评审真实模型质量、预算/账单对账、恢复/备份与生产商用合规。**不提前推进电商真实平台自动发布**，并行 OS-01 Medusa 仅隔离试验，不能替换现有数据域。


## 2026-10-27：OS-01 变体/库存/RLS 与依赖许可证实验

已给 Medusa 2.22.0 隔离实验增加 Stock Location、商品选项及 SKU 变体、库存位置/库存数量真实 CRUD，临时 PostgreSQL 级 RLS 跨组织/空间拒绝验证，适配器测试 3/3、typecheck 通过。实验数据库仅用于 POC，主业务库未改。定位初始化噪声来自 @medusajs/medusa/link-modules 缺失，而非关闭异常；完整 Link/数据权限集成仍未通过。license:audit 扫描 636 个锁定依赖节点，发现 3 个 Medusa 混合许可包需逐文件审查。下个 OS-01 门槛为官方原生 ProductVariant↔Inventory Link + 持久化 tenant/Membership bridge + 升级/回滚和法律审查；不能据此标正式底座已选定。产品开发仍保留 E2-01b 指针。

## 2026-10-25：OS-01 候选扩展

增加 Agentful、eCommerce-Skills、AI-Cross-Border-Ecommerce-Agent-Toolkit、alex-hahn/agentic-commerce、anlan-dev/cross-border-ai 与 ACP 协议的分层评估，见 OPEN_SOURCE_FEASIBILITY。运营 Skills 仅作流程参考并核许可证/素材；不直接复制原始 SOP PDF；GPL-3.0 项目不作为闭源核心代码底座。Medusa 2.22.0 独立 POC 的 typecheck 通过、边界测试 3/3 通过；隔离 PostgreSQL 中 Product/Inventory 模块迁移及 Product/Inventory item CRUD 通过。内存 scope adapter 的跨组织/工作区/撤权拒绝测试通过，但不代表数据库层隔离。模块关闭时出现 MODULE_NOT_FOUND 堆栈，生命周期异常仍需定位，POC 未完整验收。

## 2026-10-23：OS-01 商用开源底座可行性（评估中）

用户批准 Medusa / Vendure / 自研三路线对照并关心后续商用。已建立 [OPEN_SOURCE_FEASIBILITY](OPEN_SOURCE_FEASIBILITY.md) 与 [ADR-016](adr/ADR-016-OPEN-SOURCE-COMMERCE-KERNEL.md)（Proposed）；只允许 Medusa MIT Product+Inventory 隔离 POC，不迁移已有 API/数据库，必须验证租户/撤权/审批兼容及许可证。Docker Engine 当前未就绪，尚无可运行 POC 的数据库测试；**E2-01b 原开发指针不变**。

## 2026-10-03：E2-01a 商品视觉字段生成已验收

E2-01a 按 ADR-015 复用 AgentTask/Artifact 运行时，新增真实 OpenAI 视觉字段 Provider 与后台 Worker：固定 catalog task 版本后读取私有原图，生成带 evidence/unknowns/source_refs 的 FIELD_DRAFT；UI 仅在模型配置可用且草稿已保存、至少有一张原图时允许启动，结果先展示为待确认建议，只有用户点击“应用到草稿”才填入标题/分类/说明，价格与 SKU 不被模型覆盖。未配置 OPENAI_API_KEY/AI_MODEL 时 Worker 不领取任务，页面明确显示不可用。

验证：隔离后端回归 27/27，浏览器 10/10，完整 typecheck 通过，API 与 Web 分别构建通过。测试使用 Fake Provider，无真实模型调用。内部费用按配置的保守 reserve 估计保护预算，不冒充供应商账单。一次 `npm run build --workspaces` 因既有 `@commerce/contracts` 没有 build script 失败；API/Web 两个实际构建目标随后分别通过，因此不修改 contracts 包来掩盖该既有脚本差异。

唯一执行指针：E2-01b——生成图片/详情图 Provider、版本化生成媒体与成果确认；继续复用 ADR-014/015 的输入版本、预算、UNKNOWN 和来源链，不提前进入真实平台发布。

## 2026-10-03：E1-01b AI 任务运行时已验收

E1-01b 已按 ADR-014 增加 005_agent_tasks、AgentTask/attempt/Artifact 持久化、固定 catalog input 版本/摘要、任务预算、短租约、prepareExternalCall 外部边界、已知失败重试、UNKNOWN 对账与撤权前置检查；浏览器仅创建/读取任务，内部 Worker 契约不开放给 MCP。最终修复 Artifact source_refs JSONB 序列化和 UNKNOWN 成功对账严格 schema 两处缺陷后，隔离后端回归 25/25、typecheck、API/Web build 与 OpenAPI 38 operations 生成均通过。fixture Provider 仍不代表真实模型。

唯一执行指针现转为 E2-01：接入真实图像/字段生成 Provider、生成媒体版本与成果编辑确认。真实平台发布与自动客服仍不在本切片。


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


状态：内部实施已由用户授权（ADR-008/010/011），当前进行 0.1 预览验收。DOING 表示仅完成内部切片，不代表整个 Feature 已验收。格式 Epic→Feature→Task；每个实现任务必须有 owner、关联 PRD ID、依赖、验收证据，提交时写运行命令/截图/审计样例。依赖为硬门槛，勿跨阶段置 DONE。

新增产品优先级：用户于 2026-09-28 明确 AI 员工主入口及自动接待，按 ADR-012、AI_EMPLOYEE_PRODUCT 推进下方 E 系列。既有基座继续复用；用户最新指令授权先完成纯 UI 切片 E1-UI。R0-02 仍是新增持久化/业务测试隔离前置，不以技术收尾替代产品主线。

## Epic G0 设计与试点决策

| ID / 层级 | 状态 | 目标 | 依赖 | 验收 |
| --- | --- | --- | --- | --- |
| G0-01 Feature 初版文档基线 | DONE | 产品、UI、架构、数据、安全、任务与 ADR 形成一致规格 | 用户原始需求 | DEVELOPMENT_READY 文档矩阵完整，链接核对通过 |
| G0-02 Task 负责人确认 | DOING | 确认首试点、MVP、架构与 ADR-001…007、仓库/部署区域 | G0-01 | 决议记在 ADR/状态文档，不靠对话记忆 |
| G0-03 Task 平台能力核实 | BLOCKED | 确认首平台应用/店铺权限、接口、沙箱、费用 | 试点身份 | PLATFORM_FEASIBILITY 填具体接口、scope、证据与测试回执 |
| G0-04 Task 视觉评审 | BLOCKED | 审核 UI_FLOWS 三条路径和设计 token | 试点角色 | 桌面/移动线框、无障碍与错误态获确认 |

| G0-05 Feature 五端架构 | DOING | 固定 Web/Windows/macOS/iOS/Android 的共享边界、评估 RN/Expo 与 Tauri、确认构建资源 | 用户新增平台要求 | ADR-007 评审；Mac/Windows/Android 构建责任与渠道矩阵明确；无包/真机证据不标完成 |

## Epic M0 工程与安全基座（内部实施授权见 ADR-008）

| ID / 层级 | 状态 | 目标 | 依赖 | 验收 |
| --- | --- | --- | --- | --- |
| M0-01 Task 仓库与 CI | DOING | 初始化仓库、模块目录、锁文件、类型/lint/测试/契约检查 | G0-02 | 空业务骨架 CI 通过，主分支保护和 README 可运行 |
| M0-02 Feature 身份/租户 | DOING | OIDC、组织/空间/店铺范围、成员管理、撤权 | M0-01 | P-01、PERMISSIONS 矩阵及跨租户负例通过 |
| M0-03 Feature 审计/契约/外部事件 | DOING | OpenAPI、审计关联、outbox、幂等、错误结构 | M0-02 | API 契约与事件回放测试通过 |
| M0-04 Task 开发环境/备份预案 | DOING | test/staging 配置和密钥隔离、Mock 平台 | M0-01 | 不含真实数据、环境隔离、备份演练方案记录 |

| M0-05 Feature 五端探针 | DOING | Web 与桌面壳、移动工程构建；连共同 API；随后验证登录回调/凭据/上传 | M0-01、G0-05；登录依 M0-02 | Windows/macOS 安装包、iOS/Android development build 与真机验证；权限拒绝/注销/重试通过；不以网页替代 |

## Epic M1 受控业务 MVP

| ID / 层级 | 状态 | 目标 | 依赖 | 验收 |
| --- | --- | --- | --- | --- |
| M1-01 Feature 知识与 AI | DOING | 文档版本/权限检索、Provider Layer、两个岗位配置 | M0-02/03 | P-02/P-06，证据来源和拒答评测通过 |
| M1-02 Feature 商品与审批 | DOING | Product/SKU 草稿、字段来源、映射、预检、摘要审批 | M0-02/03, M1-01 | P-02/03/04，修改或换店后审批失效 |
| M1-03 Feature 工作流与工具 | DOING | 版本、节点状态、预算、暂停恢复与 Mock 工具 | M0-03, M1-01 | P-08，崩溃恢复、重放、UNKNOWN 不双发 |
| M1-04 Feature 客服和分析 | DOING | 辅助/规则内自动接待、授权数据的带来源报告 | M1-01/02 | P-06/07/16，未知数据不编造，自动发送需店铺规则授权且可人工接管 |
| M1-05 Feature 只读 MCP | DOING | 受限商品/运行状态查询、撤权与调用审计 | M0-02/03, M1-02/03 | P-09，MCP/HTTP 权限结果一致 |
| M1-06 Feature 发布路径 | DOING | Mock Adapter 与人工导出包；真实平台功能开关 | M1-02/03 | P-05，回执、幂等、失败恢复测试；真实写另需 G0-03 |
| M1-07 Task 试点验收 | BLOCKED | 完成业务闭环、质量/成本/恢复测量 | M1-01…06, M0-05, G0-04 | MVP_SCOPE 样例、TEST_STRATEGY 硬门槛、反馈报告 |

## Epic E — AI 员工核心体验（ADR-012）

Owner：当前实施 AI；账号/模型/店铺凭据由项目负责人配置。任务依赖是能力门槛，不把模拟测试标作真实集成完成。

| Task | 状态 | 需求/目标 | 依赖 | 验收 |
| --- | --- | --- | --- | --- |
| E0-01 | DONE | P-12…16：主入口、图片制作、自动客服范围修订 | 用户需求 | AI_EMPLOYEE_PRODUCT + ADR-012，与 PRD/MVP/UI/权限对齐 |
| E1-01 | DONE（2026-10-03） | P-15：AI 主工作台/六中心导航/任务成果交互 | E0-01、R0-02 | UI、素材/人工进度、AgentTask/Artifact 运行时均持久化并完成隔离回归；不等于真实模型生成 |
| E1-01a | DONE（2026-10-03） | P-12/P-15：私有原图上传与人工制作草稿版本、刷新恢复 | E0-01、R0-02、ADR-013 | 20后端＋10浏览器用例，类型/构建；VALIDATION；无真实AI生成 |
| E1-01b | DONE（2026-10-03） | P-12/P-15：AI任务/成果契约、执行状态与失败恢复 | E1-01a | ADR-014/005；25/25 隔离后端回归、typecheck/build、OpenAPI 生成通过；UNKNOWN 禁止直接重放 |
| E1-UI | DONE | P-15：用户指定优先做好 UI；六中心、任务素材预览、成果审批入口、客服/店铺/数据布局 | E0-01；用户最新优先级，不新增持久化 | 7 浏览器用例、类型/构建、1440 桌面及 390 手机截图；UI_IMPLEMENTATION |
| E2-01 | DOING（字段生成切片已完成） | P-12：商品图/详情图/字段自动制作 | E1-01、媒体契约、图像工具配置 | E2-01a 字段完成；仍需生成媒体版本、主图/详情图 Provider 与确认 |
| E2-01a | DONE（2026-10-03） | P-12：实拍图视觉理解→商品字段 Artifact→人工应用 | E1-01b、ADR-015 | 27 后端＋10 浏览器、typecheck、API/Web build；Fake Provider 回归，真实模型需配置后单独质量验收 |
| E2-01b | TODO（下一唯一任务） | P-12：主图/详情图生成/编辑与版本化媒体 | E2-01a、私有媒体契约、图像 Provider | 原件不静默变形；生成媒体版本/来源/预览/确认；失败与 UNKNOWN 可恢复 |
| E3-01 | TODO | P-05/13：读取已发布商品、确认后发布/优化 | E2-01、首平台能力与店铺授权 | 实际读写回执、内容摘要审批、远端版本冲突、幂等不双发 |
| E4-01 | TODO | P-06/16：可见的自动客服会话与接管 | E1-01、会话契约、消息能力授权 | 买家/AI/人工与送达状态、事件去重、接管/撤权竞态、例外转人工 |
| E5-01 | TODO | P-07/14：店铺数据分析与受控运营 | E3-01、数据权限/指标契约 | 来源口径完整、数据缺口明确、报告与预算内计划可追溯 |

## Epic M2–M4 后续

M2：真实平台能力扩展与客服渠道，依 G0-03；M3：自助 SaaS、计量/订阅/账单，依付费与合规验证；M4：多平台、MCP 写入工具/开发者生态与规模化，依平台与安全审查。每 Epic 在进入前拆成同样可验收的 Feature/Task，不以现有短句替代实施设计。

## 内部切片验收与当前执行指针

负责人：当前实施 AI；用户负责账号、发布与外部资源决策。以下切片依 ADR-008/010/011 获准独立实施，不据此宣布 M0/M1 总体验收完成。

| ID | 状态 | 目标 / 已有证据 | 依赖 | 验收 / 剩余边界 |
| --- | --- | --- | --- | --- |
| R0-01 | DONE | 新页面回归和文档同步 | 已有内部业务切片 | 11 后端 + 5 浏览器测试通过；修复导航名称、发布列表刷新、矮窗口退出；VALIDATION |
| R0-02 | DONE（2026-09-30） | 隔离本地测试数据库 | R0-01 | 测试只访问专用测试库，拒绝演示/生产库；回归前后演示记录不变 |
| R0-03 | TODO | 契约与正式身份补齐 | R0-02、M0-02/03 | 响应 schema、OIDC/PKCE、会话续期/撤权、跨端负例；需身份配置证据 |
| R0-04 | TODO | 工作流故障恢复完善 | R0-02、M1-03 | 区分暂时失败和永久失败、租约到期/崩溃恢复、不重复外部写入 |

当前能力：商品审批/人工导出、文本知识、Provider 适配器、固定工作流、只读 stdio MCP。未实现：正式 OIDC、通用 DAG、worker 投递、真实模型评测、市场分析、真实平台发布。M0-01 尚缺远端 CI/分支保护；M0-05 尚缺 Apple/移动原生包及真机；M1-07 不得置 DONE。G0-02 的内部技术路线由 ADR-008 接受，仓库归属/部署地域/正式试点仍未决。

