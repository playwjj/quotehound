# QuoteHound 架构（草案，2026-12-22）

## 技术选型

| 层 | 选型 | 理由 |
|---|---|---|
| 运行时 | Node.js + TypeScript | 与 CatalogHound/ChatHound 同栈，代码与经验复用 |
| API | NestJS | 模块化、守卫/管道齐全，Hound 家族统一 |
| 查询 | Kysely | 类型安全 SQL，无 ORM 黑盒，迁移可控 |
| 数据库 | MariaDB（MySQL 兼容） | Hound 家族统一；单机部署轻，JSON 字段够用 |
| 后台 | Vue 3 + Element Plus | 与 CatalogHound/ChatHound 后台一致 |
| 前台 | Vue 3 SSR（Nuxt 或 Vite SSR，预研定） | SEO 是 B2B 展示站的命门，必须服务端渲染 |
| 部署 | 单 Docker 镜像 + compose（app + MariaDB） | 自托管开箱即用，与其他 Hound 一致 |
| 邮件 | Resend API / SMTP 二选一 | 询价/报价/付款提醒通知 |
| 图片 | 本地存储起步，S3/R2 可选；sharp 做 WebP/多尺寸 | 图片管线是展示站性能关键 |

仓库结构：pnpm monorepo（apps/api、apps/admin、apps/storefront、packages/shared）。

## 模块划分

- **catalog**：商品/分类/属性，前台目录与详情；数据源可独立维护或 CatalogHound 同步（只读镜像）
- **customers**：注册、审核、等级、免税标记、登录态
- **pricing**：价目表（等级 × 商品）、阶梯价、折扣模式、MOQ、含税口径
- **quotes**：询价单、报价、状态机（待报价→已报价→已接受/已拒绝/已过期）、还价（v2）
- **invoices**：PI/商业发票生成（PDF）、付款计划、收款登记、逾期提醒
- **content**：页面/博客/导航/横幅，多语言字段
- **media**：上传、派生尺寸、WebP、alt 文本
- **leads**：询价线索、来源页/UTM、通知
- **settings**：站点、域名、Logo、主题色、语言、银行账户、税率预设

## 核心数据模型

- products / variants / categories / attributes
- customers（tier、approval_status、tax_exempt）
- price_lists / price_tiers（min_qty、unit_price 或 discount_pct）
- quote_requests / quote_lines（询价价与报价价分列，含税率、Incoterms、币种、有效期）/ quote_events
- invoices（type: proforma/commercial，关联 quote，金额快照锁定）/ payment_terms（分期）/ payments（收款登记）
- pages / posts（多语言 JSON 字段）/ media

金额原则：报价单、PI、商业发票三方金额与税口径一致；单据生成时锁定快照，
后续改价不回溯已发单据。金额用定点数（decimal），不用浮点。

## 边界

- 不做在线支付网关、库存扣减、物流、账期授信、税务计算、会计总账
- 税是字段与口径（出口零税率/国内税率预设、含税切换），不是计算引擎
- CatalogHound 同步为可选：无 CatalogHound 时内置商品管理可独立运行

## 待预研

1. 前台 SSR 方案：Nuxt（全家桶）vs Vite SSR（轻）——看与 NestJS API 的整合成本
2. PDF 生成：服务端 headless 渲染 vs 模板库（报价单/PI/发票版式）
3. CatalogHound 同步协议：复用其对外 API 与授权模型
