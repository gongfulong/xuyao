<h1 align="center">
  <img src="./web/logo.svg" alt="序钥" width="104" height="104">
  <br>
  序钥
</h1>

<h3 align="center">自托管的软件许可证管理系统</h3>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="./docs/README.en.md">English</a>
</p>
<p align="center">
  <a href="./docs/guide.md">使用手册</a> ·
  <a href="./docs/protocol.md">客户端接入</a> ·
  <a href="./deploy/README.md">部署与备份</a> ·
  <a href="./CONTRIBUTING.md">参与开发</a>
</p>

## 界面预览

| 授权概览 | 许可证管理 |
| :---: | :---: |
| [![授权概览，显示今日激活和设备在线情况](./tests/home.png)](./tests/home.png) | [![许可证列表，支持筛选与批量操作](./tests/licenses.png)](./tests/licenses.png) |

<p align="center">
  <a href="./tests/agent.png">管理员工作台</a> ·
  <a href="./tests/admin-permissions.png">权限配置</a> ·
  <a href="./tests/agent-actions-mobile.png">手机端预览</a>
</p>

## 快速开始

序钥可以在一个后台管理多款软件。服务端使用 Node.js 24 和 SQLite，管理页面随服务一起启动，无需安装 npm 依赖或单独构建前端。

下载并解压仓库源码，在项目根目录选择一种方式启动。

| 环境 | 本机启动 | 数据位置 |
| --- | --- | --- |
| Windows 托管安装 + Node.js 24 | 在完整源码中双击 [`install.cmd`](deploy/README.md#Windows-托管安装与更新)，以后用安装目录内的 `start.cmd` | 默认 `%LOCALAPPDATA%\XuYao\data` |
| Windows 原目录运行 + Node.js 24 | 双击源码目录 `start.cmd` | `data/` |
| Linux + Node.js 24 | `node server.mjs` | `data/` |
| Docker Compose | `docker compose up -d --build` | `keydesk-data` 命名卷 |

已有部署先确认原库位置并停服，按[旧库接入步骤](deploy/README.md#Windows-托管安装与更新)操作。托管安装使用预先固定的发布公钥验证离线更新包。

1. 打开 [本机管理后台](http://127.0.0.1:8787)，输入启动窗口中的初始化码，创建超级管理员。Docker 用户可运行 `docker compose logs keydesk` 查看初始化码。
2. 添加一款软件，创建一个有效期为 1 天、绑定上限为 1 台设备的许可证类型，然后生成一张测试卡。
3. 到「接入指南」复制应用 ID 和验签公钥，使用 [Python](./clients/keydesk.py) 或 [Node.js](./clients/keydesk.mjs) 示例完成首次激活。返回许可证列表即可查看激活时间和绑定设备。

> [!IMPORTANT]
> 自 v0.3.0 起，序钥使用签名协议 v2，旧版 v1 客户端需要更新。升级前请备份数据库与配套密钥。对外部署请先配置 HTTPS 和管理端访问限制，详见[部署手册](./deploy/README.md)。

## 主要功能

- **许可证管理**　按时长或点数发卡，设置换机规则、设备上限和多开数量。支持表格导入、批量续期、冻结、解绑和回收站恢复。
- **分级管理**　按软件和许可证类型分配权限。管理员只管理本人发出的许可证，可按授权创建和管理直属下级。
- **预付发卡**　按许可证类型设置进货比例。余额不足时整批取消，余额变动和销售登记分别记录。
- **在线授权**　通过设备签名、服务端验签公钥和定时心跳验证授权。后台可查看激活趋势、在线设备与实例。
- **版本与分发**　设置最低客户端版本、更新公告和下载地址，可发布或撤回 ZIP 分发包。每款软件支持独立的[客户端下载页面](docs/guide.md#客户端下载页面)，可保存草稿、预览及分享。

## 项目文档

| 我想… | 从这里开始 |
| --- | --- |
| 发放第一张卡、配置管理员权限 | [使用手册](./docs/guide.md) |
| 在自己的软件中实现激活、心跳和退出 | [v2 接入指南](./docs/protocol.md) |
| 在 Windows Server 或 Linux 上运行服务 | [部署、备份和恢复](./deploy/README.md) |
| 验证 Windows、Windows Server、Linux 或 Docker 部署 | [四平台隔离验收](./deploy/README.md#四平台隔离验收) |
| 在本地修改源码、运行测试 | [参与开发](./CONTRIBUTING.md) |
| 报告安全问题 | [安全说明](./SECURITY.md) |

## 社区交流

| QQ 交流群：159656707 |
| :---: |
| <a href="./docs/qq-group.png"><img src="./docs/qq-group.png" alt="序钥 QQ 交流群二维码" width="280"></a> |

## 开源许可

序钥采用 [MIT 许可证](./LICENSE)。

## 致谢

界面使用 [Tabler Icons](https://github.com/tabler/tabler-icons/tree/v2.47.0) 的部分线框图标，原作者与 MIT 许可声明保留在 [icons.svg](./web/icons.svg) 中。
