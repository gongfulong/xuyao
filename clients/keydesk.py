"""序钥 v2 的 Python 客户端。安装依赖见 requirements.txt。"""
import base64
from datetime import datetime, timedelta, timezone
import hashlib
from http.client import HTTPException
import json
import os
import secrets
import time
from urllib import request, error, parse

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization as ser
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def decode(value):
    return base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)


def identity(path):
    try:
        with open(path, "rb") as source:
            key = ser.load_pem_private_key(source.read(), password=None)
    except FileNotFoundError:
        key = Ed25519PrivateKey.generate()
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as dest:
            dest.write(key.private_bytes(ser.Encoding.PEM, ser.PrivateFormat.PKCS8, ser.NoEncryption()))
    if not isinstance(key, Ed25519PrivateKey):
        raise ValueError("设备私钥类型错误")
    return key


def public(key):
    return encode(key.public_bytes(ser.Encoding.DER, ser.PublicFormat.SubjectPublicKeyInfo))


class Rejected(Exception):
    def __init__(self, result):
        super().__init__(result.get("message", "授权失败"))
        self.code = result.get("code")


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class KeyDesk:
    def __init__(self, base_url, app, device, *, pin, key_file, version="1.0.0", instance="default"):
        url = parse.urlsplit(base_url)
        if url.scheme != "https" and not (url.scheme == "http" and url.hostname in ("127.0.0.1", "::1")):
            raise ValueError("必须使用 HTTPS")
        if not url.hostname or url.username is not None or url.password is not None:
            raise ValueError("服务地址无效")
        self.base = parse.urljoin(base_url, "/api/v2/")
        self.server = ser.load_der_public_key(decode(pin))
        if not isinstance(self.server, Ed25519PublicKey) or public(self.server) != pin:
            raise ValueError("验签公钥错误")
        self.key = identity(key_file)
        self.params = dict(app=app, device=device, version=version, instance=instance)
        self.token = None
        self.transport = request.build_opener(NoRedirect)

    def _post(self, op, **extra):
        timestamp = time.time_ns() // 1000000
        nonce = encode(secrets.token_bytes(24))
        device = public(self.key.public_key())
        payload = encode(json.dumps({**self.params, **extra}, ensure_ascii=False).encode())
        message = "\n".join(["kd-v2-request", public(self.server), op, str(timestamp), nonce, device, payload]).encode()
        body = dict(timestamp=timestamp, nonce=nonce, deviceKey=device, payload=payload,
                    signature=encode(self.key.sign(message)))
        req = request.Request(self.base + op, json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            response = self.transport.open(req, timeout=8)
        except error.HTTPError as exc:
            response = exc
        with response:
            reply = json.loads(response.read(65536))
        try:
            content = "kd-v2-response\n" + hashlib.sha256(message).hexdigest() + "\n" + reply["payload"]
            self.server.verify(decode(reply["signature"]), content.encode())
        except (InvalidSignature, ValueError, KeyError, TypeError) as exc:
            raise Rejected({"code": "SIGNATURE", "message": "服务端签名验证失败"}) from exc
        data = json.loads(decode(reply["payload"]))
        if response.status != 200 or data.get("ok") is not True:
            raise Rejected(data)
        return data

    def release(self):
        return self._post("version")

    def trial(self, code=None):
        if code is None:
            return self._post("trial")
        result = self._post("trial", trialCode=code)
        if type(result.get("claim")) is not int or result["claim"] < 1:
            raise ValueError("服务未返回试用领取编号")
        return result

    def trial_status(self, claim):
        if type(claim) is not int or claim < 1:
            raise ValueError("领取编号无效")
        result = self._post("trial", claim=claim)
        if result.get("claim") != claim:
            raise ValueError("试用领取编号不匹配")
        return result

    def _login(self, op, **args):
        self.token = None
        result = self._post(op, **args)
        self.token = result["token"]
        return result

    def activate(self, key):
        return self._login("activate", key=key)

    def login(self, name, password):
        return self._login("login", name=name, password=password)

    def register(self, name, password, key):
        return self._login("register", name=name, password=password, key=key)

    def heartbeat(self):
        if not self.token:
            raise RuntimeError("请先激活")
        token, self.token = self.token, None
        result = self._post("heartbeat", token=token)
        self.token = token
        return result

    def logout(self):
        if self.token:
            token, self.token = self.token, None
            return self._post("logout", token=token)


def describe(result, elapsed=0):
    expires = result["expires"]
    if expires is None:
        text = "永久有效" if result.get("remaining") is None else "无时间限制"
    else:
        end = datetime.fromtimestamp(expires / 1000, timezone(timedelta(hours=8)))
        seconds = max(0, (expires - result["serverTime"] - int(elapsed * 1000) + 999) // 1000)
        days, rest = divmod(seconds, 86400)
        hours, rest = divmod(rest, 3600)
        minutes, seconds = divmod(rest, 60)
        text = f"到期 {end:%Y-%m-%d %H:%M:%S}（北京时间） 剩余 {days} 天 {hours:02}:{minutes:02}:{seconds:02}"
    if result.get("remaining") is not None:
        text += f"  剩余点数 {result['remaining']}"
    return text


def monitor(result, refresh, continuous):
    # Only the signed server response authorizes use. The countdown is informational.
    while True:
        start = time.monotonic()
        interval = result["heartbeat"]
        print(describe(result), "校验间隔", interval, "秒")
        if not continuous:
            print("复核成功", describe(refresh()))
            return
        wait = interval
        if result["expires"] is not None:
            wait = min(wait, (result["expires"] - result["serverTime"]) / 1000)
        while True:
            elapsed = time.monotonic() - start
            if elapsed >= wait:
                break
            time.sleep(min(1, wait - elapsed))
            print("\\r" + describe(result, time.monotonic() - start), end="", flush=True)
        print()
        result = refresh()


def main():
    from getpass import getpass
    client = KeyDesk(input("服务地址（回车使用本机）") or "http://127.0.0.1:8787",
                     input("应用 ID "), input("测试设备 ID "), pin=input("验签公钥 "),
                     key_file=input("本机设备私钥路径 "), version=input("版本号 ") or "1.0.0")
    mode = input("回车使用卡密，1 按设备试用，2 口令试用 ").strip()
    if mode == "1":
        print(describe(client.trial()))
        return
    if mode not in ("", "2"):
        raise ValueError("模式无效")
    continuous = input("持续校验？输入 y 开启，Ctrl+C 退出 ").strip().lower() == "y"
    try:
        if mode == "2":
            result = client.trial(getpass("试用口令 "))
            monitor(result, lambda: client.trial_status(result["claim"]), continuous)
        else:
            monitor(client.activate(getpass("卡密 ")), client.heartbeat, continuous)
    finally:
        if client.token:
            client.logout()
            print("\\n已退出，设备仍保留绑定")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\\n已停止本地校验")
    except Rejected as exc:
        raise SystemExit(f"授权被拒绝，已停止使用（{exc.code}）{exc}") from None
    except (OSError, HTTPException, EOFError):
        raise SystemExit("无法连接服务或读取本机文件，已停止使用，请检查网络与设备私钥") from None
    except (ValueError, TypeError, KeyError):
        raise SystemExit("配置或服务响应无效，已停止使用") from None
