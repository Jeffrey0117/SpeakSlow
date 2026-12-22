# -*- coding: utf-8 -*-
"""
Web API (sherpa_web_server.py) 的資安回歸測試。由 test/web-server-security.test.js 帶起來跑。

辨識引擎用假的頂替：這裡驗的是「擋不擋得住」，不是辨識結果。
"""

import base64
import importlib
import os
import sys
import tempfile
import types
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)

try:
    import fastapi  # noqa: F401
    import httpx  # noqa: F401
    from fastapi.testclient import TestClient
    HAVE_FASTAPI = True
except Exception:  # pragma: no cover - 沒裝 FastAPI 的機器
    HAVE_FASTAPI = False

SMALL_LIMIT = 4096


class FakeSherpa:
    """記下有沒有被叫到、暫存檔寫在哪。"""

    def __init__(self):
        self.initialized = True
        self.streaming_initialized = False
        self.streaming_sessions = {}
        self.model_dir = ""
        self.running = True
        self.transcribed_paths = []
        self.hotwords_set = []

    def initialize(self):
        return {"success": True}

    def initialize_streaming(self):
        return {"success": False}

    def transcribe_audio(self, path, options):
        self.transcribed_paths.append(os.path.abspath(path))
        return {"success": True, "text": "ok", "raw_text": "ok", "duration": 0.1}

    def get_hotwords(self):
        return {"success": True, "words": []}

    def set_hotwords(self, config):
        self.hotwords_set.append(config)
        return {"success": True}

    def get_performance_stats(self):
        return {}


def load_server(env):
    """用指定的環境變數重新載入伺服器模組（設定是在 import 時讀的）。"""
    for key in ("HOST", "API_TOKEN", "ALLOWED_ORIGINS", "MAX_AUDIO_BYTES"):
        os.environ.pop(key, None)
    os.environ.update(env)
    fake_module = types.ModuleType("sherpa_server")
    fake_module.SherpaServer = FakeSherpa
    fake_module.to_traditional = lambda text: text
    fake_module.add_punctuation = lambda text: text
    sys.modules["sherpa_server"] = fake_module
    for name in ("sherpa_web_server", "web_security"):
        sys.modules.pop(name, None)
    return importlib.import_module("sherpa_web_server")


def wait_ready(ws):
    """串流模型沒載入時伺服器會先送一則提示，再送 ready。"""
    for _ in range(3):
        message = ws.receive_json()
        if message["type"] == "ready":
            return message
    raise AssertionError("沒有等到 ready")


def b64(data):
    return base64.b64encode(data).decode()


