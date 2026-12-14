# 客户端接入指南

[项目首页](../README.md) · [使用手册](guide.md) · [部署与备份](../deploy/README.md)

> [!IMPORTANT]
> v0.3.0 已停用 v1 接口。升级前请备份数据库与配套密钥，并安排客户端同步更新。

从超级管理员端“接入指南”复制应用 ID 和服务端 Ed25519 公钥。在受信任的构建或配置流程固定公钥，禁止从待验证的接口自动获取。安装时生成设备 UUID 和独立私钥，升级时保留两者。可运行封装见 [Python](../clients/keydesk.py) 和 [Node.js](../clients/keydesk.mjs)。

```js
import {KeyDesk} from './clients/keydesk.mjs'
const client = new KeyDesk('https://licenses.example.com', appId, savedDeviceId, {
  pin: pinnedServerPublicKey,
  keyFile: privateDeviceKeyPath,
  version: '1.0.0'
})
const result = await client.activate(licenseKey)
try {
  console.log('心跳间隔', result.heartbeat, '秒')
  await client.heartbeat()
} finally {
  await client.logout()
}
```

示例只验证一次。实际应用按 result.heartbeat 秒定时调用，验签失败、超时、会话失效或业务拒绝均应暂停授权，并提示重新验证。私钥文件放在仅当前安装账号可读写的私有目录，禁止把相同设备私钥打包分发。签名可验证消息来源和内容，无法阻止用户修改本地程序或复制可读取的私钥。重要业务放在受控服务器，并独立验证授权。

## v2 消息格式

