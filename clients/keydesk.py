"""序钥 v2 的 Python 客户端。安装依赖见 requirements.txt。"""
import base64
import hashlib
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

    def trial(self):
        return self._post("trial")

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


if __name__ == "__main__":
    from getpass import getpass
    client = KeyDesk(input("服务地址（回车使用本机）") or "http://127.0.0.1:8787",
                     input("应用 ID "), input("测试设备 ID "), pin=input("验签公钥 "),
                     key_file=input("本机设备私钥路径 "), version=input("版本号 ") or "1.0.0")
    result = client.activate(getpass("卡密 "))
    print("激活成功，下次心跳间隔", result["heartbeat"], "秒")
    client.heartbeat()
    client.logout()
    print("已退出，设备仍保留绑定")
