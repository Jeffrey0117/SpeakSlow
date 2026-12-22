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
import threading
import time
import types
import unittest
import wave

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
        # 測「辨識卡住時」用：block 有設就等它放行；started 每進來一次辨識就加一
        self.block = None
        self.started = threading.Semaphore(0)
        self.fed = []
        self.stream_events = []

    def initialize(self):
        return {"success": True}

    def initialize_streaming(self):
        return {"success": False}

    def transcribe_audio(self, path, options):
        self.transcribed_paths.append(os.path.abspath(path))
        self._enter_engine()
        return {"success": True, "text": "ok", "raw_text": "ok", "duration": 0.1}

    def _enter_engine(self):
        self.started.release()
        if self.block is not None:
            self.block.wait(15)

    def stream_init(self, session_id, options):
        self._enter_engine()
        self.streaming_sessions[session_id] = {}
        self.stream_events.append("init")
        return {"success": True}

    def stream_feed(self, session_id, audio_b64, is_final=False):
        self._enter_engine()
        self.fed.append(base64.b64decode(audio_b64))
        self.stream_events.append("feed")
        return {"success": True, "partial_text": "預覽"}

    def stream_end(self, session_id):
        self.streaming_sessions.pop(session_id, None)
        self.stream_events.append("end")
        return {"success": True, "final_text": ""}

    def get_hotwords(self):
        return {"success": True, "words": []}

    def set_hotwords(self, config):
        self.hotwords_set.append(config)
        return {"success": True}

    def get_performance_stats(self):
        return {}


def load_server(env):
    """用指定的環境變數重新載入伺服器模組（設定是在 import 時讀的）。"""
    for key in (
        "HOST", "API_TOKEN", "ALLOWED_ORIGINS", "MAX_AUDIO_BYTES",
        "MAX_PENDING_JOBS", "MAX_WS_CONNECTIONS", "WS_HEARTBEAT_SECONDS", "WS_IDLE_SECONDS",
    ):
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


def wav_bytes(rate=16000, frames=160, channels=1, width=2):
    """一個很短的 WAV；rate 是寫在檔頭的取樣率（可以造假）。"""
    import io
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(width)
        w.setframerate(rate)
        w.writeframes(b"\0" * frames * channels * width)
    return buf.getvalue()


def in_background(fn):
    """在另一條執行緒跑 fn，回傳 (thread, 結果盒)。"""
    box = {}

    def run():
        try:
            box["value"] = fn()
        except Exception as error:  # 測試裡要看得到是什麼錯
            box["error"] = error

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread, box


def wait_until(predicate, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.01)
    return False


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


