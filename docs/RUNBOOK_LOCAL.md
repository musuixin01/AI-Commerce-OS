# 本地运行手册

## 2026-11-14：P1 v3 逻辑 `pg_dump -Fc` + 私有媒体签名校验（只读）

旧 v1（只媒体）/v2（停止 PGDATA 物理冷备）均保留；**对 PostgreSQL 自定义格式逻辑备份，只用 v3，不能复用 v2 检查点。** 在先确认 `DATABASE_URL` 指向获授权**独立恢复库**、`--trusted-public-key` 和 `--trusted-recovery-policy` 来自**备份包外部的独立可信渠道**后：

```powershell
npm run media:verify -- --read-only --media-root "<恢复媒体目录>" --trusted-manifest "<媒体清单.json>" --manifest-signature "<媒体签名.json>" --trusted-public-key "<可信公钥.pem>" --logical-checkpoint "<v3逻辑备份检查点.json>" --logical-checkpoint-signature "<v3检查点签名.json>" --logical-dump "<待核验的完整.pgdump>" --trusted-recovery-policy "<外部可信高水位.json>"
```

完整校验时报告 `SIGNED_MEDIA_AND_LOGICAL_DUMP_MATCHED`。任何文件摘要、来源签名、备份 ID/租户作用域或最低 generation 不符都会失败；省略 v3 任一项、与 v1/v2 检查点参数混用同样拒绝执行。没有自动生成真实私钥/签发或推进高水位。可在项目 D盘隔离环境复现：

```powershell
npm run test:restore:logical
npm run test:embedded
npm run test:e2e:embedded -- --workers=1
```

上述 CLI **只读、不负责恢复、不证明连接的 DB 来自该 dump，也不证明媒体与 DB 同一业务时点**；生产恢复须先经授权创建受控不变副本、核对 SQL 恢复来源和业务一致性及跨主机隔离，不能把这个测试脚本对准正式库。



## 2026-11-14：无需 Docker 的真实逻辑备份/恢复演练（仅 D盘隔离数据）

已从 EDB 官方 ZIP 的 SHA-256 校验链取得 PostgreSQL 17.12 的 `pg_dump.exe`/`pg_restore.exe`，只保留项目 `.local/postgres-client-17.12-test/bin`（包含所需 DLL），不注册服务、修改系统 PATH 或全局依赖。仅在 Windows 项目根目录 D盘运行：

```powershell
npm run test:pg-client:verify
npm run test:restore:logical
```

首次未安装本地测试 CLI 时，经审核确定官方下载源可显式执行：`node scripts/pg-test-client-setup.mjs --download-verified`；它强制匹配预置 SHA-256 与 EDB 官方侧车，失败时不执行二进制。`test:restore:logical` 复用已具归属标记的本项目 PostgreSQL 17.10 测试实例及独立冷态恢复 Fixture，仅对新建 `commerce_test_*` 执行 `pg_dump -Fc` 和无 `--clean` 的 `pg_restore`，校验全表和媒体对象引用后清理全部专属副本。原 `npm run test:restore:embedded` 只跑冷态物理恢复，无需 CLI ZIP。

**不是生产运行说明：** 不要将本演练脚本指向已有业务/演示/生产数据库；本命令不能建立数据库与外部私有媒体的真正在线原子快照，也不能保证 RPO/RTO、跨服务器恢复、生产密钥与备份签名。逻辑 dump 在本测试中仅计算 SHA-256 而没有进入 v2 冷 PGDATA 签名协议。



## 2026-11-14：P1 v2 冷态 PostgreSQL 物理备份与图片联合验签

**只适用于已停止的独立 PostgreSQL PGDATA 物理备份副本**和已授权的独立媒体/恢复数据库：在 v1 清单签名参数之外，用 v2 检查点替换 v1 检查点参数。命令从项目根目录运行；操作人员须先从备份包外核实 Ed25519 公钥和单调恢复基线、确认 `DATABASE_URL` 对应已授权的独立恢复库。示例：

```powershell
npm run media:verify -- --read-only --media-root "<恢复媒体私有目录>" --trusted-manifest "<签名媒体清单.json>" --manifest-signature "<媒体清单签名.json>" --trusted-public-key "<独立受信公钥.pem>" --database-checkpoint "<v2检查点.json>" --database-checkpoint-signature "<v2签名.json>" --cold-pgdata "<已停止的PGDATA备份目录>" --trusted-recovery-policy "<外部可信基线.json>"
```

