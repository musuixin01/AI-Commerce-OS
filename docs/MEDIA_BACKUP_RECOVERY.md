# P1 — 私有媒体备份与恢复验证（内部运行规程草案）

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



## 2026-11-14 晚：真实 PostgreSQL 逻辑备份到新数据库恢复已通过

现在可在 **D盘隔离测试数据** 中以 `npm run test:restore:logical` 运行真实 `pg_dump -Fc` / `pg_restore`。官方 EDB PostgreSQL17.12 CLI 工具包 SHA-256 已验、`pg_dump.exe`/ `pg_restore.exe` 都能运行。该脚本在隔离 PG17.10 上生成 PGDMP，再用单事务恢复到全新数据库并逐表比较记录数量、UNKNOWN 费用预留、租户隔离和独立保管的原件/预览媒体数据，真实文件篡改使摘要不同；两次独立演练通过。测试独立 DB/媒体/ZIP 临时目录已清理，仅可复用 bin 保留。

**尚未生产落地：** PostgreSQL 自定义格式逻辑 dump 不包含目录下真实图片文件，必须有同一业务切点下的独立私有媒体备份；v2 冷态 PGDATA 签名不可用于逻辑 dump。仍需逻辑备份文件的独立签名与抗回滚版本、外部受信公钥/私钥运营、在线一致性、跨机器恢复、自动备份保留和恢复演练策略。已有的仅冷态回归文段是历史记录，不再代表当前“未跑过逻辑恢复”。



## 2026-11-14 状态：已增加数据库冷备字节联合签名 v2（隔离通过）

当前 `scripts/database-backup-fingerprint.ts` 计算**停止状态**的真实 PGDATA 目录下所有文件的稳定哈希指纹。v2 `scripts/database-bound-checkpoint.ts` 将该目录指纹与**原图/预览媒体清单 SHA-256** 一同纳入 Ed25519 签名，再以备份包外的可信公钥和最低版本基线验证。新旧 v1 媒体专用签名仍各有独立含义，不能将 v1 的 `SIGNED_RECOVERY_CHECKPOINT_MATCHED` 写作数据库已认证。只读 CLI v2 命令详见 RUNBOOK_LOCAL。

已在真实隔离 PostgreSQL 冷态备份/恢复中验证：原/目标 PGDATA 指纹一致且完整媒体文件通过；篡改停止的源备份中的数据库文件一个字节以及用真实有效的旧 generation 11 签名替换均失败。真实隔离后端 **59/59**、Chromium E2E **11/11** 通过。所有测试数据均为合成 Fixture；临时副本按脚本清理。**未完成：** 真正 `pg_dump/pg_restore`、在线一致性/停写的完整运营协议、数据库与媒体之间的事务切点记录、外部公钥与高水位安全管理、跨机灾备及生产环境恢复；这些门槛不应因 v2 签名成功而跳过。


## 2026-11-14：P1 严格备份检查点版本防回滚（只读）

对已授权的**独立恢复库**和媒体目录，可在上一节已签名媒体清单命令后增加：

```powershell
--recovery-checkpoint "<签名备份检查点.json>" --checkpoint-signature "<检查点签名.json>" --trusted-recovery-policy "<独立受信的恢复基线.json>"
```

完整调用需要原有 `--trusted-manifest`、`--manifest-signature`、`--trusted-public-key` 及上述三参数；六者经来源独立核实后，同时检查内容签名、scope、`backup_id` 和最低 generation。匹配返回 `SIGNED_RECOVERY_CHECKPOINT_MATCHED`；旧版本即使**媒体内容完好且签名有效**，低于外部 `minimum_generation` 也会被拒绝。简化示例 policy：`{"schema_version":1,"scope_id":"<已授权范围UUID>","minimum_generation":"12"}`，可增加 `expected_backup_id`。**这个 policy 必须来自备份包之外的独立可信控制面**，不能把同一备份目录中的 policy 视为高水位。当前程序不会自动创建/推进高水位；既有仅媒体签名模式仍可用但不会声称防回滚。当前检查点只绑定媒体清单摘要，**未验证数据库 dump 字节或恢复快照的一致性**，生产使用仍待 ADR-018 审查和授权。


状态更新（2026-11-14）：**真实 PostgreSQL + 私有媒体隔离回归、冷态物理恢复演练及 Ed25519 清单签名/验签负例均已通过**。但生产密钥治理、公钥独立信任与轮换、数据库逻辑 `pg_dump/pg_restore`、在线/跨机一致性备份、加密保管与生产恢复仍**没有**完成。详见 ADR-018 与 VALIDATION。此前“尚未完成数据库联调”仅为历史状态。

