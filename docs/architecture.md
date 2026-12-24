# QuoteHound 架构（v1–v2，2026-12-22）

## 技术选型

| 层 | 选型 | 理由 |
|---|---|---|
| 运行时 | Node.js + TypeScript | 与 CatalogHound/ChatHound 同栈，代码与经验复用 |
| API | NestJS | 模块化、守卫/管道齐全，Hound 家族统一 |
| 查询 | Kysely | 类型安全 SQL，无 ORM 黑盒，迁移可控 |
| 数据库 | MariaDB（MySQL 兼容） | Hound 家族统一；单机部署轻，JSON 字段够用 |
| 后台 | Vue 3 + Element Plus | 与 CatalogHound/ChatHound 后台一致 |
| CSS | 前台 Tailwind CSS；后台 Element Plus 自带 | 前台要商家可换主题色/自定义外观，utility + CSS 变量最灵活；后台求快用组件库 |
| 前台 | Nuxt（Vue 3 SSR） | SEO 是 B2B 展示站命门；路由/i18n/图片/sitemap 现成模块，避免 Vite SSR 自研轮子 |
| 部署 | 单 Docker 镜像 + compose（app + MariaDB） | 自托管开箱即用，与其他 Hound 一致 |
| 邮件 | Resend API / SMTP 二选一 | 询价/报价/付款提醒通知 |
| 图片 | 本地存储（`DATA_DIR`）；sharp 做 WebP/多尺寸。S3/R2 未实现 | 图片管线是展示站性能关键 |

仓库结构：pnpm monorepo（apps/api、apps/admin、apps/storefront、packages/shared）。

## 模块划分

- **catalog**：商品/分类/属性，前台目录与详情；数据源可独立维护或 CatalogHound 同步（只读镜像）
- **customers**：注册、审核、等级、免税标记、登录态、客户动态与跟进记录
- **pricing**：价目表（等级 × 商品）、阶梯价、折扣模式、MOQ、含税口径
- **quotes**：询价单、报价、状态机（待报价→已报价→已接受/已拒绝/已过期）；每次改动记录操作人和前后值
- **invoices**：PI/商业发票生成（PDF）、付款计划、收款登记、逾期提醒
- **content**：页面/博客/导航/横幅，多语言字段
- **media**：上传、派生尺寸、WebP、alt 文本
- **leads**：询价线索、来源页/UTM、通知
- **auth**：后台会话、两步验证、角色（管理员/业务员/财务）、操作记录
- **inbound**：IMAP 收信、粘贴邮件，转成询价单
- **ai**：可选，调用 Anthropic API；只返回草稿和建议
- **chat**：嵌入 ChatHound 客服窗口，提供访客身份签名和询价单号
- **dashboard**：询价、转化、回款、客户排行
- **settings**：站点、域名、Logo、主题色、语言、银行账户、税率预设

## 核心数据模型

- products / variants / categories / attributes
- customers（tier、approval_status、tax_exempt）/ customer_activities、customer_tags、customer_notices、mail_preferences（都按邮箱）
- price_lists / price_tiers（min_qty、unit_price 或 discount_pct）
- quote_requests / quote_lines（询价价与报价价分列，含税率、Incoterms、币种、有效期）/ quote_events
- invoices（type: proforma/commercial，关联 quote，金额快照锁定）/ payment_terms（分期）/ payments（收款登记）
- inbound_emails（原文、识别结果、关联询价单）/ audit_log（操作人、动作、改动）
- pages / posts（多语言 JSON 字段）/ media

金额原则：报价单、PI、商业发票三方金额与税口径一致；单据生成时锁定快照，
后续改价不回溯已发单据。金额用定点数（decimal），不用浮点。

## 边界

- 不做在线支付网关、库存扣减、物流、账期授信、税务计算、会计总账
- 税是字段与口径（出口零税率/国内税率预设、含税切换），不是计算引擎
- CatalogHound 同步为可选：无 CatalogHound 时内置商品管理可独立运行

## 前台选型结论（2026-12-22）

**Nuxt（Vue 3 SSR）做前台，Vue 3 + Element Plus SPA 做后台，NestJS 只做 API。**

- 备选 Astro：目录/内容页性能极佳，但询价篮、客户中心、报价查看都是重交互，
  islands 拼凑不如全 Vue 一致；团队已有 Nuxt 经验（story-engine-web）。
- 备选 Vite SSR 自研：最轻，但路由、i18n、SEO meta、sitemap 全要自己拼，
  省的体积不值维护成本。
- Nuxt 现成件：@nuxtjs/i18n（多语言）、useSeoMeta。多尺寸图片由 API 上传时生成，
  sitemap/robots 是两个小的 server route，未用额外模块。
- 部署形态：单镜像内双进程（NestJS API + Nuxt SSR，`docker/supervisor.mjs` 拉起，
  任一退出则容器退出并由 Docker 重启）。
- 前台不直连数据库，一律走 NestJS API，与后台共用 packages/shared 类型。
- CSS 分工：前台 Tailwind（商家主题色/字体走 CSS 变量注入，不重编译）；
  后台 Element Plus。备选 UnoCSS（Vue 生态、更快），但 Tailwind 生态与
  现成模板/组件资源更厚，选 Tailwind。

## 请求路径

对外只有一个端口，由 API 进程监听：`/api`、`/media`、`/healthz` 自己处理，`/admin`
返回后台静态文件，其余转发给只监听本机的 Nuxt。浏览器请求全部同源，不需要 CORS，
会话 cookie 为 HttpOnly。开发时由 Nuxt 与 Vite 各自代理 `/api`、`/media` 到 :3001。

## 关键规则