返回 `SIGNED_MEDIA_AND_COLD_PGDATA_MATCHED` 代表该已停止备份目录的**实际字节**、媒体清单/媒体实物及 v2 签名、范围与最低版本全部匹配。**不证明运行中的恢复库实际来自这份冷备副本，也不证明数据库与媒体在业务上的同一切点**，必须另用物理来源记录、独立恢复、表/租户核对完成。旧 v1 `--recovery-checkpoint` / `--checkpoint-signature` 保持兼容，但与 v2 参数**不能混用**；v1 不验证数据库备份。当前没有 `pg_dump`/`pg_restore`；这不是生产在线逻辑备份。详情见 ADR-018 与 MEDIA_BACKUP_RECOVERY。


## 2026-11-14：隔离 Chromium 回归改用 Web 构建产物

Windows/D盘当前项目执行：

```powershell
npm run test:e2e:embedded -- --workers=1
```

此入口默认使用**当次构建**的 API 与 Web（`COMMERCE_E2E_COMPILED_API=1`，`COMMERCE_E2E_BUILT_WEB=1`），在项目复用 `apps/web/dist` 并通过 Vite Preview `127.0.0.1:5174` 提供 Web，保持 `/api` 代理仅指向隔离测试服务 `127.0.0.1:4101`。构建子进程单独设置 `NODE_ENV=production`，**测试后端仍为 `NODE_ENV=test`**，项目真实业务/开发端口（4100/5173）不受影响。每次仍创建和清理新的 `commerce_test_*` 数据库，不下载或调用真实模型。当前实测此模式完整 Chromium E2E 两次 **11/11 通过**。如果需要对 Vite HMR 开发路径做故障复现，可用原有 `npm run test:e2e` 并保留原启动配置；不要为压过失败而增加 retries 或共享旧服务器。

此前旧 Vite dev 模式发生过知识库 `Failed to fetch`、随后端口5174连接拒绝：单项和完整后续重跑均通过，原因尚未确证；新模式只减少资源和开发服务依赖，不能宣称已查清根因。


## 2026-11-14：P1 严格备份检查点版本防回滚（只读）

对已授权的**独立恢复库**和媒体目录，可在上一节已签名媒体清单命令后增加：

```powershell
--recovery-checkpoint "<签名备份检查点.json>" --checkpoint-signature "<检查点签名.json>" --trusted-recovery-policy "<独立受信的恢复基线.json>"
```

完整调用需要原有 `--trusted-manifest`、`--manifest-signature`、`--trusted-public-key` 及上述三参数；六者经来源独立核实后，同时检查内容签名、scope、`backup_id` 和最低 generation。匹配返回 `SIGNED_RECOVERY_CHECKPOINT_MATCHED`；旧版本即使**媒体内容完好且签名有效**，低于外部 `minimum_generation` 也会被拒绝。简化示例 policy：`{"schema_version":1,"scope_id":"<已授权范围UUID>","minimum_generation":"12"}`，可增加 `expected_backup_id`。**这个 policy 必须来自备份包之外的独立可信控制面**，不能把同一备份目录中的 policy 视为高水位。当前程序不会自动创建/推进高水位；既有仅媒体签名模式仍可用但不会声称防回滚。当前检查点只绑定媒体清单摘要，**未验证数据库 dump 字节或恢复快照的一致性**，生产使用仍待 ADR-018 审查和授权。


## 2026-11-14：P1 备份清单 Ed25519 来源验证（只读）

在确认 `DATABASE_URL` 指向**获授权的独立恢复库**之后，才执行：

```powershell
npm run media:verify -- --read-only --media-root "<恢复媒体目录>" --trusted-manifest "<私有清单.json>" --manifest-signature "<签名.json>" --trusted-public-key "<独立核实的Ed25519公钥.pem>"
```

它会先用**备份系统外单独固定的公钥**验证清单 Ed25519 签名，再校验数据库与图片文件，只有两者通过才返回 `SIGNED_MANIFEST_MATCHED`。三个签名相关文件必须同时提供；以前无签名的 `--trusted-manifest` 方式现会拒绝运行。单独 `npm run media:verify -- --read-only` 仍只做未认证的只读检查，不表示备份可信。**目前仅有已通过的隔离/夹具签名演练；正式私钥托管/轮换、逻辑备份、在线快照和跨机恢复仍待实施。** 详见 ADR-018 与 MEDIA_BACKUP_RECOVERY。


## 2026-11-14：无需 Docker 的隔离 PostgreSQL 回归（Windows/D盘）

