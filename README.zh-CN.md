<p align="center"><img src="docs/assets/logo.png" alt="QuoteHound logo" width="160"></p>

# QuoteHound

企业自托管 B2B 平台：商品目录、询价篮、报价单、形式发票与支付状态跟踪——
**不做在线支付，为企业批发经营管理而生**。

[English](README.md) · [策划案](docs/plan.md) · [架构](docs/architecture.md)

> 状态：“功能”一节列出的都已可用。已发布的版本和 `main` 上的新内容见 [CHANGELOG.md](CHANGELOG.md)。

## 截图

![前台首页](docs/assets/screenshots/zh/storefront.png)

| ![商品页与阶梯价](docs/assets/screenshots/zh/product.png)<br>商品页与阶梯价 | ![客户看到的报价单：接受、提出修改或拒绝](docs/assets/screenshots/zh/buyer-quote.png)<br>客户看到的报价单：接受、提出修改或拒绝 |
|---|---|
| ![后台逐行报价](docs/assets/screenshots/zh/admin-quote.png)<br>后台逐行报价 | ![形式发票：定金与尾款](docs/assets/screenshots/zh/admin-invoice.png)<br>形式发票：定金与尾款 |
| ![询价与报价列表](docs/assets/screenshots/zh/admin-quotes.png)<br>询价与报价列表 | ![经营看板](docs/assets/screenshots/zh/admin-dashboard.png)<br>经营看板 |

图中的公司、客户和数据均为虚构。

## 为什么做

QuoteHound **不是市面上的 B2B 平台**。阿里国际站、中国制造网那类是多卖家
marketplace，卖的是流量和线索；企业在里面租一个店铺，客户和数据都不归自己。

QuoteHound 相反：它是企业为自己经营管理而自建的 B2B 平台——自己的商品目录、
客户与等级、价目表、询价、报价、发票、支付状态，全部跑在自己的服务器上，
数据归企业自己。更像一套带公开目录前台的轻量贸易经营管理系统，
而不是别人商场里的一个铺位。

B2B 卖家（工厂、批发商、跨境贸易商）不需要购物车。他们需要一个快的产品展示站：
买家浏览目录、把商品加进询价篮、提交询价；价格分级、可议价，付款走电汇分期
（定金 + 尾款）。

这类站现在普遍用 WordPress + 页面构建器 + 表单插件拼：慢、脆、没有真正的报价流程。
QuoteHound 用一个 Docker 镜像跑完整个闭环：

**目录 → 询价 → 报价 → 形式发票（PI）→ 定金 → 尾款 → 商业发票**

## 功能