- 取价顺序：客户等级的价目表 → standard 价目表 → 商品基准价；同一价目表内规格价优先于
  商品价，再到整表折扣。等级价只对审核通过的客户生效。折扣百分比只用于站点默认币种。
- 报价每次发送产生新版本号，客户只能接受自己看到的那个版本。
- 客户还价只是对某一版本的提议，保存在 `quote_requests.counter_offer`，不改报价行；新版本发出或客户答复后清除，内容留在 `quote_events`。
- 查看次数由客户浏览器里的脚本上报，不在读取接口里计数，否则多数邮件扫描和服务端渲染都会被算进去。
- 跟进规则只写在 `FollowUpsService.rules()` 一处，待跟进列表和每日汇总邮件都从它取。`follow_up_notices` 记录哪张单的哪个原因已通知过；`occasion`（版本号、日期、付款期）变了才算新事项。
- 每日汇总由定时任务每 10 分钟检查一次，到了设定的钟点且当天未发才发；当天日期存在 settings 表，重启不会重发。
- 复制出的报价单在发送前，客户看不到，也不计入看板。
- 订单进度是报价单上的几个字段，由员工填写，不是单独的订单对象，也不扣库存、不对接物流；进行中的订单不能重新报价。
- 导出文件里，客户填写的文字若以 `=`、`+`、`-`、`@` 开头会加上单引号，避免在 Excel 里被当成公式执行。
- 付款记在形式发票上；"逾期"由到期日实时推算，不单独存储。已有收款的发票不能作废。
- 游客询价不会因为邮箱相同就归到注册账号，因为注册时邮箱还没有验证。邮箱验证通过的那一刻（客户点确认、重设密码，或员工代为核实），之前的游客询价才归入账号；之后未登录提交的询价不再自动归入。员工在客户动态里始终能看到全部。
- 客户动态以邮箱识别客户，游客也有。读取时合并四处：报价单的 `quote_events`、不属于任何报价单的 `customer_activities`（跟进记录、注册、审核、等级）、发给客户的邮件、尚未处理的来信；单据事件不重复写入。
- 客户动态只显示邮件的主题和发送状态，不显示正文，因为正文带有客户的私有链接。邮件按保留天数清理后，动态里也不再显示。
- 跟进记录只能由作者本人或管理员删除，删除的内容留在操作记录里。
- 后台接口默认：登录员工可读，只有管理员可写；其他角色的写权限用 `@Roles` 逐个放开。
- 漏斗、流失原因和客户排行都由 `SalesService.facts()` 的同一批询价算出，客户页的漏斗也是，口径不会不一致。询价按提交日期归期，再看它目前走到哪一步。
- 已付定金指形式发票的第一期付清，已付清指全部付清；只有一期时两步同时完成，不计“定金到付清”的天数。各步天数从首次报价、最近一次接受和收款日期算起。
- 金额排行只按一种币种比较，不同币种不相加、不换算。有账号的客户按账号邮箱合并。
- 流失原因存在 `quote_requests.lost_reason`，发出新版本时清除；不予报价的询价不算流失。
- 客户分层、采购间隔和“建议联系”只在 `ContactsService.all()` 一处计算，不存库；客户列表、客户页、导出和每日汇总邮件都从它取。它一次读出全部客户，适合几千到几万个客户的规模。
- `customer_notices` 记录哪位客户的哪个原因已通知过；`occasion` 是上次下单或最近往来的日期，变了才算新事项。
- 员工写给客户的跟进邮件一次一封，都带退订链接和 `List-Unsubscribe` 邮件头；退订只限制这类邮件。页面上要点按钮才生效，打开链接不会退订。退订令牌是随机的，不含邮箱。
- 邮件附件随 `emails` 行保存，发出后清空。
- 样品单只能抵扣一次大货；看板按询价日期归期，样品单不计入转化率。
- AI 看不到客户邮箱和电话字段（邮件正文里写了的除外），报价发出前的价格也不会进入回复草稿。
- 只为审核通过且邮箱已验证的客户向 ChatHound 签名；签名密钥只在服务端。
- 邮箱确认要在页面上点按钮，不是打开链接就生效，因为邮件扫描程序会自动打开链接。
- 后台两步验证按 RFC 6238 实现，每个验证码只能用一次；不设恢复码，少一种能绕过验证的凭据，由其他管理员或服务器命令关闭。
- 两步验证密钥用 AES-256-GCM 加密存储，并与账号绑定；加密密钥不在数据库里，只拿到数据库备份无法算出验证码。
- 接口的错误信息是英文，后台在 `apps/admin/src/errors.ts` 翻译；新增错误信息而没有译文时，API 测试会失败。
- 后台界面以中文原文为键，用 `tr('中文')` 取文字，英文在 `apps/admin/src/en.ts`；漏译同样会让测试失败。一个中文词有多种意思时，用 `tr('客户@one')` 这样的后缀区分，后缀不显示。
- CSV 导入先检查整个文件，有一行出错就全部不写入；检查和写入走同一段代码，在一个事务里完成。
- 邮件先写入 `emails` 表再发送，失败重试；未配置邮件时记为"未发送"。

## 已定的预研项

1. **PDF**：用 pdfkit 直接排版，不用 headless 浏览器，镜像不必带 Chromium。
   中文字体用镜像内的文泉驿正黑，可用 `PDF_FONT` 替换。
2. **CatalogHound 同步**：读取其 API（token 只需 `catalog.read`），单向镜像。文字、图片、
   属性、规格、分类和基准价以 CatalogHound 为准；网址别名、起订量、可见性、报关信息
   在 QuoteHound 维护。对方下架则隐藏；对方不可用时不改动任何商品。
