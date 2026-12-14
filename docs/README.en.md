<h1 align="center">
  <img src="../web/logo.svg" alt="XuYao" width="104" height="104">
  <br>
  XuYao
</h1>

<h3 align="center">Self-hosted software license management</h3>

<p align="center">
  <a href="../README.md">简体中文</a> · <a href="./README.en.md">English</a>
</p>

## Preview

| Dashboard | License management |
| :---: | :---: |
| [![Activation and device statistics](../tests/home.png)](../tests/home.png) | [![License search and bulk actions](../tests/licenses.png)](../tests/licenses.png) |

XuYao manages licenses for multiple applications on a single Node.js server. It supports time and point limits, device binding, session limits, prepaid reseller balances, delegated permissions and client updates. The web interface is in Simplified Chinese.

## Quick start

Download and unpack the source. The server uses Node.js 24 and SQLite and has no external npm dependencies.

| Platform | Run from the project root |
| --- | --- |
| Windows, managed | Double-click `install.cmd` in the full source tree. Use `start.cmd` and `update.cmd` in `%LOCALAPPDATA%\XuYao` after installation. [Deployment guide](../deploy/README.md#Windows-托管安装与更新) |
| Windows, portable | Double-click `start.cmd` |
| Linux | `node server.mjs` |
| Docker Compose | `docker compose up -d --build` |

1. Open the [local dashboard](http://127.0.0.1:8787). Use the setup code printed at startup to create the first administrator. For Docker, run `docker compose logs keydesk`.
2. Create an application, add a license type and issue a test license.
3. Copy the application ID and public verification key from **接入指南**. Use the [Node.js](../clients/keydesk.mjs) or [Python](../clients/keydesk.py) example to activate the license, send a heartbeat and log out. For Python, install the [requirements](../clients/requirements.txt) first.

> [!IMPORTANT]
> Version 0.3.0 and later require the v2 signing protocol. Upgrade existing clients before switching the server. Back up the SQLite database and matching keys together. Keep private keys out of source control.

## Documentation

The [user guide](guide.md), [protocol reference](protocol.md), [deployment guide](../deploy/README.md) and [contributor notes](../CONTRIBUTING.md) are in Chinese. Configure an HTTPS reverse proxy and restrict dashboard access before deploying publicly. Run `npm test` to check the server in isolated databases.

## License

XuYao is available under the [MIT License](../LICENSE). The interface uses selected [Tabler Icons](../web/icons.svg) under the MIT license.