项目依赖已安装 PostgreSQL 17.10 Windows 原生二进制。**只运行于 D 盘的本项目目录，不安装系统服务或改动现有 Docker/业务数据库。** 复用首次建立的 `.local/embedded-postgres-17-test/data`，随机本机 loopback 端口，独立密码保存在 gitignored `.local/embedded-postgres-17-test/.connection.json`（不可提交/外传），临时数据/日志在同一项目 D 盘中。每次从 `scripts/test-runner.ts` 创建/删除新 `commerce_test_*` 数据库和测试媒体，并在结束后正常停止该测试专属 PostgreSQL。

```powershell
npm run test:embedded
npm run test:e2e:embedded -- --workers=1
npm run test:restore:embedded
```

分别实际通过：**46/46 后端、11/11 浏览器 E2E、独立冷态恢复演练**。最后一项不是 pg_dump：它仅针对停止运行的*测试* PostgreSQL 物理目录及合成图片进行全量冷复制/恢复，确认媒体哈希及 UNKNOWN 任务费用预留，而非生产在线备份。内置二进制没有 `pg_dump/pg_restore`。禁止把这个脚本用于现有业务库、不要复制真实用户图片。此机制自动阻止在非 Windows 或非 D 盘、生产 NODE_ENV、D 盘空间不足、源项目目录归属标记不符、测试 PG 已被他人启动等情况下运行。若中断遗留本轮 scratch，先检查归属/运行进程和是否仍需作为失败证据，不能直接 `git clean` 或批量删除。可复用 PGDATA 不是临时垃圾，不需要每次清空。


## P1：只读媒体完整性检查（2026-11-13）

参见 `docs/MEDIA_BACKUP_RECOVERY.md`。确认当前环境、数据库和读取权限后，从工程根目录执行 `npm run media:verify -- --read-only`。脚本只读取当前配置的 PostgreSQL 与 `.local/media`，扫描 `media_assets`、`generated_media_versions` 的原件/预览对象键、长度及原件 SHA-256，计算双文件指纹；正常结果表示**当前扫描未发现差异**，不是成功备份或快照一致性证明。超过默认10,000条直接失败；脚本不打印租户/文件路径，不执行 DELETE、UPDATE 或写文件。预览原图 sha256 尚未写数据库，同尺寸预览篡改须在备份源和恢复副本之间比较双文件哈希清单。

本轮 `node node_modules/tsx/dist/cli.mjs --test tests/media-integrity-offline.test.ts` 已 1/1 通过；新增真实隔离 PostgreSQL 恢复演练仍待本机空间/Docker 稳定后执行。**禁止在正式/演示库中直接运行测试文件，生产 dump/restore 只可在明确授权、备份和独立目标验证后执行。**

## 2026-11-13：P0 图片任务去重迁移和隔离验收

`007_agent_image_task_active_guard.sql` 为 `CATALOG_IMAGE_GENERATION` 的活跃/待对账任务建立组织+工作区+草稿局部唯一索引。迁移在发现历史重复时**直接失败并回滚**，不会自动删除、合并、取消或结清任务。对已授权的目标环境，先备份数据库与私有媒体，再只读执行：

```sql
SELECT organization_id,workspace_id,catalog_task_id,count(*) AS active_count
FROM agent_tasks
WHERE intent='CATALOG_IMAGE_GENERATION'
  AND state IN ('QUEUED','RUNNING','WAITING_RETRY','WAITING_CONFIRMATION','UNKNOWN')
GROUP BY organization_id,workspace_id,catalog_task_id
HAVING count(*)>1;
```

只有确认无未对账历史冲突且完成回滚准备，才能在**另行获授权的环境**执行数据库迁移；本轮仅在测试库执行007，**没有迁移正式/演示库**。API 对不同 Key 的重复创建返回 `409 IMAGE_TASK_ALREADY_ACTIVE`；同 Key 幂等重放不受影响，完成后新版本仍可创建。

隔离测试经同一 PowerShell 流程 `npm run local:setup`（Docker 必须健康）→ `npm test`（34/34）→ 设置当前会话 `$env:COMMERCE_E2E_COMPILED_API="1"` → `npm run test:e2e -- --workers=1`（11/11）通过；独立 `npm run test:ui`（1/1）无需 Docker。测试库名字使用 `commerce_test_` 随机命名，脚本执行后自动移除。默认预编译 API 选项仅应用本次 PowerShell 会话，未修改全局设置；测试不调用真实模型和真实电商平台。

## 无 Docker 的前端图片审核 UI 冒烟（2026-11-13）

