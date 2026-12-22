# QuoteHound

自托管 B2B 网站系统：商品目录、询价篮、报价单、形式发票与支付状态跟踪——
**不做在线支付，为批发而生**。

[English](README.md) · [策划案](docs/plan.md) · [架构](docs/architecture.md)

> 状态：策划阶段 / pre-alpha。策划案与架构文档已就位，代码尚未开始。

## 为什么做

B2B 卖家（工厂、批发商、跨境贸易商）不需要购物车。他们需要一个快的产品展示站：
买家浏览目录、把商品加进询价篮、提交询价；价格分级、可议价，付款走电汇分期
（定金 + 尾款）。

这类站现在普遍用 WordPress + 页面构建器 + 表单插件拼：慢、脆、没有真正的报价流程。
QuoteHound 用一个 Docker 镜像跑完整个闭环：

**目录 → 询价 → 报价 → 形式发票（PI）→ 定金 → 尾款 → 商业发票**

## 功能（规划）

### 前台
- 商品目录：分类树、属性筛选、搜索、详情页（规格表、阶梯价或"询价"按钮）
- 询价篮：MOQ 校验、交期与备注
- 内容页（公司介绍、资质证书、工厂实拍、博客）做 SEO
- 多语言（中/英起步）、URL 前缀、hreflang
- SEO：SSR、sitemap、Product/Organization 结构化数据、meta 可编辑
- 移动端优先，图片自动 WebP 与多尺寸

### 客户侧
- 批发客户注册、商家审核、客户等级
- 登录后看等级价，未登录看零售价或询价按钮
- "我的询价单"：报价状态、接受/拒绝、付款状态

### 商家后台
- 商品管理，或从 [CatalogHound](https://github.com/playwjj/cataloghound) 同步
- 按客户等级的价目表、阶梯价（数量档）与百分比折扣
- 报价流程：逐行定价、贸易术语（EXW/FOB/CIF/DDP）、运费、币种、有效期、
  税字段（出口零税率或国内增值税，含税/不含税口径切换）
- 形式发票（PI）带收款账户、付款计划（定金/尾款）、手动登记收款、逾期提醒
- 商业发票带 HS 编码与重量（报关用）
- 线索管理（来源页/UTM）、邮件通知

### 明确不做
- 在线支付网关（B2B 走电汇，QuoteHound 只跟踪状态）
- 库存扣减、物流、账期授信审批
- 税务计算与会计总账（税是字段，不是计算）

## 技术栈

- **Node.js + TypeScript**，NestJS API，Kysely 查询构建
- **Vue 3** + Element Plus 后台；SSR 前台
- **MariaDB**（兼容 MySQL）
- 单 Docker 镜像，pnpm monorepo
- 与 CatalogHound / ChatHound 同栈——Hound 家族自托管电商工具

## 路线图

见 [docs/plan.md](docs/plan.md)：6 周到 v1（目录 → 询价/报价 → 客户等级 →
多语言/SEO → CatalogHound 同步 → Docker 发布）。

## License

MIT © 2026 playwjj
