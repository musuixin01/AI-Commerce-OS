# OS-01 — Medusa 独立实验运行说明

本实验不属于 AI Commerce OS 生产服务。其 Node 依赖位于 experiments/medusa-kernel，数据库由 run-poc.mjs 启动带 ai-commerce-os.poc=true 标签的临时 PostgreSQL Docker 容器，随机口令、回环随机端口、无业务卷，运行后停止并删除；不读取主项目 .local/runtime.json，不修改主项目业务表、迁移或发布操作。

## 运行

进入 experiments/medusa-kernel，执行 npm ci、npm run typecheck、npm run test:boundary、npm run license:audit。启动 Docker Desktop Linux Engine 后运行 npm run poc。程序不使用宿主项目的 DATABASE_URL；只允许带随机回环端口的专用 POC_DATABASE_URL。如容器清理失败，按输出的确切容器名称排查，禁止批量删除其他数据库或数据卷。

## 已通过的真实实验

Medusa 2.22.0 Product / Inventory / Stock Location 模块迁移，商品、选项与 SKU 变体、库存项目、仓库、库存数量创建/读取；本地 scope 适配器测试 3/3。另在独立 PostgreSQL 表设置真实 RLS，使用事务内非超级用户角色 poc_scope_client，验证跨组织/工作区读不到其他映射记录，跨组织伪造写入返回 42501。

## 未通过正式准入的边界

测试中的 Subject 为模拟数据，实际 Membership 未接入；Medusa 原生 Product 与 Inventory 表并未纳入本实验的租户 RLS。独立 POC 映射表只保存本地 SKU 变体与库存项的关系，并非官方 Medusa Link。真实租户权限、商品-库存原生链接、持久化迁移、审批审计、版本、故障恢复仍待单独验收。

## 已定位的警告与商用许可

测试启动阶段会输出 Error initializing link modules: Cannot find module '@medusajs/medusa/link-modules'。源码表明 MedusaApp 默认初始化官方 Link 模块；当前只安装单独 Commerce Modules + Framework，没有完整 @medusajs/medusa，因此警告发生在启动时而非关闭时。这条警告不能通过假造 Link 结果或静默吞错视作已修复。若要验证官方链接能力，必须另做隔离的 Link Runtime 验证。

核查具体版本许可后再商用：Product、Inventory 与 Stock Location 包级 MIT；Framework、Types、Utils 的安装版 LICENSE 明确同时包含 MIT 与专有 Enterprise Materials。npm run license:audit 仅形成依赖元数据清单，不构成商业发布授权或正式法律意见。详见 docs/OPEN_SOURCE_FEASIBILITY.md 和 ADR-016。