# 部署

一台能跑 Docker 的服务器即可，x86 与 ARM 均可。`docker-compose.yml` 包含应用（单镜像、单端口）和 MariaDB。

## 首次部署

1. `cp .env.example .env`，至少设置：

   ```bash
   DB_PASSWORD=一个随机密码        # 只用字母和数字，它会写进连接串
   DB_ROOT_PASSWORD=另一个随机密码
   APP_URL=https://b2b.example.com  # 买家看到的地址，用于邮件链接、sitemap、canonical
   ```

   数据库密码只在第一次启动时生效；之后改 `.env` 不会改数据库里的密码。
2. `docker compose up -d --build`。启动时自动建表。
3. **先完成初始化，再对外开放。** 打开 `http://服务器:8080/admin`，创建管理员并设置站点名、
   币种、语言。在此之前，谁先打开这个页面，谁就能成为管理员。
   可以先在防火墙限制 8080 端口，或通过 SSH 隧道访问：`ssh -L 8080:localhost:8080 服务器`。
   `APP_URL` 为 https 时，登录 cookie 只在 HTTPS 下有效；`localhost` 在 Chrome 和 Firefox 中例外。
4. 在后台"设置"里填写公司信息、通知邮箱和收款账户。

## 反向代理与 HTTPS

用 Nginx、Caddy 等把域名转发到 8080 端口。Nginx 示例：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 25m;   # 图片和付款凭证上传
}
```

有反向代理时，用防火墙禁止外网直接访问 8080。默认信任来自内网地址的 `X-Forwarded-For`，
用于按访客 IP 限流；代理在公网地址时用 `TRUST_PROXY` 指定。

## 环境变量

| 变量 | 说明 |
|---|---|
| `APP_URL` | 站点公开地址，必须与买家访问的一致 |
| `HTTP_PORT`、`DB_PORT` | 本机端口，默认 8080、3306（数据库只对本机开放） |
| `MAIL_FROM` | 发件人，如 `示例公司 <sales@example.com>` |
| `RESEND_API_KEY` 或 `SMTP_URL` | 邮件通道，二选一。都不设则不发邮件，需手动把报价链接发给客户 |
| `IMAP_URL` | 可选，自动收取邮件询价，如 `imaps://用户名:密码@imap.example.com:993/INBOX`；特殊字符需 URL 编码（`@` 写成 `%40`） |
| `IMAP_POLL_MINUTES` | 收信间隔（分钟），默认 5 |
| `ANTHROPIC_API_KEY` | 可选，启用 AI 辅助，使用你自己的 Anthropic 密钥，费用由 Anthropic 向你收取 |
| `AI_MODEL` | 默认 `claude-opus-5-6` |
| `CHATHOUND_IDENTITY_SECRET` | 可选，ChatHound 渠道“身份验证”页签生成的密钥，见“在线客服” |
| `CATALOGHOUND_URL`、`CATALOGHOUND_TOKEN` | 可选的商品同步，token 只需 `catalog.read` |
| `CATALOGHOUND_SYNC_MINUTES` | 自动同步间隔，0 为只手动同步 |

修改后执行 `docker compose up -d`。邮件可在“设置 → 邮件与 AI”发送测试邮件并查看发送记录。

## 邮件询价

设置 `IMAP_URL` 后，系统从启用那一刻起收取新邮件，不处理旧邮件，也不会修改、移动或删除邮箱里的邮件。
建议使用专门的询价邮箱和应用专用密码。自动回复、群发邮件会跳过；主题含报价单号且来自该客户的回信
会归入对应报价单。启用 AI 时询价自动建单，否则在后台“邮件询价”里一键生成。系统不会自动回信。

## 在线客服（ChatHound）

1. 在 ChatHound 新建网站聊天渠道；如果限制了允许的来源，加入 `APP_URL` 的地址。前台是 HTTPS 时 ChatHound 也必须是 HTTPS。
2. 在“设置 → 在线客服”填写 ChatHound 地址和渠道 key（`wg_…`），点“检测连接”，再保存。
3. 可选，让客服看到询价单号和状态：在 ChatHound“自定义属性”新建文本类客户属性（如 `inquiries`），勾选允许访客填写，
   再把 key 填到第三项。属性不存在时 ChatHound 会拒收整条身份信息，请用“检测连接”确认。
4. 批发场景通常用不到退换货，可在 ChatHound 渠道设置里关闭退换货申请入口。
5. 可选，验证客户身份：在渠道的“身份验证”页签生成密钥，设为 `CHATHOUND_IDENTITY_SECRET`。

注册时不验证邮箱归属，所以只为**审核通过**的客户签名；其他登录客户的邮箱在 ChatHound 中显示为未验证。
如果 ChatHound 里还能查订单，审核前请确认申请人确实是该邮箱的主人。客户退出登录时，浏览器中的聊天记录会一并清除。

## AI 辅助与数据

不设置 `ANTHROPIC_API_KEY` 时，不会向 Anthropic 发送任何数据。启用后，下列内容会发送给 Anthropic：

| 功能 | 发送的内容 |
|---|---|
| 识别邮件询价（收到新邮件时自动进行） | 发件人姓名、邮件主题和正文，商品名称和 SKU。邮箱里每封未被跳过的新邮件都会发送 |
| 起草回复 | 客户姓名、公司、国家、备注，询价明细；报价发出后还包括价格 |
| 建议价格 | 商品、数量、客户等级、价目表价格和历史报价，不含客户名称 |
| 翻译商品 | 商品文字 |

结果都是草稿，由员工确认后才生效。默认模型 `claude-opus-5-6` 要求 Anthropic 账号允许保留数据 30 天；
账号启用了零数据保留时，把 `AI_MODEL` 设为 `claude-opus-5-5`。模型因安全策略拒绝时，请求会自动改由
Anthropic 指定的备用模型处理。

## 员工账号

在“设置 → 员工账号”添加。业务员负责报价、邮件询价、客户和开发票；财务负责发票、作废和收款，报价只读；
商品、价格、设置和账号只有管理员能改。改动记录在“设置 → 操作记录”。

## 备份与恢复

需要备份两样：数据库，以及 `/data`（商品图片和付款凭证）。

```bash
docker compose exec -T mariadb sh -c 'mariadb-dump --single-transaction -uroot -p"$MARIADB_ROOT_PASSWORD" quotehound' > quotehound.sql
docker compose exec -T quotehound tar -C /data -cf - . > quotehound-data.tar
```

恢复到新部署（会覆盖现有数据）：

```bash
docker compose up -d mariadb
docker compose exec -T mariadb sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" quotehound' < quotehound.sql
docker compose up -d quotehound
docker compose exec -T quotehound tar -C /data -xf - < quotehound-data.tar
```

## 升级

先备份，再更新代码并执行 `docker compose up -d --build`。数据库迁移在启动时自动执行；
从 0.1.0 升级时，原有后台账号都成为管理员；“登录可见”的价格改为审核通过后才显示，可在设置中改回。
迁移失败则容器不会启动，查看 `docker compose logs quotehound`。

## 忘记管理员密码

```bash
docker compose exec quotehound node api/dist/cli/reset-password.js 管理员邮箱
```

## 健康检查

`GET /healthz`。API 与前台任一进程退出，容器都会退出并由 Docker 自动重启。
