# 参与开发

在 Node.js 24 环境下运行 `npm test`。服务端和管理页面无需打包。修改前端资源后重启服务，浏览器刷新后生效。

## 验证

在项目根目录执行。请勿将生产环境变量带入测试。测试使用独立的内存或临时数据库，不改动正常运行的数据。

- `node tests/admins.mjs` 覆盖上下级可见范围、免二次验证建号、权限转授、余额划转、价格下限、越权拦截、封禁与解封、会话失效和上级移除。
- `node tests/api.mjs` 覆盖软件隔离、并发设备上限、冻结、超时、续期、黑名单、版本和管理员权限。
- `node tests/billing.mjs` 验证预付余额、并发扣费、余额卡、卡种分配、点数、多开、试用和用户注册。
- `node tests/restart.mjs` 验证服务重启后的卡密、到期时间和设备绑定。
- `node tests/security.mjs` 验证重复请求拒绝、设备密钥绑定、响应验签、恢复数据、来源限制和生产 Cookie。
- `node tests/clients.mjs` 验证两个语言客户端。请先安装 [Python 依赖](clients/requirements.txt)。默认调用 python，可用 PYTHON 环境变量指定 Python 3 可执行文件。
- `node tests/ui.cjs` 需要本机安装 Chrome 和 Playwright，可用 `npm install --no-save --package-lock=false playwright` 安装测试依赖。覆盖初始化、创建软件和类型、发卡、导出、激活、冻结、页面导航和手机宽度布局。



## 提交改动

- 说明改动解决的问题、复现步骤和验证结果。界面改动请附测试数据截图。
- 涉及权限或余额时，补充拒绝操作、事务回滚和跨账号隔离测试。协议变化请同步更新两种示例及[接入指南](docs/protocol.md)。
- 请勿提交数据目录、部署环境变量、真实卡密、私钥和日志。安全问题请参阅[安全说明](SECURITY.md)。
