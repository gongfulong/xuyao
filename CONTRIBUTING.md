# 参与开发

在 Node.js 24 环境下运行 `npm test`。服务端和管理页面无需打包。修改前端资源后重启服务，浏览器刷新后生效。

## 验证

在项目根目录执行。请勿将生产环境变量带入测试。测试使用独立的内存或临时数据库，不改动正常运行的数据。

- `npm run test:deploy` 在当前 Windows、Windows Server 或 Linux 上验证独立服务、HTTPS 测试代理、授权、重启和加密恢复。`npm run test:docker` 使用单独的本机 Compose 项目。环境要求和逐项验收见[四平台隔离验收](deploy/README.md#四平台隔离验收)。
- 在 Windows 运行 `npm run test:windows`。使用临时路径、虚构数据和一次性签名密钥，测试双击入口、旧库接入、签名、完整性、版本、运行中更新、回滚、中断恢复和代理限制。请勿将测试密钥用作发布身份。更新程序文件清单时，核对 `scripts/windows-package.mjs` 与旧安装器的兼容性。
- `node tests/admins.mjs` 覆盖上下级可见范围、免二次验证建号、权限转授、余额划转、价格下限、越权拦截、封禁与解封、会话失效和上级移除。
- `node tests/api.mjs` 覆盖软件隔离、并发设备上限、冻结、超时、续期、黑名单、版本和管理员权限。
- `node tests/billing.mjs` 验证预付余额、并发扣费、余额卡、卡种分配、点数、多开、试用和用户注册。
- `node tests/restart.mjs` 验证服务重启后的卡密、到期时间和设备绑定。
- `node tests/security.mjs` 验证重复请求拒绝、设备密钥绑定、响应验签、恢复数据、来源限制和生产 Cookie。
- `node tests/backups.mjs` 使用临时数据库和模拟异地目录验证旧库迁移、计划与并发、保留策略、归档被改动、密钥丢失、异常中断、恢复后导出及 v2 心跳。故障注入会输出预期提醒。
- `node tests/account-security.mjs` 验证动态验证码、强制绑定、重置与更换、恢复码竞争、应急恢复、旧会话撤销、权限隔离、批量回滚、审计链和备份。篡改演练会输出预期备份提醒。
- `npm run test:audit` 生成 2 万条虚构事件，检查索引计划、分页、权限、链尾删除及完整性校验。报告本机耗时及响应大小。比较性能时保持测试环境和样本一致。
- `node tests/security-ui.cjs` 在隔离的 Chrome 页面验证绑定、二次登录、提醒、筛选、校验和脱敏导出。不得保存包含二维码、恢复信息或真实用户数据的截图。
- `node tests/backup-ui.cjs` 使用 Chrome 和 Playwright 验证超级管理员在桌面及手机上的计划设置、立即备份和任务详情。与原有界面回归一起纳入 `npm run test:ui`。
- `node tests/downloads.mjs` 检查下载页面的归属、草稿、发布、撤回、版本冲突和审计。`node tests/downloads-ui.cjs` 覆盖实际 ZIP 上传、桌面与手机预览及匿名下载。
- `node tests/statistics.mjs` 检查北京时间跨日、账号与设备去重、试用、在线用户、权限收回及事务回滚。运行 `node tests/statistics-ui.cjs` 验证两种角色、手机、双标签、菜单刷新和软件权限变化。
- `npm run test:stats` 使用独立临时库和 Chrome，生成 1 万张许可证、2 万条日志、10 万余条统计记录，检查索引和跨页去重。输出 50 次统计查询 P95、5 次本机 HTTP 请求耗时中位数、响应字节数和 3 次浏览器渲染耗时中位数。渲染从响应解析完成计至第二次动画帧回调。比较性能时请保持样本和浏览器环境一致。
- `node tests/geo.mjs` 验证地址规范化、可信代理、离线范围、地址分类、地区规则、旧审计链与角色隔离。故意重叠的网段会触发一次预期提醒。使用 `tests/security-ui.cjs` 检查离线查询与审计筛选。
- `node tests/trials.mjs` 验证批量生成、导出、领取分页、独立授权、跨软件隔离、签名绑定、并发、撤销及审计。
- `node tests/trial-ui.cjs` 用 Chrome 检查两种角色的桌面、手机、口令领取及导出权限。只保存虚构数据的非凭据截图。
- `node tests/clients.mjs` 验证两个语言客户端，覆盖试用状态、倒计时、续期、拒绝、断网和退出。请先安装 [Python 依赖](clients/requirements.txt)。默认调用 python，可用 PYTHON 环境变量指定 Python 3 可执行文件。
- `node tests/ui.cjs` 需要本机安装 Chrome 和 Playwright，可用 `npm install --no-save --package-lock=false playwright` 安装测试依赖。覆盖初始化、创建软件和类型、发卡、导出、激活、冻结、页面导航和手机宽度布局。



## 提交改动

- 说明改动解决的问题、复现步骤和验证结果。界面改动请附测试数据截图。
- 涉及权限或余额时，补充拒绝操作、事务回滚和跨账号隔离测试。协议变化请同步更新两种示例及[接入指南](docs/protocol.md)。
- 请勿提交数据目录、部署环境变量、真实卡密、私钥和日志。安全问题请参阅[安全说明](SECURITY.md)。