@unittest.skipUnless(HAVE_FASTAPI, "需要 fastapi 與 httpx")
class WebServerSecurityTest(unittest.TestCase):
    def client(self, env=None, client_addr=("203.0.113.9", 50000)):
        server = load_server({"MAX_AUDIO_BYTES": str(SMALL_LIMIT), **(env or {})})
        ctx = TestClient(server.app, client=client_addr)
        ctx.__enter__()
        self.addCleanup(ctx.__exit__, None, None, None)
        return server, ctx

    # ---- 路徑穿越：format 變成暫存檔副檔名 ----
    def test_format_with_path_separators_is_rejected_before_any_file_is_written(self):
        server, c = self.client()
        for bad in ("/../../../evil.bat", "x\\..\\..\\evil.bat", "wav/../../x", "bat"):
            r = c.post("/transcribe", json={"audio_data": b64(b"RIFF"), "format": bad})
            self.assertEqual(r.status_code, 400, bad)
        self.assertEqual(server.sherpa.transcribed_paths, [])

    def test_allowed_format_is_written_inside_the_temp_dir(self):
        server, c = self.client()
        r = c.post("/transcribe", json={"audio_data": b64(b"RIFF"), "format": "wav"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["success"])
        (path,) = server.sherpa.transcribed_paths
        temp_root = os.path.realpath(tempfile.gettempdir())
        self.assertEqual(os.path.dirname(os.path.realpath(path)), temp_root)

    def test_uploaded_file_with_odd_extension_is_rejected(self):
        server, c = self.client()
        r = c.post("/transcribe/file", files={"file": ("a.exe", b"MZ", "application/octet-stream")})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(server.sherpa.transcribed_paths, [])

    # ---- 大小上限 ----
    def test_oversized_base64_audio_is_rejected(self):
        server, c = self.client()
        r = c.post("/transcribe", json={"audio_data": b64(b"a" * (SMALL_LIMIT + 1)), "format": "wav"})
        self.assertEqual(r.status_code, 413)
        self.assertEqual(server.sherpa.transcribed_paths, [])

    def test_oversized_upload_is_rejected(self):
        server, c = self.client()
        r = c.post("/transcribe/file", files={"file": ("a.wav", b"a" * (SMALL_LIMIT + 1), "audio/wav")})
        self.assertEqual(r.status_code, 413)
        self.assertEqual(server.sherpa.transcribed_paths, [])

    def test_huge_request_body_is_rejected_by_the_body_limit(self):
        server, c = self.client()
        r = c.post("/transcribe", json={"audio_data": "A" * (SMALL_LIMIT * 40), "format": "wav"})
        self.assertEqual(r.status_code, 413)

    def test_websocket_stream_is_cut_off_past_the_limit(self):
        server, c = self.client()
        chunk = b64(b"a" * 1500)
        with c.websocket_connect("/ws/stream") as ws:
            wait_ready(ws)
            ws.send_json({"type": "start"})
            self.assertEqual(ws.receive_json()["type"], "started")
            for _ in range(3):  # 4500 bytes > 4096
                ws.send_json({"type": "audio", "data": chunk})
            self.assertEqual(ws.receive_json(), {"type": "error", "message": "音訊超過大小上限"})

    def test_websocket_audio_under_the_limit_is_transcribed_whole(self):
        server, c = self.client()
        with c.websocket_connect("/ws/stream") as ws:
            wait_ready(ws)
            ws.send_json({"type": "start"})
            self.assertEqual(ws.receive_json()["type"], "started")
            for piece in (b"ab", b"", b"cd"):
                ws.send_json({"type": "audio", "data": b64(piece)})
            ws.send_json({"type": "stop"})
            self.assertEqual(ws.receive_json(), {"type": "final", "text": "ok"})
        self.assertEqual(len(server.sherpa.transcribed_paths), 1)

    # ---- 誰可以改熱詞 ----
    def test_remote_client_cannot_change_hotwords_without_a_token(self):
        server, c = self.client()
        r = c.post("/hotwords", json={"enabled": True, "score": 1.5, "words": ["x"]})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(server.sherpa.hotwords_set, [])

    def test_wrong_token_is_refused_and_right_token_is_accepted(self):
        server, c = self.client(env={"API_TOKEN": "s3cret-for-test"})
        body = {"enabled": True, "score": 1.5, "words": ["x"]}
        self.assertEqual(c.post("/hotwords", json=body, headers={"X-API-Token": "nope"}).status_code, 403)
        self.assertEqual(c.post("/hotwords", json=body).status_code, 403)
        self.assertEqual(c.post("/hotwords", json=body, headers={"X-API-Token": "s3cret-for-test"}).status_code, 200)
        self.assertEqual(len(server.sherpa.hotwords_set), 1)

    def test_loopback_client_may_change_hotwords_when_no_token_is_configured(self):
        server, c = self.client(client_addr=("127.0.0.1", 50000))
        r = c.post("/hotwords", json={"enabled": True, "score": 1.5, "words": ["x"]})
        self.assertEqual(r.status_code, 200)

    def test_loopback_client_still_needs_the_token_once_one_is_configured(self):
        server, c = self.client(env={"API_TOKEN": "s3cret-for-test"}, client_addr=("127.0.0.1", 50000))
        r = c.post("/hotwords", json={"enabled": True, "score": 1.5, "words": ["x"]})
        self.assertEqual(r.status_code, 403)

    # ---- 別的網站的網頁 ----
    def test_cors_does_not_approve_an_unknown_site(self):
        server, c = self.client()
        r = c.get("/hotwords", headers={"Origin": "https://evil.example"})
        self.assertNotIn("access-control-allow-origin", r.headers)
        ok = c.get("/hotwords", headers={"Origin": "http://localhost:3000"})
        self.assertEqual(ok.headers.get("access-control-allow-origin"), "http://localhost:3000")
        self.assertNotEqual(ok.headers.get("access-control-allow-credentials"), "true")

    def test_configured_origin_is_approved(self):
        server, c = self.client(env={"ALLOWED_ORIGINS": "https://speakslow.example, https://b.example/"})
        r = c.get("/hotwords", headers={"Origin": "https://b.example"})
        self.assertEqual(r.headers.get("access-control-allow-origin"), "https://b.example")

    def test_websocket_from_an_unknown_site_is_refused(self):
        from starlette.websockets import WebSocketDisconnect
        server, c = self.client()
        with self.assertRaises(WebSocketDisconnect):
            with c.websocket_connect("/ws/stream", headers={"Origin": "https://evil.example"}) as ws:
                ws.receive_json()

    def test_websocket_from_an_allowed_site_connects(self):
        server, c = self.client()
        with c.websocket_connect("/ws/stream", headers={"Origin": "http://localhost:3000"}) as ws:
            wait_ready(ws)


class WebSecurityRulesTest(unittest.TestCase):
    """不需要 FastAPI 的純規則。"""

    def setUp(self):
        sys.modules.pop("web_security", None)
        self.ws = importlib.import_module("web_security")

    def test_default_bind_host_is_loopback_only(self):
        self.assertEqual(self.ws.resolve_bind_host({}), "127.0.0.1")
        self.assertEqual(self.ws.resolve_bind_host({"HOST": "  "}), "127.0.0.1")
        self.assertEqual(self.ws.resolve_bind_host({"HOST": "0.0.0.0"}), "0.0.0.0")

    def test_server_entrypoint_uses_the_safe_default(self):
        with open(os.path.join(ROOT, "sherpa_web_server.py"), encoding="utf-8") as f:
            source = f.read()
        self.assertIn("host = resolve_bind_host()", source)
        self.assertNotIn('getenv("HOST", "0.0.0.0")', source)

    def test_wildcard_origin_is_refused(self):
        with self.assertRaises(ValueError):
            self.ws.allowed_origins({"ALLOWED_ORIGINS": "*"})

    def test_suffix_allowlist(self):
        self.assertEqual(self.ws.safe_audio_suffix("WAV"), ".wav")
        self.assertEqual(self.ws.safe_audio_suffix(".webm"), ".webm")
        for bad in ("", "/../x.bat", "wav\\..\\x", "wav/..", "sh", None):
            with self.assertRaises(ValueError):
                self.ws.safe_audio_suffix(bad)

    def test_write_authorization_rules(self):
        ok = self.ws.is_write_authorized
        self.assertTrue(ok(None, "127.0.0.1", {}))
        self.assertTrue(ok(None, "::1", {}))
        self.assertFalse(ok(None, "192.168.1.20", {}))
        self.assertFalse(ok(None, None, {}))
        self.assertFalse(ok(None, "127.0.0.1", {"API_TOKEN": "t"}))
        self.assertTrue(ok("t", "192.168.1.20", {"API_TOKEN": "t"}))
        self.assertFalse(ok("T", "192.168.1.20", {"API_TOKEN": "t"}))


if __name__ == "__main__":
    unittest.main(verbosity=2)
