# OS-01 — 开源电商底座商用与集成可行性（2026-10-23）

状态：候选方案/隔离验证准备；不是已选定生产底座、完成实际迁移或法律意见。产品仍定位为多店铺运营工作台，外部电商平台仍是订单/库存/交易事实源。
## 2026-10-27：真实实验补充及商用门槛

当前锁定 @medusajs/product、@medusajs/inventory、@medusajs/stock-location、@medusajs/framework 2.22.0。隔离 PostgreSQL 中，商品与选项/变体/SKU、库存项目、Stock Location、库存数量均已通过真实数据库迁移/写入/读取。临时 POC 绑定表启用 FORCE ROW LEVEL SECURITY，事务采用 SET LOCAL ROLE poc_scope_client 与组织/工作区 GUC；跨组织、跨工作区 SELECT 隐藏记录，跨组织 INSERT 返回数据库 42501。另有 3/3 内存适配器权限单测。**这些测试没有为 Medusa Product/Inventory 原生表添加租户 RLS，也未接真实成员授权、审计或官方 Link**，不能代表多租户 SaaS 通过验收。

此前把 MODULE_NOT_FOUND 定位为关闭异常有误：阅读 @medusajs/modules-sdk/dist/medusa-app.js 并复现后，确认启动阶段 initializeLinks 尝试加载默认 @medusajs/medusa/link-modules；目前隔离 POC 只安装单独 Commerce Modules 和 Framework，因此 SDK 捕获并记录 Error initializing link modules，基本 CRUD 继续成功。要验证官方 ProductVariant↔Inventory Link，必须评估/隔离引入正式 Link 运行时，不得通过隐藏日志或假 Link 宣称解决。

可重复执行 npm run license:audit：此次锁文件扫描 636 个依赖节点，458 个声明 MIT、112 个 Apache-2.0 等，未在**元数据**发现 GPL/AGPL/SSPL/BUSL；但 @medusajs/framework、@medusajs/types、@medusajs/utils 的 LICENSE 明确同时涉及 MIT 与专有 Enterprise Materials（声明 SEE LICENSE IN LICENSE）。另外 connect-dynamodb 和 parent-require 的锁文件许可证字段缺失，安装包许可证文本均可见 MIT，但仍待核查。**包级许可证或本清单不代表源码逐文件权利、全部传递依赖及闭源/私有化部署已合法获准**。正式商业交付前须锁版本、核企业专有文件边界、NOTICE/SBOM、商标、供应商与法律条款。

结论：Medusa 基础商品/库存模块可用性得到实验证据，但原生 Link、多租户正式集成、许可证文件边界与全系统升级/回滚/成本尚未通过；ADR-016 仍为 Proposed。复现实验与清理说明见 experiments/medusa-kernel/README.md。


## 许可证初审（具体版本与传递依赖须在引入时复查）

| 候选 | 官方许可证 | 商用限制与取舍 |
| --- | --- | --- |
| Medusa Commerce Modules | 核心 MIT；Enterprise Materials 为专有商业许可 | 可开发商业 SaaS、闭源/分发产品，保留 MIT 通知；严禁把 Medusa Enterprise RBAC/其他标注的专有材料当 MIT 核心使用。首选隔离验证。 |
| Chatwoot 社区版 | 社区代码 MIT Expat，enterprise/ 单独许可 | 可商用；不可未经授权使用企业版材料；第三方资源、标志/商标另行核查。作为独立客服候选而非 Commerce Kernel。 |
| Saleor | BSD-3-Clause | 可商用，保留通知与免责声明，不得暗示获得作者背书；Python 技术栈迁移成本高。 |
| Vendure | GPLv3，另有商业许可及插件例外 | 可收费；修改/分发 Vendure 核心受 GPLv3 约束，单独发布插件可享例外；可通过 API 独立连接。封闭式分发前需单独评估。 |

