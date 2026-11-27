# ADR-017 — E2-01b 商品图片生成与人工确认

## 2026-11-13 P1 补充：媒体完整性与恢复边界

已增独立只读扫描 `verifyPrivateMedia` 和 CLI，覆盖私有文件对象键/存在/大小/原件 SHA-256，并计算预览哈希供恢复清单对比；离线 Fixture 恢复 1/1 通过，真实 PostgreSQL + 私有媒体恢复测试已编写但未运行。当前 DB 只记录 preview_size，不记录 preview_sha256，同尺寸预览损坏只能通过备份源与恢复副本的指纹比对发现。文件系统与数据库并非单一原子事务，尚未完成生产可靠快照、pg_dump+pg_restore 或真实模型费用对账。恢复规程详见 `docs/MEDIA_BACKUP_RECOVERY.md`，ADR 继续 Proposed。

## 2026-11-13 P0 补充：同草稿活跃图片任务防重复创建

历史 CatalogService 的 Idempotency-Key 锁只针对相同请求键，无法阻止并发不同 Key 重复启动两次可能付费的图片编辑。现以 `AgentTasks.create` 内对组织/工作区 scoped 的 catalog_tasks 行 `FOR UPDATE` 串行化同草稿图片建单，检查相同 scope 内 intent=`CATALOG_IMAGE_GENERATION` 是否仍在 `QUEUED`、`RUNNING`、`WAITING_RETRY`、`WAITING_CONFIRMATION`、`UNKNOWN`；存在则 `409 IMAGE_TASK_ALREADY_ACTIVE`。旧 Key 通过已有 idempotency 存储先返回原响应。数据库迁移 007 另以唯一局部索引防止绕过 API、并发写入导致两个活跃任务。

`SUCCEEDED`、`FAILED`、`PARTIAL`、`CANCELLED` 为不阻断新版本的终态（仍需业务授权），但 `UNKNOWN` 必须先对账。迁移在创建索引前检查是否有历史重复活跃记录；有则拒绝整笔迁移、保留数据等待管理员人工排查，不做破坏性修复。隔离 PostgreSQL 迁移/回滚负例与 API 并发回归已通过；完整内部 Chromium E2E 11/11 已通过。仍未进行真实模型/正式业务库和生产发布验收，ADR 维持 Proposed。

日期：2026-11-13。状态：**Proposed（隔离后端与浏览器 E2E 已通过，真实模型及生产部署仍未验收）**。

## 问题与既有基础

商品实拍图的 AI 图片编辑需要可追溯、可审核的主图与详情图。必须保持 ADR-013 私有原图及版本、ADR-014 AgentTask/attempt/Artifact 的租约/预算/UNKNOWN、ADR-015 固定输入与人工确认，不另造任务状态机，不绕开 Business API/Membership/MCP 权限边界。

## 已实现的决定

- 图片任务使用 `CATALOG_IMAGE_GENERATION`，绑定原 catalog_task_versions 的输入版本/摘要，最多将4张原图送入 Provider。没有实拍图时外部调用前失败、费用为0。
- 仅当后端环境同时有 `OPENAI_API_KEY` 与 `AI_IMAGE_MODEL` 时启动图片 Worker。创建任务不代表实际调用；当前 OpenAI 适配器对主图/详情图分别顺序调用图片编辑接口。提示词要求保留真实齿数、孔位、连接件、方向与比例，不自动生成未证实的型号、价格或适配信息。但**提示词不能验证图像真实性**，用户必须人工对照。
- 输出由 `generated_media_versions` 按 role 追加版本，原件与 WebP 预览存私有媒体目录。每条记录包含租户/工作区、固定输入、Provider/Model、来源实拍图、hash/大小/尺寸；Artifact 只保存媒体引用和预览链接，不嵌入大图。
- 仅已有可见 Artifact 的图像允许当前租户访问预览；操作员或组织管理员携带 Idempotency-Key 与 If-Match 明确确认并产生审计记录。AI 不自动修改商品、价格、SKU 或发布。

## 两次外部调用的恢复与费用政策

一次任务包含两次有潜在费用的外部编辑。第二次的 429/5xx、网络不确定或输出角色缺失可能发生在第一次已成功后；当供应商调用不能证明有端到端幂等保障时，**不可自动重放**。当前 Worker 将这类失败标记为 UNKNOWN，保留预算 reserve，须对账后才允许重试/结案；明确的非 429 4xx、结构校验错误可记录为已知的非重试失败。输出必须恰好各有一张 MAIN_IMAGE 和 DETAIL_IMAGE，不能把缺图任务标成功。

`AI_IMAGE_RESERVE_USD_MICROS` 默认 2,000,000 微美元，是两次编辑的一次任务**保守预算估计**，不代表实际开票成本。后续真实产品化必须验证供应商请求幂等/查询关联、部分成功结果对账、费用统计、原图保真和安全审核、版本/私有媒体的备份恢复与规模化存储。

## 验收范围

隔离 PostgreSQL + Fixture Provider 后端测试覆盖私有预览、跨租户 404、真实媒体版本递增、人工确认、固定原图、无原图零费用、429/503 UNKNOWN 禁止重放以及缺少图像角色不标成功。测试不会调用真实 OpenAI 或真实电商平台；浏览器回归与具体通过情况以 docs/VALIDATION.md 最新记录为准。生产发布前须额外审查供应商合同、合规和正式权限/计费。
