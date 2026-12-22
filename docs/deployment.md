# 部署（规划，v1 发布时补全）

目标形态：单 Docker 镜像 + docker compose（app + MariaDB），
与 CatalogHound/ChatHound 一致的自托管体验。

```yaml
# 规划中的 compose 形态（v1 前不可用）
services:
  quotehound:
    image: passport888/quotehound:latest
    ports: ["8080:8080"]
    environment:
      DATABASE_URL: mysql://quotehound:change-me@mariadb:3306/quotehound
      APP_URL: https://b2b.example.com
    volumes:
      - quotehound-data:/data
  mariadb:
    image: mariadb:11
    environment:
      MARIADB_DATABASE: quotehound
      MARIADB_USER: quotehound
      MARIADB_PASSWORD: change-me
      MARIADB_ROOT_PASSWORD: change-me-too
    volumes:
      - mariadb-data:/var/lib/mysql
volumes:
  quotehound-data:
  mariadb-data:
```

要点（v1 落地时逐项验证）：首次启动引导（管理员账号、站点名、币种、语言）、
反向代理与 HTTPS、备份（数据库 + /data 卷）、升级迁移自动执行。