执行 `npm run test:ui`。此命令在临时端口 5181 启动 Vite、使用已安装 Playwright Chromium 测试同一 React `CatalogStudio` 组件，测试为明确标注的 Fixture API/图片，涵盖主图/详情图、人工确认和 UNKNOWN 禁止重复生成；不连接业务数据库、不调用模型、不测试真实身份鉴权/媒体存储，也**不替代**标准 `npm run test:e2e`。浏览器可用时无需再安装或清理全局 Playwright Chromium 缓存；测试执行完 Playwright 关闭仅由本次启动的 Vite 与浏览器进程。

正式隔离 E2E 仍通过 `npm run local:setup` 后运行 `npm run test:e2e -- --workers=1`。若 Node 运行时 tsx 启动额外占用过高，可在本次 PowerShell 会话执行 `$env:COMMERCE_E2E_COMPILED_API="1"` 后再次运行标准 E2E。选项启用时测试 runner 会重新编译 API 再启动编译后的 JS，避免加载过期 build；**该选项已在隔离 Chromium E2E 中完成 11/11 测试，但尚无 A/B 性能数据证明能单独解决内存问题**。取消时执行 `Remove-Item Env:COMMERCE_E2E_COMPILED_API`。测试仍会创建、迁移、清理自己的 PostgreSQL `commerce_test_` 临时库，禁止将此开关用于绕过数据库权限检查。

## 隔离测试（2026-09-30）

先启动 Docker Desktop，执行 npm run local:setup。npm test 与 npm run test:e2e 自动创建本次临时测试库、迁移、seed、执行、清理；不要直接运行 playwright test 或 catalog.test.ts。测试库只允许本地 commerce_test_ 加16位随机十六进制名字，生产模式/远端/URL参数覆盖被拒绝。数据库账号需要本地 CREATEDB 权限；未修改正式业务数据库。

浏览器专用 API 4101/Web 5174，端口占用直接失败，不复用演示服务。正常开发仍是 4100/5173。测试进程不加载本地模型配置。若进程被系统强杀，可能遗留测试库；核验无活动测试后再单独清理，不批量删除库。


## 首次启动

进入 D:\AI Lab\AI Library\Item Workspace\AI Commerce OS。要求 Node 24、npm、Docker Desktop 正在运行。

1. npm ci
2. npm run local:setup
3. npm run db:migrate
4. npm run db:seed
5. npm run dev
6. 打开 http://127.0.0.1:5173

Windows 可用 powershell -File scripts/start-local.ps1 完成第 2–5 步。默认 API 4100、Web 5173、PostgreSQL 55439、Redis 56380，均绑定回环地址。不要把本地开发登录暴露到公网。

运营身份创建并完善商品，提交审批；退出后用审批身份批准；再用运营身份导出。或在工作流页面启动固定模板，批准后由发起人继续。发布包只代表人工导出，未自动上架。

知识：录入文本→负责人发布→客服中心选择资料。模型尚未配置时不调用、不生成虚构结果。要启用模型，在 API 启动进程的环境中配置 OPENAI_API_KEY 和 AI_MODEL；不要把密钥放在前端或提交的文件中。每日组织最多 20 次尝试，输出最多 1500 token；需自行设置供应商账户花费上限。

MCP：负责人在页面颁发 24 小时只读凭据，密钥只返回一次；将其设为 MCP 客户端进程的 COMMERCE_MCP_TOKEN。启动 node node_modules/tsx/dist/cli.mjs services/mcp-server/server.ts。支持 stdio，本地开发预览，不是远程公共服务。

## 商品素材与制作进度（ADR-013）

执行 npm run db:migrate 应用追加的 004_catalog_materials；不重置既有库。商品中心选择图片先本地预览，点击“保存素材与进度”才上传并保存；刷新或重进后从“恢复制作草稿”选择最近30项。草稿允许资料尚不完整；“保存文字草稿”仍只创建文字商品，不带图片、不发布。移除原图后再次保存只改变当前版本引用，历史原件保留并计入200MiB组织配额。

原件与清除元数据后的预览在 .local/media，不在 Web 静态目录；需要将此目录与数据库作为一组备份并验证恢复。不要提交、公开或直接清空素材目录。事务已确认失败且无对应元数据时清理本次文件；提交结果不明保守保留。断电遗留孤儿、文件丢失等需停止上传后比对 media_assets 对象键并人工核对，暂无自动清理/恢复工具。生产对象存储、扫描沙箱和保留策略另行验收。

## AI 任务运行时（ADR-014）

