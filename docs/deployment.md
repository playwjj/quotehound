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

只为**审核通过且邮箱已验证**的客户签名；其他登录客户的邮箱在 ChatHound 中显示为未验证。客户退出登录时，浏览器中的聊天记录会一并清除。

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

每个人都可以在左下角自己的名字里开启**两步验证**，登录时除密码外还要输入手机验证器 App 的验证码，
建议管理员都开启。不提供恢复码；手机丢失时：

- 由其他管理员在“设置 → 员工账号”关闭该账号的两步验证，所以建议至少有两个管理员；
- 没有其他管理员时，用下面的“忘记管理员密码”命令，它会同时关闭两步验证。

两步验证密钥加密后才存入数据库。加密用的密钥默认自动生成，保存在 `/data/secret.key`；也可以在 `.env` 里设置
`SECRET_KEY`（至少 32 个随机字符）改用自己的。启用后再设置、修改或丢失密钥，已开启的两步验证都无法核对，
需要用“忘记管理员密码”命令逐个处理。

收款账户有改动时，系统给所有管理员发邮件，内容包括操作人和 IP（需已配置邮件）。

## 还价与查看记录

客户收到报价后，可以在报价页填写希望的价格或数量，也可以只留言。还价不会改变报价：在您发送新版本之前，客户仍可接受原报价。
还价会邮件通知您，并列在“待跟进”里；如果不接受还价，可以写邮件说明，或按原价重新发送一版。

后台显示客户打开当前版本的次数和时间，30 分钟内的重复打开算一次；已登录后台的浏览器和直接下载 PDF 不计入。
大多数邮件扫描程序也不会计入，但少数会执行网页脚本的除外；报价被转发后，其他人打开也会计入。所以次数仅供参考。0.5.0 之前的查看没有记录。

## 客户邮箱验证

客户注册后会收到确认邮件，点开链接并按确认后，邮箱标为已验证；通过邮件重置密码也算验证。未验证的客户可以正常询价，
客户列表会标出“邮箱未验证”，请核实后再审核。没有配置邮件时，可在客户详情里手动标为已核实。

## 批量导入

“商品”和“价目表”页面都有“导入 / 导出 CSV”。先下载模板，或导出现有数据，用 Excel 修改后存为 CSV 再上传。
UTF-8 和中文 Windows Excel 的编码都能识别，每个文件最多 5000 行、约 1.9 MB。

- 按 SKU 识别商品。空白单元格表示不修改，不能用来清空内容；没有写在文件里的商品和规格不受影响。
- 价目表中，文件里出现的商品会整体替换为文件中的价格档。
- 从 CatalogHound 同步的商品只导入起订量、基准价、可见性、报关信息等，名称、描述、分类、属性和规格不变；其中基准价会被下次同步覆盖。

## 数据保留

“设置 → 站点”可设置已发邮件、已处理的邮件询价和操作记录的保留天数，超过后永久删除。默认 0，即永久保留；
询价单、报价和发票不受影响。请先确认当地对贸易记录的保存要求。

## 备份与恢复

需要备份两样：数据库，以及 `/data`（商品图片、付款凭证和密钥文件 `secret.key`）。`scripts/backup.sh` 会把两样都存到指定目录，
并删除 14 天以前的旧备份（用 `KEEP_DAYS` 修改）。用 `crontab -e` 设为每天 3 点执行：

```cron
0 3 * * * cd /opt/quotehound && scripts/backup.sh /backup/quotehound >> /var/log/quotehound-backup.log 2>&1
```

备份里有客户资料、密码哈希，`/data` 的备份里还有解密两步验证密钥用的 `secret.key`，请限制访问，并另存一份到其他机器。
如果设置了 `SECRET_KEY`，请另外保存它。

定期检查备份能否恢复：下面的命令把最新的备份装进一个临时数据库，并核对图片和凭证是否齐全，不影响正在运行的系统。

```bash
scripts/check-backup.sh /backup/quotehound
```

恢复到新部署（会覆盖现有数据；把文件名换成要恢复的那一份）：

```bash
docker compose up -d mariadb
gunzip -c quotehound-日期.sql.gz | docker compose exec -T mariadb sh -c 'mariadb -uroot -p"$MARIADB_ROOT_PASSWORD" quotehound'
docker compose up -d quotehound
gunzip -c quotehound-日期.data.tar.gz | docker compose exec -T quotehound tar -C /data -xf -
```

## 升级

先备份，再更新代码并执行 `docker compose up -d --build`。数据库迁移在启动时自动执行；
从 0.1.0 升级时，原有后台账号都成为管理员；“登录可见”的价格改为审核通过后才显示，可在设置中改回。
从 0.3.0 及更早版本升级时，原有客户的邮箱都算未验证；如果启用了 ChatHound 身份验证，他们确认邮箱之前不再签名。
升级到 0.5.0 时，已开启的两步验证会自动改为加密保存，不需要重新设置。
迁移失败则容器不会启动，查看 `docker compose logs quotehound`。

## 忘记管理员密码

```bash
docker compose exec quotehound node api/dist/cli/reset-password.js 管理员邮箱
```

命令会显示新的随机密码，并关闭该账号的两步验证。

## 健康检查

`GET /healthz`。API 与前台任一进程退出，容器都会退出并由 Docker 自动重启。