@unittest.skipUnless(HAVE_FASTAPI, "需要 fastapi 與 httpx")
class WebServerLoadTest(unittest.TestCase):
    """
    這個服務沒有帳號：對外（Docker）時任何人都能叫它辨識。
    原本一個請求就能讓整台停擺（辨識直接卡住事件迴圈）、連線數沒有上限、
    閒置的連線永遠不關、WAV 檔頭寫什麼取樣率就信什麼。
    """

    def client(self, env=None):
        server = load_server({"MAX_AUDIO_BYTES": str(SMALL_LIMIT), **(env or {})})
        ctx = TestClient(server.app, client=("203.0.113.9", 50000))
        ctx.__enter__()
        self.addCleanup(ctx.__exit__, None, None, None)
        return server, ctx

    def blocked(self, server):
        """讓假的辨識引擎卡住，測試結束時一定放行（不然事件迴圈收不掉）。"""
        gate = threading.Event()
        server.sherpa.block = gate
        self.addCleanup(gate.set)
        return gate

    @staticmethod
    def post_audio(c):
        return c.post("/transcribe", json={"audio_data": b64(wav_bytes()), "format": "wav"})

    # ---- 一個慢的辨識不能讓整台停擺 ----
    def test_health_still_answers_while_a_transcription_is_running(self):
        server, c = self.client()
        gate = self.blocked(server)
        job, job_box = in_background(lambda: self.post_audio(c))
        self.assertTrue(server.sherpa.started.acquire(timeout=5), "辨識沒有開始")

        health, health_box = in_background(lambda: c.get("/health"))
        health.join(3)
        self.assertFalse(health.is_alive(), "辨識進行中 /health 沒有回應：整個服務被一個請求卡住了")
        self.assertEqual(health_box["value"].status_code, 200)

        gate.set()
        job.join(5)
        self.assertEqual(job_box["value"].status_code, 200)

    # ---- 排隊有上限，滿了就回 503 ----
    def test_requests_past_the_queue_limit_get_503_and_never_reach_the_engine(self):
        server, c = self.client(env={"MAX_PENDING_JOBS": "1"})
        gate = self.blocked(server)
        first, first_box = in_background(lambda: self.post_audio(c))
        self.assertTrue(server.sherpa.started.acquire(timeout=5), "第一個辨識沒有開始")
        second, second_box = in_background(lambda: self.post_audio(c))
        self.assertTrue(
            wait_until(lambda: server.recognition_gate.in_flight == 2),
            "第二個請求應該在排隊",
        )

        third = self.post_audio(c)
        self.assertEqual(third.status_code, 503)
        self.assertIn("retry-after", third.headers)
        upload = c.post("/transcribe/file", files={"file": ("a.wav", wav_bytes(), "audio/wav")})
        self.assertEqual(upload.status_code, 503)

        gate.set()
        first.join(5)
        second.join(5)
        self.assertEqual(first_box["value"].status_code, 200)
        self.assertEqual(second_box["value"].status_code, 200)
        self.assertEqual(len(server.sherpa.transcribed_paths), 2, "被拒絕的請求不該碰到辨識引擎")

    def test_two_transcriptions_never_run_in_the_engine_at_the_same_time(self):
        server, c = self.client()
        gate = self.blocked(server)
        first, _ = in_background(lambda: self.post_audio(c))
        self.assertTrue(server.sherpa.started.acquire(timeout=5))
        second, _ = in_background(lambda: self.post_audio(c))
        self.assertTrue(wait_until(lambda: server.recognition_gate.in_flight == 2))
        # 引擎（辨識器、VAD）是共用的狀態：第二個要等第一個做完才能進去
        self.assertFalse(server.sherpa.started.acquire(timeout=0.3), "兩個辨識同時進了引擎")
        gate.set()
        first.join(5)
        second.join(5)
        self.assertEqual(len(server.sherpa.transcribed_paths), 2)

    # ---- WebSocket 連線數上限、閒置會關 ----
    def test_websocket_connections_past_the_limit_are_refused(self):
        from starlette.websockets import WebSocketDisconnect
        server, c = self.client(env={"MAX_WS_CONNECTIONS": "2"})
        with c.websocket_connect("/ws/stream") as a:
            wait_ready(a)
            with c.websocket_connect("/ws/stream") as b:
                wait_ready(b)
                with self.assertRaises(WebSocketDisconnect) as refused:
                    with c.websocket_connect("/ws/stream") as extra:
                        extra.receive_json()
                self.assertEqual(refused.exception.code, 1013)
            # 有人離開就空出位子
            self.assertTrue(wait_until(lambda: len(server.manager.active_connections) == 1))
            with c.websocket_connect("/ws/stream") as again:
                wait_ready(again)

    def test_idle_websocket_is_closed(self):
        from starlette.websockets import WebSocketDisconnect
        server, c = self.client(env={"WS_HEARTBEAT_SECONDS": "0.05", "WS_IDLE_SECONDS": "0.05"})
        with c.websocket_connect("/ws/stream") as ws:
            wait_ready(ws)
            with self.assertRaises(WebSocketDisconnect):
                ws.receive_json()
        self.assertTrue(wait_until(lambda: len(server.manager.active_connections) == 0))

    def test_websocket_that_keeps_talking_is_not_closed_as_idle(self):
        # 心跳 0.1 秒 < 訊息間隔 0.3 秒 < 閒置上限 0.7 秒：每兩則訊息之間都會先逾時幾次，
        # 收到訊息沒把閒置時間歸零的話，累積 0.7 秒就會被誤關。
        server, c = self.client(env={"WS_HEARTBEAT_SECONDS": "0.1", "WS_IDLE_SECONDS": "0.7"})
        with c.websocket_connect("/ws/stream") as ws:
            wait_ready(ws)
            for _ in range(5):  # 總共 1.5 秒，超過閒置上限兩倍
                time.sleep(0.3)
                ws.send_json({"type": "ping"})
                while ws.receive_json()["type"] != "pong":
                    pass

    # ---- 引擎被佔住時，其他人的事不能出包 ----
    def test_hotword_change_waits_for_the_engine_instead_of_racing_it(self):
        server, c = self.client(env={"API_TOKEN": "s3cret-for-test"})
        gate = self.blocked(server)
        job, _ = in_background(lambda: self.post_audio(c))
        self.assertTrue(server.sherpa.started.acquire(timeout=5))

        body = {"enabled": True, "score": 1.5, "words": ["x"]}
        change, change_box = in_background(
            lambda: c.post("/hotwords", json=body, headers={"X-API-Token": "s3cret-for-test"})
        )
        read, read_box = in_background(lambda: c.get("/hotwords"))
        time.sleep(0.3)
        # 改熱詞會把串流辨識器整個換掉：辨識進行中動它，等於從別人腳下抽走辨識器
        self.assertEqual(server.sherpa.hotwords_set, [], "辨識還在跑，熱詞就被改了")
        self.assertTrue(read.is_alive(), "辨識還在跑，熱詞檔就被讀了")

        gate.set()
        for thread in (job, change, read):
            thread.join(5)
        self.assertEqual(change_box["value"].status_code, 200)
        self.assertEqual(read_box["value"].status_code, 200)
        self.assertEqual(len(server.sherpa.hotwords_set), 1)

    def test_recording_is_still_listened_to_while_the_engine_is_busy(self):
        # 伺服器要是停下來等引擎、不讀這條連線，瀏覽器的心跳回覆也沒人收，
        # 二三十秒後連線就被踢掉，正在錄的那段話整段不見。
        server, c = self.client()
        server.sherpa.streaming_initialized = True
        gate = self.blocked(server)
        job, _ = in_background(lambda: self.post_audio(c))
        self.assertTrue(server.sherpa.started.acquire(timeout=5))
        got_pong = threading.Event()

        def record():
            with c.websocket_connect("/ws/stream") as ws:
                wait_ready(ws)
                ws.send_json({"type": "start"})
                for piece in (b"ab", b"cd", b"ef"):
                    ws.send_json({"type": "audio", "data": b64(piece)})
                ws.send_json({"type": "ping"})
                while ws.receive_json()["type"] != "pong":
                    pass
                got_pong.set()
                gate.wait(10)
                ws.send_json({"type": "stop"})
                while True:
                    message = ws.receive_json()
                    if message["type"] == "final":
                        return message

        recording, recording_box = in_background(record)
        # 先把結果記下來、放行、等兩邊收完，最後才斷言：
        # 連線還開著就讓測試失敗的話，TestClient 收尾會卡住，看不到失敗訊息。
        listened = got_pong.wait(3)
        fed_while_busy = list(server.sherpa.fed)
        gate.set()
        recording.join(5)
        job.join(5)
        self.assertTrue(listened, "引擎忙的時候，錄音中的連線沒有人在讀")
        self.assertEqual(fed_while_busy, [], "引擎還被別人佔著，不該有片段進得去")
        self.assertEqual(recording_box.get("value"), {"type": "final", "text": "ok"}, recording_box)
        # 等引擎的那段時間收到的片段一個都不能少，順序也不能亂
        self.assertEqual(b"".join(server.sherpa.fed), b"abcdef")
        self.assertEqual(server.sherpa.stream_events[0], "init")
        self.assertEqual(server.sherpa.stream_events[-1], "end")
        self.assertEqual(server.sherpa.streaming_sessions, {})

    def test_health_still_answers_while_a_recording_is_being_finalized(self):
        server, c = self.client()
        gate = self.blocked(server)

        def record():
            with c.websocket_connect("/ws/stream") as ws:
                wait_ready(ws)
                ws.send_json({"type": "start"})
                self.assertEqual(ws.receive_json()["type"], "started")
                ws.send_json({"type": "audio", "data": b64(b"ab")})
                ws.send_json({"type": "stop"})
                return ws.receive_json()

        recording, recording_box = in_background(record)
        self.assertTrue(server.sherpa.started.acquire(timeout=5), "定稿辨識沒有開始")
        health, health_box = in_background(lambda: c.get("/health"))
        health.join(3)
        self.assertFalse(health.is_alive(), "錄音定稿時 /health 沒有回應")
        gate.set()
        recording.join(5)
        self.assertEqual(recording_box.get("value"), {"type": "final", "text": "ok"}, recording_box)

    def test_websocket_message_that_is_not_an_object_gets_a_fixed_error(self):
        server, c = self.client()
        with c.websocket_connect("/ws/stream") as ws:
            wait_ready(ws)
            ws.send_text("[]")
            self.assertEqual(ws.receive_json(), {"type": "error", "message": "無效的訊息格式"})
            ws.send_json({"type": "ping"})
            self.assertEqual(ws.receive_json(), {"type": "pong"})

    # ---- WAV 檔頭造假：480KB 標成 1Hz，重取樣後會膨脹成十幾 GB ----
    def test_wav_with_a_forged_sample_rate_is_rejected_before_the_engine(self):
        server, c = self.client()
        for rate in (1, 100, 7999, 48001, 4000000):
            forged = wav_bytes(rate=rate)
            r = c.post("/transcribe", json={"audio_data": b64(forged), "format": "wav"})
            self.assertEqual(r.status_code, 400, rate)
            r = c.post("/transcribe/file", files={"file": ("a.wav", forged, "audio/wav")})
            self.assertEqual(r.status_code, 400, rate)
        self.assertEqual(server.sherpa.transcribed_paths, [])

    def test_wav_with_a_normal_sample_rate_is_transcribed(self):
        server, c = self.client()
        for rate in (8000, 16000, 44100, 48000):
            r = c.post("/transcribe/file", files={"file": ("a.wav", wav_bytes(rate=rate), "audio/wav")})
            self.assertEqual(r.status_code, 200, rate)
            self.assertTrue(r.json()["success"])
        self.assertEqual(len(server.sherpa.transcribed_paths), 4)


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

    def test_load_limits_have_safe_defaults_and_refuse_nonsense(self):
        self.assertEqual(self.ws.max_pending_jobs({}), 4)
        self.assertEqual(self.ws.max_pending_jobs({"MAX_PENDING_JOBS": "0"}), 0)
        self.assertEqual(self.ws.max_ws_connections({}), 20)
        self.assertEqual(self.ws.ws_idle_seconds({}), 300.0)
        for bad in ({"MAX_PENDING_JOBS": "-1"}, {"MAX_PENDING_JOBS": "many"}):
            with self.assertRaises(ValueError):
                self.ws.max_pending_jobs(bad)
        for bad in ("0", "-3", "nan", "inf"):
            with self.assertRaises(ValueError):
                self.ws.max_ws_connections({"MAX_WS_CONNECTIONS": bad})
            with self.assertRaises(ValueError):
                self.ws.ws_idle_seconds({"WS_IDLE_SECONDS": bad})

    def test_wav_header_rules(self):
        def problem(data):
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
                f.write(data)
            try:
                return self.ws.wav_header_problem(f.name)
            finally:
                os.remove(f.name)

        self.assertIsNone(problem(wav_bytes(rate=16000)))
        self.assertIsNone(problem(wav_bytes(rate=44100, channels=2)))
        self.assertIsNotNone(problem(wav_bytes(rate=1)))
        self.assertIsNotNone(problem(wav_bytes(rate=96000)))
        self.assertIsNotNone(problem(wav_bytes(rate=16000, channels=6)))
        # 不是 WAV 的東西不歸這條規則管（辨識端自己會回「讀不懂」）
        self.assertIsNone(problem(b"RIFF"))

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