## 一、恢复对象与风险

- PostgreSQL：`catalog_tasks`、`catalog_task_versions`、`media_assets`、`agent_tasks`、`agent_task_attempts`、`agent_artifacts`、`generated_media_versions`、成员与审计等关联数据；需要恢复**完整、相容的业务库**，不能只手动抽取媒体表并破坏外键。
- 私有文件：`.local/media/{organization_id}/{media_id}.original/.webp/.generated/.generated.webp`；`media_assets` 与 `generated_media_versions` 分别保存对象键、原件 SHA-256、原件及预览字节数。**预览 SHA-256 未写入数据库**。
- 数据库提交和本机文件写入不处于同一事务。当前文件写入先于行提交，生成两张图各自持久化；断电或供应商 UNKNOWN 可能造成孤儿文件/不可见的生成记录。不得用“没有 Artifact”判定媒体可安全删除。
- 备份应至少满足：恢复到全新独立数据库与媒体根目录后，所有引用文件存在、原件内容哈希/大小匹配、预览大小匹配，并用备份时生成的**原件+预览双哈希清单**核验恢复后的全部二进制；审计结果无未处理异常。平台密钥/令牌与运行时秘密不应放进备份清单、Git 或日志。

## 二、可直接执行的只读检查

从项目根目录执行：

```powershell
npm run media:verify -- --read-only
```

它读取**当前配置指向的数据库**与当前本机私有媒体目录，只进行 `SELECT`、`lstat` 和内容哈希计算，不更改数据库、图片、状态或权限。运行前确认当前环境和读取授权；命令不会替你检查配置连接的是否为测试/演示库。命令默认最多检查 10,000 条媒体记录；超过上限直接报错，不把部分扫描当成功。摘要只输出记录数、验证文件数与异常类型数量，不输出图片、组织 ID、对象键或媒体路径。

扫描逻辑：拒绝组织/ID 不匹配的对象键、缺失或非普通文件、媒体根目录/组织目录/文件符号链接；检查原件及预览字节数，原件 SHA-256 对数据库值，计算原件与预览双哈希供同一进程的恢复比较。**正常结果是“未检测到差异”，不是绝对完整、不是快照一致性、不是业务可恢复证明**。实时写入可能引发伪差异；宜在暂停写入、固定快照或只读恢复环境运行。


### 可校验清单与独立恢复目录（2026-11-13 补充）

`scripts/media-manifest.ts` 提供纯函数 `createMediaManifest(report)`、`parseMediaManifest(raw)`、`compareMediaManifest(restored, trusted)`。源扫描无任何缺失、违规对象键或校验错误时，清单包含固定 `schema_version=1`、扫描媒体记录数及**所有原件与预览**的排序 SHA-256 指纹；缺图或记录不完整时拒绝生成。恢复时比较记录数、缺失文件、额外文件和内容哈希，返回**只含数量**的摘要。清单本身包含组织/媒体对象键，属于敏感内部元数据，绝不放进 Git、前端、公共日志或未授权位置；应由受控备份流程加密、并通过独立签名/受信哈希锚点确保清单不能被替换，不能依赖清单自身声明“可信”。

在已授权的**独立恢复数据库**环境，可以只读指定恢复媒体目录，并与备份时保留的可信清单比较：

```powershell
npm run media:verify -- --read-only --media-root "<恢复媒体私有目录>" --trusted-manifest "<私有清单.json>" --manifest-signature "<清单签名.json>" --trusted-public-key "<独立核实的Ed25519公钥.pem>"
```

该命令**只读**当前配置的数据库、给定媒体文件、清单与公钥，不创建数据库、备份、清单或媒体文件，也不会自动切换数据库，必须先确认 `DATABASE_URL` 指向已授权的独立恢复实例。**旧的只提供 `--trusted-manifest` 参数的命令现已拒绝执行**：不能把未经认证的可替换清单当可信来源。验签必须使用通过独立通道固定/核实的公钥，不能仅使用备份包内自带的公钥；否则攻击者可连同图、清单与公钥一起替换。签名模块已通过隔离测试，但正式密钥发行、轮换/撤销、独立签发作业、全库 `pg_dump/pg_restore` 与可靠在线快照均未实施。签名还不能阻止旧有效清单的重放，不能保证恢复数据最新。运行上述命令本身不能证明完整业务恢复；CLI 在缺少签名/公钥、未知参数、文件超大/非法、验签不通过和媒体内容不一致时均拒绝宣称成功。