来源（2026-10-23）：
- https://github.com/medusajs/medusa
- https://github.com/medusajs/medusa/blob/develop/ENTERPRISE-LICENSE.md
- https://docs.medusajs.com/resources/commerce-modules
- https://github.com/chatwoot/chatwoot/blob/develop/LICENSE
- https://github.com/vendurehq/vendure/blob/master/LICENSE.md
- https://github.com/vendurehq/vendure/blob/master/license/license-faq.md
- https://github.com/saleor/saleor/blob/main/LICENSE

未审查具体发布版本及 npm 传递依赖，不能以仓库的顶层 MIT 断定整套商业交付许可证无风险。商业发布需要锁定版本、SBOM/SPDX 许可证/NOTICE、素材和商标权利、AI 服务合同、店铺平台官方授权、隐私与安全合规，并请适用法域专业法律顾问复核。

## 2026-10-25：AI 电商运营与 Agent 安全的直接相似项目

这批项目不是同一种底座。应按“电商内核 / 卖家运营技能 / Agent 安全 / 客服 / 协议”分层比较，避免把一个 Skills 仓库误当成可部署平台。

| 项目 | 重合点 | 适合借鉴/复用 | 边界与风险 |
| --- | --- | --- | --- |
| [Agentful](https://agentful.app/) | AI 通过 MCP 操作商品、订单、报表，强调作用域权限、审计写入和插件扩展 | 作为 AI 运营工作台与安全操作面设计参考，重点研究权限收敛和插件契约 | 网站描述为 single-shop；本轮尚未确认可核验的源码仓库与许可证，暂不复制代码 |
| [eCommerce-Skills](https://github.com/nexscope-ai/eCommerce-Skills) | 商品研究、营销、供应链、业务分析 Skills | 适合作为运营技能目录、输入/输出契约和工作流拆分参考；该仓库标注 MIT | Skills 不是完整 SaaS、租户系统或任务恢复引擎；引入前检查每项技能和依赖 |
| [AI-Cross-Border-Ecommerce-Agent-Toolkit](https://github.com/heqiangdiao-wq/AI-Cross-Border-Ecommerce-Agent-Toolkit) | 市场研究、产品策略、Listing、主图、视频、广告与评论分析闭环 | 适合作为跨境卖家 SOP 与 AI Skill 覆盖面参考；仓库声明 MIT | 随仓库提供的原始 38 页运营手册权利须单独核查；README 也标注原材料含违规操作案例。未确认版权前不得复制 PDF/内容，产品能力必须遵守平台规则 |
| [alex-hahn/agentic-commerce](https://github.com/alex-hahn/agentic-commerce) | MCP 电商安全、精确购物授权、单次授权、防提示注入、哈希链审计 | MIT；作为 Agent 安全边界、授权状态机和威胁模型参考 | 侧重“Agent 代买”，并非商家多平台运营 OS；需要独立评估成熟度与威胁覆盖 |
| [anlan-dev/cross-border-ai](https://github.com/anlan-dev/cross-border-ai) | LangGraph + MCP，多 Agent 跨境运营、市场/产品/内容/合规 | 用于对照多 Agent 编排与 MCP 工具分层 | 仓库声明 GPL-3.0，且当前可见项目规模较小；不作为闭源商业产品代码底座，除非经许可证审查确认可接受相应义务 |
| [ACP](https://www.agenticcommerce.dev/) | 面向 AI Agent 的程序化交易与 checkout 互操作规范 | 作为未来 Agent 发现商品/发起结账时的协议研究项 | 是协议而不是完整运营平台；具体协议实现与支付/平台授权仍需单独核查 |

## 选型结论（范围限定为本轮候选）

目前没有在这批已核查候选中发现一个成熟项目能同时覆盖：跨外部平台的店铺运营、租户/工作区隔离、AgentTask/UNKNOWN 恢复、商品图文生成及版本、审批审计、MCP、运营 Skills 与统一工作台。此结论只代表本轮候选，不证明全网不存在其他实现。

因此采用分层路线：
1. **Medusa**：继续作为 Product/Inventory 内核的首选隔离 POC；是否正式采用由真实模块测试决定。
2. **eCommerce-Skills + AI-Cross-Border Toolkit**：只提取经过许可/合规审查的技能结构与运营流程思想，不整库照搬；原始 SOP PDF 单独排除，除非明确获得使用权。
3. **Agentful**：架构与交互参考；确认源码与许可证前不做代码复用。
4. **agentic-commerce**：仅参考 MCP 安全、精确授权、审计和提示注入防御；不替换现有 AgentTask/审批运行时。
5. **ACP**：作为未来面向 Agent 的渠道/checkout 协议评估项，不进入当前 POC 范围。
6. **Chatwoot**：仍是独立客服子系统候选。

Medusa 2.22.0 已在隔离 PostgreSQL 中真实加载；数据库迁移、Product create/read、Inventory item create/read 均通过，POC adapter 对跨组织、跨工作区、撤权访问的拒绝测试通过。但租户映射目前仅在内存，不能证明数据库层租户隔离。Medusa 模块关闭时另有 MODULE_NOT_FOUND 错误堆栈；POC 子进程以有界关闭后退出，虽 CRUD 通过，生命周期关闭异常仍待定位。完整验收尚未完成。

## 领域边界（不得静默改变）

- Medusa 官方说明其并不原生提供完整 SaaS 多租户隔离：organization_id/workspace_id/shop scope 必须由 AI Commerce OS 的 Business API 注入并强制验证，含后台任务、批量导出、对象和日志。多店/渠道字段不等于租户隔离。
- Product/SKU 是本地商品及变体；Listing 是特定授权外部平台的商品投影；订单与库存标来源、同步时间和快照状态，不取代电商平台交易事实源。
- 现有 catalog_tasks、media_assets、AgentTask/attempt/Artifact、审批、审计、MCP、UNKNOWN 对账、人工图文确认和私有媒体不能因底座变化而失效。
- 不允许候选模块直接暴露给 MCP 或绕过原有 Business API/审批/审计；不允许模型改价格、库存、外部平台状态。

## 可验收的三方对照

1. 现有自研：固定一组模拟 Product/SKU/Listing/库存快照、租户权限、幂等/版本与审批基准；记录实现复杂度、变更成本和现有测试结果。
2. Medusa：在 **独立进程、独立测试库、锁定版本** 中试 Product 与 Inventory Modules；实现薄适配器，不修改已有 migrations/API。验证创建/读取/变体、库存位置和来源标记、SKU 约束、隔离、撤权、版本冲突、失败恢复、运行与升级成本。
3. Vendure：比较独立 GraphQL/插件接入代价；GPLv3 Core/插件例外必须符合预定发行模式。Chatwoot 作为客服独立验证 API/事件、脱敏/隔离与可见人工接管，暂不进入 Product POC。

准入：模拟业务成功、跨组织/工作区/被撤权全部拒绝、保留审批与审计追踪、可回滚映射、不改变外部平台事实源、许可证清单可复核、升级运维成本确实低于自研。任何一项失败则不替换已有内核。最终迁移需要新的 Accepted ADR 与兼容/回滚计划。

## 已做、未做

- 已核查项目的 DOMAIN_MODEL、DATA_MODEL、SECURITY、当前 Git 和官方许可证、Medusa Product/Inventory 文档。
- `experiments/medusa-kernel/` 独立安装并锁定 `@medusajs/product`、`@medusajs/inventory`、`@medusajs/framework` 2.22.0；npm 元数据中的两个模块包均标注 MIT。POC typecheck 通过，租户边界测试 3/3 通过。
- 一次真实隔离 PostgreSQL 运行完成 Medusa Product/Inventory 迁移与 Product/Inventory item CRUD；临时容器由 runner 清理。关闭 Medusa 模块时出现 `MODULE_NOT_FOUND` 堆栈，需查清后再作为干净、可重复的集成通过。
- 没有更改主项目依赖、业务数据库或真实平台连接。下一步是定位关闭异常、补 product variant ↔ inventory/stock location/stock level 的关系验证、审查传递依赖许可证并证明 DB/业务 API 层租户隔离。E2-01b 仍是产品功能执行指针。
