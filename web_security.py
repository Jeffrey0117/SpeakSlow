#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Web API 的防護規則（純函式，不依賴 FastAPI，方便單獨測試）。

sherpa_web_server.py 是一個沒有帳號系統的服務，原本：
  - 預設綁 0.0.0.0、CORS 全開，區網任何人或使用者瀏覽器裡的任何網頁都能呼叫
  - `format` 直接當暫存檔副檔名，Windows 上可用 `/../` 寫到暫存資料夾外
  - 上傳與 WebSocket 緩衝沒有大小上限
  - POST /hotwords 任何人都能改全站熱詞
這裡集中放「擋下這些」的判斷，伺服器只負責呼叫。
"""

import hmac
import ipaddress
import os
from typing import Iterable, Mapping, Optional

DEFAULT_HOST = "127.0.0.1"
DEFAULT_MAX_AUDIO_BYTES = 25 * 1024 * 1024
DEFAULT_ALLOWED_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)
# 辨識端只讀得懂 WAV；其餘是瀏覽器錄音常見的容器，留著讓錯誤訊息是「格式不支援」而不是 400。
ALLOWED_AUDIO_FORMATS = frozenset({"wav", "webm", "ogg", "mp3", "m4a", "flac"})


class AudioTooLarge(ValueError):
    """音訊超過大小上限。"""


def resolve_bind_host(env: Optional[Mapping[str, str]] = None) -> str:
    """沒有明說就只聽本機；要對外（Docker）必須自己設 HOST。"""
    env = os.environ if env is None else env
    return (env.get("HOST") or "").strip() or DEFAULT_HOST


def max_audio_bytes(env: Optional[Mapping[str, str]] = None) -> int:
    env = os.environ if env is None else env
    raw = (env.get("MAX_AUDIO_BYTES") or "").strip()
    if not raw:
        return DEFAULT_MAX_AUDIO_BYTES
    value = int(raw)
    if value <= 0:
        raise ValueError("MAX_AUDIO_BYTES 必須是正整數")
    return value


def ensure_within_limit(size: int, limit: int) -> None:
    if size > limit:
        raise AudioTooLarge(f"音訊超過上限 {limit} bytes")


def safe_audio_suffix(fmt: str) -> str:
    """把使用者給的格式換成安全的副檔名；不在白名單內就拒絕（擋路徑穿越）。"""
    name = (fmt or "").strip().lower().lstrip(".")
    if name not in ALLOWED_AUDIO_FORMATS:
        raise ValueError("不支援的音訊格式")
    return f".{name}"


def allowed_origins(env: Optional[Mapping[str, str]] = None) -> list:
    """允許的網頁來源。ALLOWED_ORIGINS 用逗號分隔；不接受 `*`。"""
    env = os.environ if env is None else env
    raw = (env.get("ALLOWED_ORIGINS") or "").strip()
    if not raw:
        return list(DEFAULT_ALLOWED_ORIGINS)
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    if "*" in origins:
        raise ValueError("ALLOWED_ORIGINS 不接受 *，請列出實際的網址")
    return origins


def is_origin_allowed(origin: Optional[str], allowed: Iterable[str]) -> bool:
    """
    WebSocket 不受 CORS 保護，要自己檢查 Origin。
    沒有 Origin 的是非瀏覽器用戶端（curl、腳本），它們本來就不受同源政策約束，放行。
    """
    if not origin:
        return True
    return origin.rstrip("/") in set(allowed)


def _is_loopback(host: Optional[str]) -> bool:
    if not host:
        return False
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def is_write_authorized(
    presented_token: Optional[str],
    client_host: Optional[str],
    env: Optional[Mapping[str, str]] = None,
) -> bool:
    """
    會改全站狀態的端點（POST /hotwords）：
      - 有設 API_TOKEN：一定要帶對的 token
      - 沒設：只有本機連進來的才准
    """
    env = os.environ if env is None else env
    expected = (env.get("API_TOKEN") or "").strip()
    if expected:
        return hmac.compare_digest((presented_token or "").encode(), expected.encode())
    return _is_loopback(client_host)


class _BodyTooLarge(Exception):
    pass


class BodyLimitMiddleware:
    """
    純 ASGI 中介層：HTTP 請求的 body 超過上限就回 413。
    先看 Content-Length（最常見，連讀都不讀），沒有這個標頭的分段上傳則邊收邊數。
    """

    def __init__(self, app, max_bytes: int):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        declared = dict(scope.get("headers") or []).get(b"content-length")
        if declared is not None:
            try:
                too_large = int(declared) > self.max_bytes
            except ValueError:
                too_large = True
            if too_large:
                await self._reject(send)
                return

        state = {"received": 0, "exceeded": False, "started": False}

        async def limited_receive():
            message = await receive()
            if message["type"] == "http.request":
                state["received"] += len(message.get("body") or b"")
                if state["received"] > self.max_bytes:
                    state["exceeded"] = True
                    raise _BodyTooLarge()
            return message

        async def guarded_send(message):
            if state["exceeded"]:
                return  # 超量之後應用程式回什麼都不送，統一由下面回 413
            if message["type"] == "http.response.start":
                state["started"] = True
            await send(message)

        try:
            await self.app(scope, limited_receive, guarded_send)
        except _BodyTooLarge:
            pass
        if state["exceeded"] and not state["started"]:
            await self._reject(send)

    @staticmethod
    async def _reject(send):
        body = '{"detail":"請求內容超過大小上限"}'.encode("utf-8")
        await send({
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json; charset=utf-8"),
                (b"content-length", str(len(body)).encode()),
            ],
        })
        await send({"type": "http.response.body", "body": body})
