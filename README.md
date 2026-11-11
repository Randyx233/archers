# 🏹 弓箭手乱斗 3D · Archers.io

一款浏览器直接打开即可游玩的 **3D 多人在线 PvPvE 俯视角射击游戏**（灵感来自《弓箭手大作战》）。
支持打怪吃经验、升级随机 3 选 1 技能（20 种技能可无限组合叠加）、草丛隐身、中央竞技场世界 Boss、AI 机器人陪玩、实时排行榜，同时支持电脑键鼠与手机触屏双摇杆。

- 线上地址：`https://game.pennyseed.app/archers/`
- 游戏大厅：`https://game.pennyseed.app/`

## 本地开发与运行

```bash
npm install
npm run dev        # 同时启动服务端 (:8201) 与 Vite 前端 (:5173)
```

常用脚本：
- `npm test`：运行 Vitest 单元测试
- `npm run typecheck`：前后端 TypeScript 类型检查
- `npm run build`：构建前端静态文件到 `dist/`、服务端到 `dist-server/`
- `npm start`：以生产模式启动单端口服务（`PORT=8201`，同时托管静态文件与 WebSocket `/ws`）
- `npm run bots -- --count 10 --secs 30`：启动 10 个无头压测客户端

## 部署架构（多游戏共用 `game.pennyseed.app`）

在 `us1-west-ovh` VPS 上采用 **Caddy + systemd**：
- `game.pennyseed.app/` → `/home/ubuntu/projects/games/portal`（游戏导航页）
- `/etc/caddy/games/*.caddy` → 每个子路径游戏独立一个配置文件 + 独立本地端口
  - `/archers/*` → `127.0.0.1:8201` (`archers.service`)
  - 未来新增游戏 `<name>` 只需新增 `/etc/caddy/games/<name>.caddy`（转发到 `127.0.0.1:8202` 等）和对应的 `<name>.service`，执行 `sudo systemctl reload caddy` 即可，互不影响。

一键部署：
```bash
bash deploy/deploy.sh
```