### 前台
- 商品目录：分类树、属性与价格区间筛选、搜索、详情页（规格表、阶梯价或"询价"按钮）
- 询价篮：MOQ 校验、交期与备注
- 样品申请；WhatsApp 按钮（跳转聊天，无需 API 账号）
- 在线客服：嵌入 [ChatHound](https://github.com/playwjj/chathound) 聊天窗口，客服可见客户最近报价的状态和金额，客户动态里有对话链接
- 内容页（公司介绍、资质证书、工厂实拍、博客）做 SEO
- 多语言（中/英起步）、URL 前缀、hreflang
- SEO：SSR、sitemap、Product/Organization 结构化数据、meta 可编辑
- 移动端优先，图片自动 WebP 与多尺寸

### 客户侧
- 批发客户注册、邮箱验证、商家审核、客户等级
- 审核通过后看等级价，未登录看零售价或询价按钮
- "我的询价单"：报价状态、接受/拒绝/还价、付款状态

### 商家后台
- 商品管理，或从 [CatalogHound](https://github.com/playwjj/cataloghound) 单向同步
- 商品和价目表 CSV 批量导入导出，导入前先检查并预览
- 按客户等级的价目表、阶梯价（数量档）与百分比折扣
- 报价流程：逐行定价、贸易术语（EXW/FOB/CIF/DDP）、运费、币种、有效期、
  税字段（出口零税率或国内增值税，含税/不含税口径切换）
- 形式发票（PI）带收款账户、付款计划（定金/尾款）、手动登记收款、逾期提醒
- 商业发票带 HS 编码与重量（报关用）
- 样品单，样品费可抵扣大货
- PDF 目录册，按分类和客户等级导出
- 客户可在线还价，商家以新版本报价回复
- 查看客户何时打开过报价、共几次；老客户返单可复制旧报价
- 订单进度：生产、发货日期、承运商和运单号，客户可在线查看
- 报价单、发票、收款和客户可导出 CSV；后台支持中英文
- 客户动态：询价、报价、付款、发货、邮件和跟进记录按时间排列，未注册的游客也有
- 跟进提醒：未报价、报价未打开或未回复、即将到期、样品无反馈、付款逾期，待跟进列表加每日一封汇总邮件
- 客户维护：新客户/活跃/沉睡/流失分层，按以往订单推算下次采购时间并提醒，标签筛选与导出，
  给单个客户写跟进邮件（可附 PDF 目录，带退订；不做群发）
- 邮件询价：IMAP 自动收信或粘贴邮件
- 经营看板：从询价到付清的转化漏斗与各步天数、流失原因、回款、客户排行
- 角色权限（管理员/业务员/财务）与操作记录；登录可开启两步验证；收款账户变更邮件提醒
- 可选 AI 辅助（用自己的 Anthropic 密钥）：识别邮件询价、起草回复、建议价格、翻译商品
  （[会发送哪些数据](docs/deployment.md)）
- 线索管理（来源页/UTM）、邮件通知

### 明确不做
- 在线支付网关（B2B 走电汇，QuoteHound 只跟踪状态）
- 库存扣减、物流、账期授信审批
- 税务计算与会计总账（税是字段，不是计算）

## 与其他方案对比

| | B2B 平台（阿里国际站等） | WordPress + 插件 | QuoteHound |
|---|---|---|---|
| 客户与数据归谁 | 平台 | 企业 | 企业 |
| 报价流程 | 平台站内信 | 表单插件、手工 | 内置状态机 |
| 等级价/阶梯价 | 受限 | 看插件 | 内置 |
| PI/发票/支付跟踪 | 无 | 无 | 内置 |
| 成本 | 年费 + 广告 | 主机 + 插件费 | 只有自己的服务器 |
| 页面速度 | 平台决定 | 常较慢 | SSR + 图片管线 |

## 技术栈

- **Node.js + TypeScript**，NestJS API，Kysely 查询构建
- **Vue 3** + Element Plus 后台；SSR 前台
- **MariaDB**（兼容 MySQL）
- 单 Docker 镜像，pnpm monorepo
- 与 CatalogHound / ChatHound 同栈——Hound 家族自托管电商工具

## 本地开发

前置：Node.js >= 20、pnpm 9（`corepack enable`）、Docker（跑 MariaDB）
或本地 MariaDB/MySQL。

```bash
pnpm install
cp .env.example .env

# 只起 MariaDB
docker compose up -d mariadb

# 建表 + 种子数据
pnpm db:migrate
pnpm db:seed

pnpm build:shared    # 各 app 共用的类型与金额规则

# 启动各 app（分终端，或 pnpm dev 全起）
pnpm dev:api         # NestJS API      http://localhost:3001/healthz
pnpm dev:storefront  # Nuxt 前台       http://localhost:3000
pnpm dev:admin       # Vue 后台        http://localhost:5173
```

先打开后台：首次会要求创建管理员并设置站点名和币种。

全量构建：`pnpm build`；类型检查：`pnpm typecheck`；测试：`pnpm test`
（需要能建库的数据库账号，默认 `mysql://root:change-me-too@127.0.0.1:3306`，
可用 `TEST_DATABASE_URL` 覆盖）。

浏览器测试：`pnpm build && pnpm e2e`。需要本机装有 Google Chrome，数据库账号同上；截图和日志在 `e2e/output/`。

## 部署

单 Docker 镜像（API + 前台 SSR + 后台静态，小 supervisor 脚本）+ MariaDB。
先在 `.env` 设置 `DB_PASSWORD`、`DB_ROOT_PASSWORD`、`APP_URL`，然后：

```bash
docker compose up -d --build
```

只有一个端口：前台 `http://localhost:8080`，后台 `/admin`。
**对外开放前先在 `/admin` 完成初始化**：在此之前，谁先打开谁就能创建管理员。
HTTPS、邮件、备份、升级见 [docs/deployment.md](docs/deployment.md)。

取舍：单镜像自托管最简单，代价是三进程一起扩缩；部署规模大了再拆容器。

## 发版

与其它 Hound 项目一样 tag 驱动发版。推送 `v*` tag 会构建并推送 Docker 镜像到
[passport888/quotehound](https://hub.docker.com/r/passport888/quotehound)
（版本号 tag + `latest`），并创建 GitHub Release，说明取自 `CHANGELOG.md` 中该版本的一节（必须存在）。镜像支持 amd64 与 arm64。

```bash
git tag v1.1.0
git push origin v1.1.0
```

需配置仓库 secrets：`DOCKERHUB_USERNAME`、`DOCKERHUB_TOKEN`。
CI（`.github/workflows/ci.yml`）在 push/PR 到 `main` 时跑 install、typecheck、
lint、各 app build、测试、对 MariaDB 的迁移/种子冒烟测试，以及浏览器测试。

## 路线图

原计划的 v1、v1.x、v2 除演示站外均已实现。0.4 到 1.0 又追加了邮箱验证、两步验证、
CSV 导入导出、备份脚本、客户还价、报价查看记录、订单进度、英文后台、客户动态、每日跟进汇总、转化漏斗，
以及沉睡客户与复购提醒、客户标签。

未做，暂无时间表：
- 公开演示站
- 图片存 S3/R2（目前存本地磁盘）

[docs/plan.md](docs/plan.md) 作为决策记录保留；各版本内容见 [CHANGELOG.md](CHANGELOG.md)。

## License

MIT © 2026 playwjj
