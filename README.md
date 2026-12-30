# FlashTV

> 超轻量自托管媒体聚合与播放器，按需连接个人媒体库，打开即播。
> Ultra-lightweight self-hosted media aggregator & player — one container, zero external database.

![桌面端截图](docs/screenshots/desktop-1440.png)

![移动端截图](docs/screenshots/mobile-390.png)

## 特性亮点

- **影院级暗色界面**：Apple TV+ 风格的暗色 SPA，桌面与移动端自适应，支持键盘与触控操作。
- **三步上手向导**：3-step 首次启动引导，三步完成管理员与媒体库配置，无需手改配置文件。
- **按需连接**：按需连接个人 Emby / OpenList 媒体库，零后台扫描，媒体流直连。
- **外置播放器**：一键调起 IINA / Infuse / nPlayer / VLC，播放进度自动同步。
- **TVBox / VOD 订阅**：生成带令牌的只读订阅源，供 TVBox 等客户端直接接入。
- **安全加固**：SSRF 防护、HMAC 签名、scrypt 密码哈希，令牌可撤销，权限按角色隔离。

## 性能与部署指标

| 指标 | 数值 |
| --- | --- |
| 运行时内存 | ~65 MB RSS（Node 26 + 内置 SQLite WAL） |
| 初始 JS 包体积 | ~84 KB（gzip 后） |
| 外部依赖 | 零外部数据库，数据落在本地 SQLite / Cloudflare D1 |
| 搜索体验 | SSE 流式搜索 + 熔断健康管理（circuit-breaker），异常源自动跳过 |
| 多用户隔离 | `admin` / `vip` / `guest` 三级角色隔离 |
| 部署方式 | Docker / Compose / Cloudflare Workers + D1，一键部署 |

## 一分钟快速开始

### 1. Docker（单容器）

```bash
docker run -d --name flashtv --restart unless-stopped -p 8090:8090 \
  -v flashtv-data:/app/data \
  -e PASSWORD='<your-password>' \
  ghcr.io/<owner>/flashtv:latest
```

- 容器以非 root（non-root）用户运行，数据持久化在 `flashtv-data` 卷中。
- 启动后打开 `http://localhost:8090`，健康检查见 `/api/health`。

### 2. Docker Compose

```bash
# 单容器（推荐）
docker compose up -d

# 全功能：可选叠加 danmu-api 与 openlist
docker compose --profile full up -d
```

- 默认仅启动 `flashtv` 单容器；`--profile full` 额外拉起可选的 `danmu-api` 与 `openlist` 服务，按需选用。

### 3. Cloudflare Workers + D1

```bash
wrangler d1 create flashtv   # 将返回的 database_id 填入 wrangler.toml
wrangler d1 migrations apply flashtv
wrangler deploy
```

- 迁移完成后一键发布，页面与服务同域部署，无需额外服务器。

## 环境变量（可选）

| 变量 | 说明 |
| --- | --- |
| `PASSWORD` | 界面访问口令；留空则在首次启动向导中设置管理员 |
| `PORT` | 监听端口（默认 `8090`） |
| `EMBY_URL` / `EMBY_API_KEY` | 个人 Emby 媒体库连接（按需填写） |

## 免责声明

FlashTV 是一个空壳媒体聚合与播放器工具，本身不内置任何视频源或版权内容（no built-in video sources or copyrighted content）。用户自行配置的媒体源与个人媒体库均由用户自行负责，使用者应确保其使用方式符合所在地的法律法规。

## License

MIT