全部接口使用 HTTPS POST 和 application/json，仅回环 IP 允许本机 HTTP 调试。路径前缀为 `/api/v2/`。下表字段为 payload 解码后的业务数据。签名封装采用项目自定义格式，重放防护设计参考 [RFC 9421 第 7.2.2 节](https://www.rfc-editor.org/rfc/rfc9421.html#section-7.2.2)。

1. 以 UTF-8 编码业务 JSON，转为不带填充的 Base64URL 得到 payload。公钥使用相同编码的 SPKI DER。timestamp 为 Unix 毫秒整数，nonce 为 24 字节密码学随机数的 Base64URL。每次调用都生成新的 nonce。允许 90 秒时钟偏差，服务端在处理业务前持久化已使用的 nonce。
2. 将 `kd-v2-request`、服务端公钥、操作名（例如 activate）、十进制 timestamp、nonce、设备公钥 deviceKey、payload 按顺序用单个 LF 连接，末尾无换行。设备用 Ed25519 签名此 UTF-8 消息。发送字段 timestamp、nonce、deviceKey、payload 和 signature。签名使用不带填充的 Base64URL。
3. 服务端返回 payload 和 signature。将 `kd-v2-response`、上一步请求消息的 SHA-256 小写十六进制摘要、响应 payload 用 LF 连接。用固定的服务端公钥验证签名，通过后再解码响应业务 JSON。验签前的错误可能没有签名，必须拒绝授权，不能回退到 v1。保持系统时间同步。
4. 每张卡和设备组合首次成功登录时绑定设备公钥。原有设备在首次 v2 登录时登记。设备密钥丢失需按管理权限解绑。服务端私钥 `keydesk.db.signing.pem` 必须随库备份，丢失或不匹配时停止启动。不要把它发给客户端。

|路径|请求字段|成功响应|
|---|---|---|
|version|app|version、minimum、url、notice|
|activate|app、key、device、version，可选 instance|token、expires、serverTime、heartbeat、remaining、release|
|trial|app、device、version，口令模式另传 trialCode 或 claim|expires、serverTime、release，口令模式另含 claim、heartbeat|
|register|app、name、password、未激活的 key、device、version|注册后返回激活结果|
|login|app、name、password、device、version|使用已注册的客户端账号返回激活结果|
|heartbeat|app、token、device、version|与激活响应相同|
|logout|app、token、device、version|ok|

签名前的激活业务数据示例

```json
{
  "app": "替换成软件管理中的应用ID",
  "device": "首次安装时生成并保存的UUID",
  "key": "替换成完整卡密",
  "version": "1.0.0"
}
```

- 每次安装生成独立随机 UUID 并持久保存，不要每次打开软件都更换。设备 ID 由客户端提交，可被复制，不能证明是一台特定物理设备。
- 只有验签通过、HTTP 成功且 `ok === true` 才授权。激活返回的 `expires` 和 `serverTime` 为 Unix 毫秒时间戳，永久卡的 `expires` 为 null。管理页采用北京时间。每日统计不含回收站内的卡。
- 激活后按 `heartbeat` 指定的秒数定时心跳。用户退出时调用 logout。示例仅演示调用，正式客户端要自行实现定时器、错误处理和授权状态控制。网络失败时应暂停受限功能，并提示重试。避免把原始卡密和会话令牌写入日志。
- 同一卡密同一设备用相同 instance 再次激活将替换旧会话。默认 instance 为 default，多开时各进程在激活时传入不同的非空字符串。退出或超时只结束会话，仍占用设备绑定名额。冻结期间继续计时，已过期卡从续期时重新计时。冻结、删除、拉黑、解绑或发布新版本会让相关会话失效。
- 版本号采用三段或四段数字，缺失的构建号按 0 处理。未发布时版本信息为空。最低版本 0.0.0 表示不限制。“客户端版本”可设置更新地址，要求 HTTPS。“客户端分发”可直接上传文件或文件夹打包为 ZIP 并托管在当前服务内，单包最多 5000 个文件且打包后不超过 64 MB。分发链接持有者均可下载，撤回后链接失效。客户端负责下载、校验和安装。
- 自定义下载页面供浏览器使用，显示的版本与公告独立维护。发布、更新或撤回页面不会改写 v2 返回的版本信息、下载地址或授权会话。请勿把 HTML 页面地址当成 ZIP 文件地址。
- 已验签的业务请求失败时读取 `code` 和 `message`。INVALID_KEY 表示卡密无效，DEVICE_LIMIT 表示已达到设备上限，FROZEN 表示冻结，EXPIRED 表示到期，SESSION_EXPIRED 表示会话失效，DISABLED 表示软件暂停，BLOCKED 表示设备被禁用，UPDATE_REQUIRED 表示需要升级，RATE_LIMIT 表示请求过频。

## 试用与状态复核

同一软件只能选择关闭、按设备试用或口令试用。继续使用签名接口 `POST /api/v2/trial`，每次请求重新签名。原有按设备试用仍调用 `trial()`，不改变原有间隔规则。请先升级服务端再开启口令模式。

| 操作 | Node.js | Python |
| --- | --- | --- |
| 首次领取 | `const r = await client.trial(code)` | `r = client.trial(code)` |
| 复核有效期 | `await client.trialStatus(r.claim)` | `client.trial_status(r["claim"])` |

- 首次领取在签名业务数据中提供区分大小写的 `trialCode`。有效领取窗口内，同一口令、设备及密钥重复请求未结束的试用返回原领取编号与到期时间。共用口令仍受总次数、单设备次数及到期后等待时间限制。
- 后续只传整数领取编号 `claim`，保留原应用、设备及签名密钥。按返回的 `heartbeat` 秒数复核，到期时立即停止并重新验证。状态复核不会消耗新名额，不使用许可证会话或 logout。未收到匹配的签名成功响应时停止使用。
- 停用、删除或领取截止后不能再用口令领取。已领取的试用仍能用编号复核，除非主动终止、到期或软件策略拒绝。切换试用模式不会冻结计时。禁止记录或公开试用口令。
- `TRIAL_DISABLED` 表示模式未开放，`TRIAL_REQUIRED` 表示需提供口令，`TRIAL_INVALID` 表示无法领取或凭据不匹配，`TRIAL_EXPIRED` 表示已到期或已终止。

## 策略说明

- 用户模式默认关闭。允许用户模式登录并允许注册后，可用未激活的卡密注册，每张卡绑定一个客户端账号。注册后改用 login，原卡密不能再次直接激活。客户端用户与后台账号分开存储，密码均为 12 至 128 个字符。
- 点数模式从首次激活起按经过时间计算，在激活或心跳时结算，离线期间也计时。每次成功登录再扣设定的登录点数，间隔为零则关闭计时扣点。余额点数不足返回 NO_POINTS。试用独立按设备计时，不消耗卡密。
- 可在策略配置控制换机等待时间、次数、换机扣时及严格版本检查。选择自动换机时淘汰最久没有活动的绑定。卡种上的指定策略优先于软件默认策略。
- 黑名单支持设备、规范化 IPv4 或 IPv6 和完整地区代码。服务端只使用直连地址或已配置代理覆盖的 X-Real-IP。地区优先取已显式启用的可信代理代码，再查本地离线库。客户端不提交地区信息。地区白名单拒绝未知地区及内网请求，地区黑名单只拦截命中项。请参阅[离线地区识别](../deploy/README.md#离线地区识别)。
