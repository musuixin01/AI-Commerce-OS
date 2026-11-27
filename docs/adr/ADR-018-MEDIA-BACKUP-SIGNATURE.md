# ADR-018 — P1 私有媒体恢复清单的完整性与来源认证

## 2026-11-14 扩展：v3 `pg_dump -Fc` 逻辑备份检查点（仍为 Proposed）

新增独立 `LogicalRecoveryCheckpoint`（`schema_version:3`）：保留 `scope_id`、`backup_id`、`generation`、`manifest_sha256`，但 `database_backup` 为独立的 `{kind:"postgres-custom-pgdmp",sha256,byte_size}`，不允许 `postgres-pgdata-cold` 通过。Ed25519 **签名域 `AI-COMMERCE-OS/LOGICAL-RECOVERY-CHECKPOINT/3`**，故 v1/v2 签名不可跨协议冒用。`fingerprintLogicalDump` 严格读取现有普通文件（拒绝软链接和非 `PGDMP`），流式计算 SHA-256/精确字节长度，100 GiB 上限并复核文件状态；不能用伪造外部类型仅靠名称标识成功。恢复范围只能在受控可信公钥与备份包外独立高水位/可选特定备份 ID 的政策下判断，不由待恢复档案自证。

`media:verify` 在现有 v1/v2 选项外增加互斥 v3 `--logical-checkpoint`、`--logical-checkpoint-signature`、`--logical-dump`；要求原有媒体清单签名三件套、外部 policy 和全部 v3 文件，**缺失即拒绝、混用旧版本即拒绝**。输出 `SIGNED_MEDIA_AND_LOGICAL_DUMP_MATCHED` 只表示受控恢复库的媒体文件与可信媒体清单匹配，*另一个指定的逻辑备份文件*按 SHA-256/签名/身份/高水位通过；**不证明该库实际是从该 dump 生成的**，也不能证明媒体与 dump 的一致业务快照，具有恢复前后文件被替换的 TOCTOU 风险。生产需不可变暂存、备份生命周期/权限验证、独立版本存储和正式签名密钥管理。

隔离测试：新 v3 5项单测，含有效旧版本和 dump 字节/媒体篡改、错误公钥/身份、降级拒绝；真实 D盘 PostgreSQL 17.10 + EDB 17.12 `pg_dump/pg_restore` 新库恢复后，v3 CLI 完整验签通过，真实 dump 字节篡改和有效旧 v3 签名 CLI 拒绝；项目后端64/64、Chromium11/11。**尚未授权生产签发或正式自动备份**。ADR仍为 Proposed。



## 2026-11-14 补充：实际逻辑 dump 验收与 v2 协议边界（Proposed）

经 SHA-256 核实官方 PostgreSQL 17.12 的 `pg_dump` / `pg_restore` 后，现已在 D盘隔离 PG17.10 上完成真实自定义格式 `PGDMP` → 新库恢复，校验完整表集合/行数、UNKNOWN 账本/租户边界以及媒体原件与预览完整性；仅本地测试 Fixture。**不直接把逻辑 dump 作为 `DatabaseBoundCheckpoint` v2 的 `postgres-pgdata-cold` 类型来签名**：逻辑备份的文件格式/身份/可信恢复策略与物理冷备不同，需要另行版本化协议，避免原先的签名语义错误升级。下一阶段再评审逻辑 dump 内容哈希、媒体切点元数据、恢复库来源证据和外部单调高水位的联名签名；目前只有未签名的逻辑 dump SHA-256 篡改检测，不意味着正式备份来源已可信。原 ADR-018 状态仍为 Proposed。



## 2026-11-14 补充：v2 物理 PGDATA 冷备字节签名检查点（仍为 Proposed）

