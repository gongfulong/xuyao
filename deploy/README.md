# 序钥 0.3.1 部署与回滚

适用单进程 Node.js 24 和本机 SQLite。使用独立低权限服务账号，程序目录只读，服务账号仅可写入数据目录。不要让多个进程共用一个数据库，也不要把 SQLite 放到网络共享盘。升级已有服务时，先备份并确认实际数据目录，避免误启动空库。

[项目首页](../README.md) · [使用手册](../docs/guide.md) · [客户端接入](../docs/protocol.md)

## 服务配置

|环境变量|默认值|用途|
|---|---|---|
|HOST|127.0.0.1|监听地址|
|PORT|8787|服务端口|
|DATA_DIR|项目内 data 目录|数据与 SQLite 日志所在目录|
|SECURE_COOKIE|未设置|使用 HTTPS 访问后台时设为 1|
|NODE_ENV|未设置|正式环境使用 production|
|PUBLIC_ORIGIN|未设置|正式环境的 HTTPS 来源|
|TRUSTED_PROXY|未设置|与 Node 直接连接的可信代理 IP|

## HTTPS 入口

1. 为实际域名配置 DNS 和证书。在 [Caddyfile](Caddyfile) 替换域名，将管理端允许来源改为运维出口和管理员使用的可信网络。示例假设 Caddy 直接接收流量，默认仅回环地址可以管理。仅授权接口及分发下载对外开放。若无需公开分发，移除下载路径。
2. 防火墙禁止公网访问 8787，按证书签发方式开放 80 和 443。用 `caddy validate --config Caddyfile --adapter caddyfile` 校验后启动 Caddy。代理应保留原 Host，覆盖 X-Real-IP 和 X-Forwarded-Proto，移除外部传入的 X-Region。不要将请求正文、Cookie、分发令牌写入代理日志。参考 [Caddy 反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 和 [OWASP REST 安全指南](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)。
3. 服务正式模式要求 PUBLIC_ORIGIN 为完整 HTTPS 来源，不含路径和末尾斜杠，TRUSTED_PROXY 只接受与 Node 直接连接的单个代理 IP。浏览器管理请求必须来自同一来源。未配置正确时服务会拒绝访问。客户端私钥和服务器私钥均不得放在静态资源目录。
4. 首次使用从受保护的服务输出读取初始化码，创建超级管理员，限制日志读取权限。已有库不会重新初始化。由超级管理员从“接入指南”复制公钥，用可信方式发布新版客户端。升级前的 v1 不再可用，建议安排维护窗口。

## Windows Server

安装 Node.js 24，使用专用账号和仅服务账号、运维人员可访问的数据目录。示例在项目目录运行，需替换域名和路径。

```powershell
.\deploy\start-production.ps1 -PublicOrigin https://licenses.example.com -DataDir D:\XuYaoData
```

脚本前台运行。长期运行可使用任务计划程序在系统启动时以专用账号调用 PowerShell 并指定此脚本的绝对路径，设置失败重试和禁止重复启动。首次初始化后再切换到无人值守运行。确认该账号能找到受信任的 Node.js 安装，NTFS 权限仅允许服务账号和备份管理员访问数据。

## Linux

创建无登录权限的 xuyao 用户和同名组，把程序放入 /opt/xuyao。修改 [systemd 单元](xuyao.service) 中的域名、Node 路径及数据位置，确保数据归服务账号所有。将单元安装到 /etc/systemd/system 后运行以下命令。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now xuyao
sudo systemctl status xuyao
sudo journalctl -u xuyao -n 20
```

默认数据目录 /var/lib/xuyao。首次切换旧库时在启动前恢复已有数据。

## Docker

Compose 默认只将端口映射到主机回环地址。正式部署在项目 .env 中写入 NODE_ENV=production、PUBLIC_ORIGIN 和 TRUSTED_PROXY。容器内看到的主机代理地址可能是网桥网关，请核实实际地址。使用专用网络，禁止不可信容器访问 8787。运行 `docker compose up -d --build` 并检查服务日志。保留原命名卷，禁止用清卷方式升级。备份卷时可在停止服务后使用卷快照，包含数据库和所有密钥。

## 运行边界

限流按可信代理覆盖的真实地址统计，默认每分钟每地址 600 次客户端请求、其中每个应用最多 60 次激活。登录按地址和账号分别限流。管理员页面会一次加载当前软件的全部许可证和设备绑定。日志默认显示最近 200 条，按日期或时段查询最多返回 2000 条。请按实际规模压测。当前没有自助找回超级管理员密码的功能。

## 备份、恢复与验收

在项目根目录运行。第一个路径必须是实际数据目录，第二个路径必须尚不存在，父目录需已创建并限制访问。复制用 SQLite 备份接口，包含已提交的 WAL 数据。脚本检查完整性、外键及配套密钥。命令不覆盖旧文件，失败的输出目录不可用于恢复。备份含真实密钥，应加密后异地保存，定期演练恢复。

```sh
node scripts/snapshot.mjs ./data ./backup-before-upgrade
node scripts/snapshot.mjs ./backup-before-upgrade ./restored-data
```

- 升级和回滚前暂停写入并停止原服务。保存原程序和升级前快照。将 DATA_DIR 指向恢复目录，使用对应版本程序启动。切换前核对管理员、账本、卡密导出、公钥、设备绑定及授权心跳。回滚到旧快照会丢失快照之后的交易，需先对账。恢复旧快照后至少隔 3 分钟再开放客户端入口，避免快照之后的随机数记录缺失。
- 验收时从外网检查管理页受限、从受信地址检查登录和退出、用测试卡核对发卡扣款、激活、心跳、解绑和封禁。监控请求耗时、429、5xx、磁盘余量、SQLite 文件大小和备份任务。按真实心跳周期、并发和分发包大小做容量压测。
- 代码已拆分为 lib/storage.mjs（迁移和卡密加密）、accounts.mjs（权限与账本）、security.mjs（校验与密码）、protocol.mjs（签名和重放检查）、licensing.mjs（授权业务）以及 http.mjs（传输和文件分发）。server.mjs 负责应用入口、后台会话与管理操作。