不依赖数据库的离线回归已覆盖清单确定性、重复与缺失条目、路径/哈希篡改、原件及等长预览损坏、恢复副本中的额外/缺失文件与记录数变化。实际 `GeneratedMediaService.persist` + PostgreSQL 联合恢复测试已通过；额外使用独立冷态 PGDATA 恢复演练，验证签名完整时恢复成功，签名缺失/被替换及预览图同长度损坏时失败。隔离测试用的 Ed25519 密钥仅在进程内临时生成，不是正式签名私钥/生产信任根。
### 签名清单契约与安全边界（2026-11-14）

`signMediaManifest` / `verifyMediaManifestSignature` 位于 `scripts/media-manifest-signature.ts`，使用 Node 内建 Ed25519，对严格清单 schema 做版本化和域分离签名。签名侧车不包含私钥；签名文件与私有清单均不得公开，私钥须由另行授权的受控备份签发方在项目外保管。本项目**没有**真实密钥发行/管理/签发作业，开发测试仅使用临时密钥；业务人员不得直接将测试公钥当生产根信任。详见 `docs/adr/ADR-018-MEDIA-BACKUP-SIGNATURE.md`。

## 三、正式备份操作门槛（未授权不得执行）

1. 识别目标环境、数据库名称/版本、容器与数据卷、媒体目录所有者、正在运行的 API/Worker/上传任务、可用磁盘及预计备份尺寸；防止误连其他项目数据库。不得擅自关闭用户其他程序或清空 Docker 卷。
2. 获得正式操作授权并规划维护窗口：阻止新的媒体上传和图片 Worker 写入，确认无进行中的外部请求/租约；UNKNOWN 必须保留待对账，不为备份目的改写任务状态。
3. 使用与 PostgreSQL 版本匹配、权限最小的 `pg_dump`，生成独立备份（建议 PostgreSQL custom 格式），记录数据库实例标识、schema_migrations 版本、快照时间和备份 SHA-256；不要将密码直接写进命令行、日志或备份。
4. 复制**同一时点范围内数据库引用的不可变媒体文件**至受控、加密且限制访问的备份目录；以私有原件及预览双哈希形成清单。不得只备份 `dist`、数据库 Docker 卷或 Web 静态资源，也不得把媒体直接传到公开云盘/仓库。
5. **恢复演练在新的独立数据库和媒体根目录执行，绝不能覆盖现有库。** 先校验数据库备份文件，再执行 `pg_restore`，检查完整关系、版本和外键；将私有媒体置于恢复实例对应目录，并比较清单与恢复文件的全部哈希。运行只读媒体审计及受限预览/权限回归。
6. 留存验收记录：备份大小/耗时、恢复时长、逐表计数、媒体引用/哈希完整性、跨组织/工作区 404、UNKNOWN 与费用记录是否原样恢复、失败与人工补救方案。演练后只清理由此次演练创建、已确认没有使用方的临时数据库和媒体目录；正式备份需要按保留期另行管理。

**停止条件：** 发现数据库/文件不一致、备份或恢复时仍有未受控写入、媒体清单哈希不一致、用户数据归属不明、秘密可能暴露、磁盘空间不足，必须暂停并记录，不删除所谓“孤儿”。

## 四、已执行与尚未执行

- 通过：`tests/media-integrity-offline.test.ts` 使用模拟数据库行和私有 Fixture 文件，验证正常媒体复制后双文件哈希一致；等长原件篡改、预览同大小篡改（须对比清单）、缺文件、非法对象键、扫描记录超限均被识别；测试目录已删除。
- 已添加、待数据库环境稳定后验收：`tests/catalog-image-worker.test.ts` 的 P1 测试在隔离 PostgreSQL 中调用现有 `GeneratedMediaService.persist`，检验真实 `media_assets` + `generated_media_versions` 行与原图/生成图文件的副本恢复和异常检测。
- **未完成：** `pg_dump` + `pg_restore` 到第二个隔离数据库的全库恢复，备份加密与权限、备份/文件一致快照的实机停写验证、跨机器恢复与生产对象存储、生产数据库审计。真实 AI 图片模型调用和供应商账单对账同样未执行。

此文档是执行与验收规程，不是操作授权。