问题：v1 `RecoveryCheckpoint` 虽能认证媒体清单、范围、backup_id 和 generation，**无法证明数据库备份文件未被替换或损坏**。新 v2 `DatabaseBoundCheckpoint` 是独立版本结构（不覆盖/偷改 v1 schema），新增 `database_backup:{kind:"postgres-pgdata-cold",sha256,byte_size,file_count}`。`scripts/database-backup-fingerprint.ts` 读取**已停止 PGDATA 冷态备份副本**的完整文件树，按相对路径/文件长度/每文件 SHA-256 做确定性记录与域分离 `AI-COMMERCE-OS/POSTGRES-PGDATA-COLD/1` 摘要；拒绝软链接、缺核心文件或存在 `postmaster.pid`，不会修改数据库。v2 使用独立签名域 `AI-COMMERCE-OS/DB-BOUND-RECOVERY-CHECKPOINT/2`，防止 v1/v2 签名跨上下文复用或旧格式无意升级。

签发方须先由可信隔离过程确认冷态 PGDATA 来源和一致性切点，并使用**项目外经授权托管的 Ed25519 私钥**生成 v2 检查点；验签方从独立渠道核实公钥和 `minimum_generation`（可选 `expected_backup_id`），先验证媒体清单签名，再扫描 PGDATA 字节、验证 v2 签名/备份身份/清单摘要/外部回滚基线。CLI v2 用 `--database-checkpoint`、`--database-checkpoint-signature`、`--cold-pgdata` 加旧三件套与 `--trusted-recovery-policy`，三项必须成组且与 v1 检查点模式互斥；遗漏/算法降级/不同字节/旧有效签名全部拒绝。旧媒体签名和 v1 检查点仍可用，但**不宣称数据库已认证**。

**隔离验证：** v2 负例4项、项目后端59/59、D盘真实 PostgreSQL 独立冷态物理恢复、同长度数据库文件篡改和过期有效签名拒绝均通过。**非目标/未证明：** PGDATA 源是否停写或文件跨媒体切点一致的密码学证明、恢复运行库是否确实来自已签署目录、`pg_dump/pg_restore` 逻辑备份、合法性、跨设备恢复、生产密钥管理与外部高水位持久化。PGDATA 包含全库数据，签名 scope 不表示备份仅包含该租户，也不授予跨租户恢复权限。本 ADR 状态仍为 Proposed，生产实施须另行评审与批准。


## 2026-11-14 附加决策：恢复检查点与外部单调高水位（仍为 Proposed）

此前清单 Ed25519 只保证来源与签名后内容未变，**旧的有效签名可被攻击者原样重放**。新增独立 `scripts/backup-recovery-checkpoint.ts`（与原签名格式分离、互不破坏）：

- 严格 `RecoveryCheckpoint`：`schema_version=1`、`scope_id`、`backup_id`、`generation`（1~19位的正十进制字符串）、`manifest_sha256`；对已验证清单的确定性序列化做独立域摘要 `AI-COMMERCE-OS/RECOVERY-MANIFEST-DIGEST/1`，检查点签名使用 `AI-COMMERCE-OS/RECOVERY-CHECKPOINT/1` 域。所有记录字段进入 Ed25519 签名，改版本/范围/备份身份/摘要会导致失败。
- 独立受信 `TrustedRecoveryPolicy`：`schema_version=1`、`scope_id`、`minimum_generation`，可选 `expected_backup_id`。恢复 CLI 只有同时提供媒体签名清单三件套和检查点三件套、并以**备份包之外可信渠道固定的公钥与 policy**完成双签名/摘要/范围/最低版本检查，才能报告检查点匹配。没有完整参数直接 fail-closed。仅媒体签名的旧调用方式继续可用，但只表示媒体来源/内容验证，不声称防旧版本重放。
- 该机制没有自动更新独立基线、高水位的原子持久化或异常恢复，且仍**未与数据库备份字节/恢复切点绑定**。不能在备份包内写一个 `minimum_generation` 并自称防回滚，也不能仅以签名验证替代业务 RPO/RTO、租户授权、真实供应商对账。

隔离 Fixture：5项新增检查点单测（含 **合法旧签名因低于可信基线而被拒绝**）；D盘 PostgreSQL 冷态恢复中当前检查点通过、旧检查点实际 CLI 非零退出；生产密钥管理/独立可信记录服务、真正逻辑备份/快照/跨机灾备尚未完成。ADR状态保持 Proposed。


