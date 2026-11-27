# ADR-016 — 商用开源电商核心的引入门槛（Proposed）

日期：2026-10-23；状态：Proposed / 仅允许隔离 POC。关联 [OS-01](../OPEN_SOURCE_FEASIBILITY.md)、ADR-004/005、PROJECT_PLAN。

## 背景
AI Commerce OS 核心差异化是 AI Agent、任务恢复、图文生成、审批审计、MCP、外部平台连接及多端体验。商品变体和库存等通用内核可考虑复用；但直接替换当前 Business API 会破坏数据主权与租户隔离。

## 提案
只对 Medusa **MIT Commerce Modules** 建立 Product+Inventory 隔离试验；Vendure 与现有自研作为对照，Chatwoot 是未来独立客服候选。不提前引入 Medusa Enterprise Materials 或 GPL 核心到闭源发行主体。正式采用时需要锁定版本、逐包许可证及传递依赖审查、租户和工作区隔离负例、撤权/审计/审批兼容、数据库迁移及回滚演练。

## 状态限制
本 ADR 不表示已经选择或采用 Medusa，不修改任何现有生产 API/数据库，不授权任何店铺发布或消息发送。详尽标准、来源和当前阻塞见 OS-01。达标后再出单独 Accepted ADR。