执行 `npm run db:migrate` 会继续应用 `005_agent_tasks`，不重置 004 或既有数据。当前浏览器可创建/读取绑定某个制作草稿固定版本的 AgentTask；创建任务只写入 QUEUED 记录，不会自动调用模型。任务记录预算、attempt、失败/重试、UNKNOWN 与 Artifact 来源版本，供 E2-01 接真实图文生成工具。

Worker 的 claim、`prepareExternalCall`、完成/失败/UNKNOWN/reconciliation 目前是 API 服务内部契约，不是公开 HTTP/MCP 运维接口。真正接 Provider 时必须先调用 `prepareExternalCall`，使用其持久化 request_key 做供应商幂等/查询关联；外部边界后的租约超时必须先对账，禁止直接重跑。测试环境的 Provider/Model 仅为 fixture，不使用真实密钥、不产生真实费用。

## 商品视觉字段生成（ADR-015）

E2-01a 已接入字段/视觉 Worker。API 启动时同时存在 `OPENAI_API_KEY` 与 `AI_MODEL` 才启用；修改这些环境变量后需要重启 API。商品中心先“保存素材与进度”，至少保存一张实拍原图，再点击“AI 生成商品资料”。任务固定当时的 catalog task 版本，Worker 最多读取前4张私有原图；生成结果只展示为待确认 Artifact，点击“应用到草稿”只填标题/分类/说明，之后仍需手动保存。价格、SKU、适配等高风险字段不自动生成或覆盖。

可选 `AI_FIELD_RESERVE_USD_MICROS` 控制每次字段调用的内部预算预留，默认 500000（即 0.5 USD 的微单位估计）。这是保守预算护栏，不是供应商实际账单或用户计费。实际模型 usage 会写入 Provider receipt；生产收费前必须另做价格表/账单对账。不要把任何 API Key 写进 `.env` 提交文件、前端或文档。

## 商品图片编辑与人工确认（ADR-017 / E2-01b 内部预览）

API 启动时同时设置 `OPENAI_API_KEY` 与 `AI_IMAGE_MODEL` 才启用图片 Worker，修改后需重启。商品中心先保存实拍素材与资料，再点击“AI 生成主图与详情图”；Worker 固定已保存的原图版本，经过预算/成员校验后依次生成两张图。图片持久化在私有媒体目录并追加版本，浏览器通过当前工作区鉴权的预览地址查看，由 ops/owner 以 Idempotency-Key 和 If-Match 显式确认，不会自动发布。

`AI_IMAGE_RESERVE_USD_MICROS` 默认 2000000（2 USD 的微单位），是**两次编辑操作的一次任务内部估算预留**，非供应商账单。图片 429/5xx、网络不确定或缺图等问题进入 UNKNOWN（保留费用预留），需对账确认后才能重试，不能立即重放以免重复生成/计费。真实模型的商品结构保真仍需逐张人工审核，不能把提示词视为真实性保证；备份数据库时一并备份私有媒体数据。内部回归使用 Fixture，不产生外部生成费用。

当前**仅代码和模拟 Provider 后端验证**；尚未验证真实 OpenAI 生成效果、正式供应商账单、生产备份恢复或真实平台发布。

## 构建与验证

npm run typecheck；npm test；npm run build；npm run test:e2e。第一次浏览器测试前 npx playwright install chromium。

Windows：npm run desktop:build。脚本自动选择完整 C++ 工具链；安装包位于 apps/desktop/src-tauri/target/release/bundle/nsis。先 npm run build 并保持 API 运行，桌面窗口加载本机 4100 的 Web 构建。安装包不包含 PostgreSQL/API，未签名，不是生产客户端。

移动：cd apps/mobile；npm ci；npx tsc --noEmit；npx expo export --platform android --platform ios。此命令产出 JS/Hermes bundle，不是 APK/IPA。Android 原生安装需要 SDK/JDK，iOS/macOS 需要 Mac/Xcode 和适用签名资源。详见 apps/mobile/README.md。

## 数据与恢复

数据卷 ai-commerce-os_commerce_pg，启动命令不清空数据。随机本机凭据仅保存在 .local/runtime.json（忽略提交），丢失后不能重新随机覆盖已有卷密码。备份使用 docker exec ai-commerce-os-postgres-1 pg_dump -U commerce -d commerce；输出重定向到受控备份文件。正式上线必须在独立库执行恢复演练，本手册命令不是已通过演练的证据。

历史测试曾使用演示库并产生 TEST-/E2E- 样例；现已保留这些历史记录，当前测试仅使用本次创建的独立测试库。素材测试使用 .local/test-media/<本次库名>；结束仅清理该目录和该库。测试文件串行运行，避免共享样例成员撤权引发并发干扰。