日期：2026-11-14。状态：**Proposed（隔离测试通过；生产密钥治理与签名备份作业尚未授权或实现）**。
关联：ADR-013（私有原件）、ADR-014（UNKNOWN）、ADR-017（AI 图片生成）、`docs/MEDIA_BACKUP_RECOVERY.md`。

## 问题与威胁模型

媒体原件与 WebP 预览的 SHA-256 清单可以识别恢复文件内容损坏，但若攻击者能同时替换文件及清单，只做两者哈希比对会出现伪阳性。数据库仅记录预览尺寸，不保存预览哈希；数据库与本地文件也不是一个原子写入事务。

目标是让**已授权且独立保存的可信公钥**验证备份清单是否由对应私钥签发、内容是否在签发后被改动；拒绝任何无签名、错误公钥、算法降级或签名不一致的“可信清单”判断。非目标：判定供应商费用、自动解决 UNKNOWN、建立在线一致性备份、保护被盗用私钥的情况、阻止旧的有效签名清单被重放。

## 决定（当前内部实现）

- 选择 Node.js 内建 **Ed25519** 非对称签名，不新增密码学依赖。相较 HMAC，验证端只需公钥，不需要接触可签名的秘密；相较简单 SHA-256，攻击者不能靠重算文件哈希伪造原始签发。
- `scripts/media-manifest-signature.ts` 对**通过严格 schema 校验的清单**做确定性序列化，签名内容前缀 `AI-COMMERCE-OS/MEDIA-MANIFEST/1\n` 用于域分离。侧车签名为 `{schema_version:1,algorithm:"Ed25519",signature:"<64字节的无填充base64url>"}`，不包含密钥或自称可信的公钥。
- 签名/验签输入经 `parseMediaManifest` 和 `parseMediaManifestSignature` 拒绝未知字段、重复文件键、错误版本、未知算法和不规范签名；公私钥类型限定为 Ed25519。验证失败抛错，不返回部分成功结果。
- `npm run media:verify -- --read-only --media-root <恢复媒体目录> --trusted-manifest <私有清单.json> --manifest-signature <签名.json> --trusted-public-key <受信公钥.pem>` 只有**三个文件同时提供**且验签成功后才读取数据库和媒体并返回 `SIGNED_MANIFEST_MATCHED`；没有清单时可进行原有未认证的只读基础扫描，但不能宣称可信恢复。
- **兼容变更**：此前仅提供 `--trusted-manifest` 的无签名比对方式现在拒绝执行（`MEDIA_MANIFEST_SIGNATURE_REQUIRED`），以免把可被一起修改的清单误称可信。旧调用方必须更新参数；没有悄悄提供静默降级开关。
- 清单包含组织与文件键等敏感元数据，需要加密、访问控制和备份保留规则。私钥不得保存到 Git、应用数据库、普通日志或备份包内。**公钥必须由恢复操作方通过独立受信通道固定/核实，不能只相信备份包同目录里的公钥。** 当前仅提供签名函数，未部署真实签名密钥生成、保管、轮换、撤销、HSM/KMS 或自动签发作业。

## 验证与边界

`tests/media-manifest-signature.test.ts` 使用只存在于进程内的测试 Ed25519 密钥验证改动清单、重排、替换密钥、伪造签名、算法降级和非 Ed25519 键均拒绝。2026-11-14 隔离后端 **50/50** 通过；`npm run test:restore:embedded` 真实独立 PostgreSQL 冷态恢复中验证带签名清单与正常图片通过，而缺少签名、替换签名和同尺寸预览文件损坏均失败。夹具密钥不是生产可信根；这只是验证机制，不表示生产签名和密钥运营已验收。

签名只能证明签发身份和签发后的清单内容完整性，**不能**证明备份时间戳、最新状态、与数据库一致的时点、完整业务恢复、实际供应商账单或操作合法性。应由未来经授权的备份控制面额外固定备份 ID/序列号、时间窗口、数据库快照/媒体切点、完整性证据与签名公钥指纹，并对旧版本回滚防护和独立存储做审计。内置 PostgreSQL Windows 包没有 `pg_dump`/`pg_restore`，本轮未做逻辑备份或生产数据恢复。
