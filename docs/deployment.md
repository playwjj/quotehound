# 部署

一台能跑 Docker 的服务器即可。`docker-compose.yml` 包含应用（单镜像、单端口）和 MariaDB。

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
| `CATALOGHOUND_URL`、`CATALOGHOUND_TOKEN` | 可选的商品同步，token 只需 `catalog.read` |
| `CATALOGHOUND_SYNC_MINUTES` | 自动同步间隔，0 为只手动同步 |

修改后执行 `docker compose up -d`。邮件可在"设置 → 邮件"发送测试邮件并查看发送记录。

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
迁移失败则容器不会启动，查看 `docker compose logs quotehound`。

## 忘记管理员密码

```bash
docker compose exec quotehound node api/dist/cli/reset-password.js 管理员邮箱
```

## 健康检查

`GET /healthz`。API 与前台任一进程退出，容器都会退出并由 Docker 自动重启。
