#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
聲聲慢 Web API Server
基於 FastAPI 的 HTTP/WebSocket 服務，使用 Sherpa-ONNX 進行語音辨識
"""

import asyncio
import base64
import json
import logging
import os
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from typing import Optional

import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, UploadFile, File, Request, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

# 導入現有的 SherpaServer
from sherpa_server import SherpaServer, to_traditional, add_punctuation
from web_security import (
    AudioTooLarge,
    BodyLimitMiddleware,
    RecognitionBusy,
    RecognitionGate,
    allowed_origins,
    ensure_within_limit,
    is_origin_allowed,
    is_write_authorized,
    max_audio_bytes,
    max_pending_jobs,
    max_ws_connections,
    resolve_bind_host,
    safe_audio_suffix,
    wav_header_problem,
    ws_heartbeat_seconds,
    ws_idle_seconds,
)

# 設置日誌
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s"
)
logger = logging.getLogger(__name__)

# 全局 Sherpa 服務器實例
sherpa: Optional[SherpaServer] = None


# ==================== Pydantic Models ====================

class TranscribeRequest(BaseModel):
    """音訊辨識請求（Base64 編碼）"""
    audio_data: str  # Base64 encoded audio
    format: str = "wav"  # wav, webm, etc.
    options: dict = {}


class TranscribeResponse(BaseModel):
    """辨識結果"""
    success: bool
    text: str = ""
    raw_text: str = ""
    duration: float = 0.0
    processing_time: float = 0.0
    error: str = ""


class HotwordsConfig(BaseModel):
    """熱詞配置"""
    enabled: bool = True
    score: float = 1.5
    words: list[str] = []


class StatusResponse(BaseModel):
    """服務狀態"""
    status: str
    initialized: bool
    streaming_initialized: bool
    model_dir: str
    stats: dict = {}


# ==================== FastAPI App ====================

@asynccontextmanager
async def lifespan(app: FastAPI):
    """應用生命週期管理"""
    global sherpa
    logger.info("正在初始化 Sherpa-ONNX 服務...")

    sherpa = SherpaServer()
    init_result = sherpa.initialize()

    if init_result.get("success"):
        logger.info("Sherpa-ONNX 離線辨識器初始化成功")
    else:
        logger.error(f"初始化失敗: {init_result.get('error')}")

    # 嘗試初始化串流辨識器
    try:
        stream_result = sherpa.initialize_streaming()
        if stream_result.get("success"):
            logger.info("Sherpa-ONNX 串流辨識器初始化成功")
    except Exception as e:
        logger.warning(f"串流辨識器初始化失敗: {e}")

    yield

    logger.info("服務關閉中...")
    if sherpa:
        sherpa.running = False


app = FastAPI(
    title="聲聲慢 API",
    description="SpeakSlow - 中文語音轉文字服務",
    version="1.0.0",
    lifespan=lifespan
)

# 這個服務沒有帳號系統：能擋的就是「誰的網頁可以叫它」和「一次能塞多大」。
ALLOWED_ORIGINS = allowed_origins()
MAX_AUDIO_BYTES = max_audio_bytes()
# Base64 會讓 body 比音訊本身大 4/3，再留一點給 JSON / multipart 的外框。
MAX_BODY_BYTES = MAX_AUDIO_BYTES * 4 // 3 + 64 * 1024
# 也沒有限流的對象可認（對外時前面是 nginx，看到的都是同一個位址），
# 所以限的是總量：引擎一次一個、排隊有上限、連線數有上限、閒置的連線會關。
recognition_gate = RecognitionGate(max_pending_jobs())
MAX_WS_CONNECTIONS = max_ws_connections()
WS_HEARTBEAT_SECONDS = ws_heartbeat_seconds()
WS_IDLE_SECONDS = ws_idle_seconds()
BUSY_RETRY_AFTER_SECONDS = "5"


async def transcribe_temp_file(temp_path: str, options: dict) -> dict:
    """
    HTTP 兩個辨識端點共用：先看 WAV 檔頭，再排隊進引擎。
    檔頭不合理回 400、排隊滿了回 503，兩種都不會碰到辨識引擎。
    """
    problem = wav_header_problem(temp_path)
    if problem:
        raise HTTPException(status_code=400, detail=f"音訊檔頭不合理：{problem}")
    try:
        return await recognition_gate.run(sherpa.transcribe_audio, temp_path, options)
    except RecognitionBusy:
        raise HTTPException(
            status_code=503,
            detail="辨識服務忙碌中，請稍後再試",
            headers={"Retry-After": BUSY_RETRY_AFTER_SECONDS},
        )

app.add_middleware(BodyLimitMiddleware, max_bytes=MAX_BODY_BYTES)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,  # 用 ALLOWED_ORIGINS 環境變數設定，不接受 *
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Token"],
)


# ==================== HTTP Endpoints ====================

@app.get("/")
async def root():
    """API 根路徑"""
    return {
        "name": "聲聲慢 API",
        "version": "1.0.0",
        "endpoints": {
            "health": "/health",
            "status": "/status",
            "transcribe": "POST /transcribe",
            "transcribe_file": "POST /transcribe/file",
            "websocket": "WS /ws/stream",
            "hotwords": "/hotwords"
        }
    }


@app.get("/health")
async def health_check():
    """健康檢查"""
    return {
        "status": "healthy",
        "sherpa_ready": sherpa is not None and sherpa.initialized
    }


@app.get("/status", response_model=StatusResponse)
async def get_status():
    """獲取服務狀態"""
    if not sherpa:
        raise HTTPException(status_code=503, detail="服務未初始化")

    return StatusResponse(
        status="running",
        initialized=sherpa.initialized,
        streaming_initialized=sherpa.streaming_initialized,
        model_dir=sherpa.model_dir or "",
        stats=sherpa.get_performance_stats() if sherpa.initialized else {}
    )


@app.post("/transcribe", response_model=TranscribeResponse)
async def transcribe_audio(request: TranscribeRequest):
    """
    辨識 Base64 編碼的音訊
    """
    if not sherpa or not sherpa.initialized:
        raise HTTPException(status_code=503, detail="辨識服務未就緒")

    start_time = time.time()

    # format 會變成暫存檔的副檔名：只收白名單，不然 "/../x.bat" 能寫到暫存資料夾外
    try:
        suffix = safe_audio_suffix(request.format)
    except ValueError:
        raise HTTPException(status_code=400, detail="不支援的音訊格式")

    try:
        audio_bytes = base64.b64decode(request.audio_data)
    except Exception:
        raise HTTPException(status_code=400, detail="音訊不是有效的 Base64")

    try:
        ensure_within_limit(len(audio_bytes), MAX_AUDIO_BYTES)
    except AudioTooLarge:
        raise HTTPException(status_code=413, detail="音訊超過大小上限")

    try:
        # 保存為臨時文件
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(audio_bytes)
            temp_path = f.name

        try:
            # 調用辨識
            result = await transcribe_temp_file(temp_path, request.options)

            processing_time = time.time() - start_time

            if result.get("success"):
                return TranscribeResponse(
                    success=True,
                    text=result.get("text", ""),
                    raw_text=result.get("raw_text", ""),
                    duration=result.get("duration", 0.0),
                    processing_time=processing_time
                )
            else:
                return TranscribeResponse(
                    success=False,
                    error=result.get("error", "辨識失敗"),
                    processing_time=processing_time
                )
        finally:
            # 清理臨時文件
            if os.path.exists(temp_path):
                os.remove(temp_path)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"辨識錯誤: {e}")
        return TranscribeResponse(
            success=False,
            error=str(e),
            processing_time=time.time() - start_time
        )


@app.post("/transcribe/file", response_model=TranscribeResponse)
async def transcribe_file(file: UploadFile = File(...)):
    """
    上傳音訊檔案進行辨識
    """
    if not sherpa or not sherpa.initialized:
        raise HTTPException(status_code=503, detail="辨識服務未就緒")

    start_time = time.time()

    # 副檔名一樣只收白名單
    try:
        ext = safe_audio_suffix(os.path.splitext(file.filename or "audio.wav")[1] or ".wav")
    except ValueError:
        raise HTTPException(status_code=400, detail="不支援的音訊格式")

    # 多讀 1 byte 就知道有沒有超過，不必把整個超大檔讀進記憶體
    content = await file.read(MAX_AUDIO_BYTES + 1)
    try:
        ensure_within_limit(len(content), MAX_AUDIO_BYTES)
    except AudioTooLarge:
        raise HTTPException(status_code=413, detail="音訊超過大小上限")

    try:
        # 保存上傳的文件
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as f:
            f.write(content)
            temp_path = f.name

        try:
            result = await transcribe_temp_file(temp_path, {})
            processing_time = time.time() - start_time

            if result.get("success"):
                return TranscribeResponse(
                    success=True,
                    text=result.get("text", ""),
                    raw_text=result.get("raw_text", ""),
                    duration=result.get("duration", 0.0),
                    processing_time=processing_time
                )
            else:
                return TranscribeResponse(
                    success=False,
                    error=result.get("error", "辨識失敗"),
                    processing_time=processing_time
                )
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"文件辨識錯誤: {e}")
        return TranscribeResponse(
            success=False,
            error=str(e),
            processing_time=time.time() - start_time
        )


# ==================== Hotwords ====================

@app.get("/hotwords")
async def get_hotwords():
    """獲取熱詞配置"""
    if not sherpa:
        raise HTTPException(status_code=503, detail="服務未初始化")

    # 跟辨識走同一道門：熱詞檔可能正被改到一半
    result = await recognition_gate.run(sherpa.get_hotwords, bounded=False)
    return result


@app.post("/hotwords")
async def set_hotwords(
    config: HotwordsConfig,
    request: Request,
    x_api_token: Optional[str] = Header(default=None),
):
    """設置熱詞配置（會改到所有人的辨識結果，所以要驗身分）"""
    client_host = request.client.host if request.client else None
    if not is_write_authorized(x_api_token, client_host):
        raise HTTPException(status_code=403, detail="沒有權限修改熱詞")

    if not sherpa:
        raise HTTPException(status_code=503, detail="服務未初始化")

    # 改熱詞會把串流辨識器整個換掉；辨識現在跑在工作執行緒上，
    # 不排隊就是從正在辨識的人腳下把辨識器抽走。
    result = await recognition_gate.run(sherpa.set_hotwords, {
        "enabled": config.enabled,
        "score": config.score,
        "words": config.words
    }, bounded=False)
    return result


# ==================== WebSocket Streaming ====================

class ConnectionManager:
    """WebSocket 連接管理"""
    def __init__(self):
        self.active_connections: dict[str, WebSocket] = {}

    async def connect(self, websocket: WebSocket, session_id: str):
        await websocket.accept()
        self.active_connections[session_id] = websocket
        logger.info(f"WebSocket 連接: {session_id}, 總連接數: {len(self.active_connections)}")

    def disconnect(self, session_id: str):
        if session_id in self.active_connections:
            del self.active_connections[session_id]
        logger.info(f"WebSocket 斷開: {session_id}, 總連接數: {len(self.active_connections)}")


manager = ConnectionManager()


@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    """
    WebSocket 串流辨識

    客戶端消息格式:
    - {"type": "start"} - 開始錄音
    - {"type": "audio", "data": "<base64>"} - 音訊數據
    - {"type": "stop"} - 停止錄音
    - {"type": "ping"} - 心跳

    服務器響應:
    - {"type": "ready", "session_id": "..."} - 準備就緒
    - {"type": "partial", "text": "..."} - 中間結果
    - {"type": "final", "text": "..."} - 最終結果
    - {"type": "error", "message": "..."} - 錯誤
    - {"type": "pong"} - 心跳響應
    """
    # WebSocket 不受 CORS 保護：別的網站的網頁也連得進來，要自己看 Origin
    if not is_origin_allowed(websocket.headers.get("origin"), ALLOWED_ORIGINS):
        await websocket.close(code=1008)
        return

    # 每條連線最多可以佔一份音訊緩衝（MAX_AUDIO_BYTES），連線數不設上限等於記憶體不設上限
    if len(manager.active_connections) >= MAX_WS_CONNECTIONS:
        # 先接受再關：握手階段就拒絕的話瀏覽器只看得到 1006，分不出是滿了還是壞了
        await websocket.accept()
        await websocket.close(code=1013)
        return

    session_id = str(uuid.uuid4())
    await manager.connect(websocket, session_id)

    # 即時預覽在背景跑，主迴圈只管收訊息。
    # 主迴圈要是停下來等引擎（別人的長音訊可能佔上幾十秒），這條連線就沒人讀，
    # 瀏覽器回的心跳也沒人收，伺服器會把它當成斷線踢掉——正在錄的那段話就沒了。
    preview = {"pending": bytearray(), "initialized": False, "task": None}

    async def run_preview():
        try:
            if not preview["initialized"]:
                preview["initialized"] = True
                init_result = await recognition_gate.run(
                    sherpa.stream_init, session_id, {}, bounded=False
                )
                if not init_result.get("success"):
                    logger.warning(f"串流初始化失敗: {init_result.get('error')}")
            # 等引擎的期間收到的片段先併在一起，輪到時一次餵進去：一個都不少、順序不變
            while preview["pending"]:
                chunk = bytes(preview["pending"])
                preview["pending"].clear()
                feed_result = await recognition_gate.run(
                    sherpa.stream_feed, session_id, base64.b64encode(chunk).decode(), False,
                    bounded=False,
                )
                if feed_result.get("success") and feed_result.get("partial_text"):
                    await websocket.send_json({
                        "type": "partial",
                        "text": feed_result.get("partial_text", "")
                    })
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.error(f"即時預覽錯誤: {e}")

    def kick_preview():
        if preview["task"] is None or preview["task"].done():
            preview["task"] = asyncio.create_task(run_preview())

    async def finish_preview(cancel: bool):
        task = preview["task"]
        preview["task"] = None
        # 不取消的時候要讓預覽把排隊的片段餵完，所以不能先清：
        # 預覽還在等引擎時就按停，先清掉的話那些片段永遠進不了引擎。
        if cancel:
            preview["pending"].clear()
        if task is not None and not task.done():
            if cancel:
                task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        preview["pending"].clear()

    try:
        # 檢查串流辨識是否可用
        if not sherpa or not sherpa.streaming_initialized:
            await websocket.send_json({
                "type": "error",
                "message": "串流辨識服務未就緒，請使用離線辨識"
            })
            # 仍然保持連接，可以用離線模式

        await websocket.send_json({
            "type": "ready",
            "session_id": session_id,
            "streaming_available": sherpa.streaming_initialized if sherpa else False
        })

        # 音訊緩衝區（用於離線模式）
        # 用一塊 bytearray 累積，不用 list：很多極小的片段時，list 每個元素的額外開銷會遠超過音訊本身
        audio_buffer = bytearray()
        is_recording = False
        idle_seconds = 0.0

        while True:
            try:
                data = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=WS_HEARTBEAT_SECONDS
                )
                idle_seconds = 0.0
                message = json.loads(data)
            except asyncio.TimeoutError:
                # 太久沒有任何訊息就關掉：不然開著不講話的連線會一直佔著位子和緩衝
                idle_seconds += WS_HEARTBEAT_SECONDS
                if idle_seconds >= WS_IDLE_SECONDS:
                    await websocket.close(code=1001)
                    break
                # 發送心跳
                await websocket.send_json({"type": "heartbeat"})
                continue
            except json.JSONDecodeError:
                await websocket.send_json({
                    "type": "error",
                    "message": "無效的 JSON 格式"
                })
                continue

            if not isinstance(message, dict):
                await websocket.send_json({
                    "type": "error",
                    "message": "無效的訊息格式"
                })
                continue

            msg_type = message.get("type", "")

            if msg_type == "ping":
                await websocket.send_json({"type": "pong"})

            elif msg_type == "start":
                # 開始錄音
                is_recording = True
                audio_buffer = bytearray()

                if sherpa and sherpa.streaming_initialized:
                    # 初始化串流會話（背景做，見 run_preview）
                    await finish_preview(cancel=True)
                    preview["initialized"] = False
                    kick_preview()

                await websocket.send_json({
                    "type": "started",
                    "mode": "streaming" if (sherpa and sherpa.streaming_initialized) else "offline"
                })

            elif msg_type == "audio":
                if not is_recording:
                    continue

                audio_b64 = message.get("data", "")
                if not audio_b64:
                    continue

                try:
                    audio_chunk = base64.b64decode(audio_b64)

                    # 不送 stop 一直灌音訊會把記憶體吃光：累積超過上限就斷線
                    if len(audio_buffer) + len(audio_chunk) > MAX_AUDIO_BYTES:
                        audio_buffer = bytearray()
                        await websocket.send_json({
                            "type": "error",
                            "message": "音訊超過大小上限"
                        })
                        await websocket.close(code=1009)
                        break

                    # 不論模式都累積原始音訊：停止時用離線模型重辨識整段（更準）
                    audio_buffer.extend(audio_chunk)

                    if sherpa and sherpa.streaming_initialized:
                        # 串流模式：即時辨識（partial 僅作即時預覽）。
                        # pending 是 audio_buffer 的一部分，已經受上面的大小上限管。
                        preview["pending"].extend(audio_chunk)
                        kick_preview()

                except Exception as e:
                    logger.error(f"處理音訊錯誤: {e}")

            elif msg_type == "stop":
                is_recording = False
                final_text = ""

                # 串流會話收尾（清理）；最終結果改用離線 Paraformer 重辨識整段，準度同桌面版
                if sherpa and sherpa.streaming_initialized:
                    # 讓還在路上的預覽先跑完（按停之後瀏覽器不再送片段，這裡等不會漏讀）
                    await finish_preview(cancel=False)
                    try:
                        await recognition_gate.run(sherpa.stream_end, session_id, bounded=False)
                    except Exception as e:
                        logger.warning(f"結束串流會話失敗: {e}")

                # 用累積的原始音訊跑離線辨識（混合模式：串流即時預覽 + 離線精準定稿）
                if audio_buffer and sherpa:
                    full_audio = bytes(audio_buffer)

                    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
                        import struct
                        sample_rate = 16000
                        num_channels = 1
                        bits_per_sample = 16
                        data_size = len(full_audio)

                        f.write(b'RIFF')
                        f.write(struct.pack('<I', 36 + data_size))
                        f.write(b'WAVE')
                        f.write(b'fmt ')
                        f.write(struct.pack('<I', 16))
                        f.write(struct.pack('<H', 1))  # PCM
                        f.write(struct.pack('<H', num_channels))
                        f.write(struct.pack('<I', sample_rate))
                        f.write(struct.pack('<I', sample_rate * num_channels * bits_per_sample // 8))
                        f.write(struct.pack('<H', num_channels * bits_per_sample // 8))
                        f.write(struct.pack('<H', bits_per_sample))
                        f.write(b'data')
                        f.write(struct.pack('<I', data_size))
                        f.write(full_audio)
                        temp_path = f.name

                    try:
                        result = await recognition_gate.run(
                            sherpa.transcribe_audio, temp_path, {}, bounded=False
                        )
                        final_text = result.get("text", "") if result.get("success") else ""
                    finally:
                        if os.path.exists(temp_path):
                            os.remove(temp_path)

                await websocket.send_json({
                    "type": "final",
                    "text": final_text
                })

                # 清空緩衝區
                audio_buffer = bytearray()

    except WebSocketDisconnect:
        logger.info(f"WebSocket 斷開: {session_id}")
    except Exception as e:
        logger.error(f"WebSocket 錯誤: {e}")
        try:
            await websocket.send_json({
                "type": "error",
                "message": str(e)
            })
        except:
            pass
    finally:
        manager.disconnect(session_id)
        try:
            await finish_preview(cancel=True)
        except Exception:
            pass
        # 清理串流會話
        if sherpa and session_id in sherpa.streaming_sessions:
            try:
                await recognition_gate.run(sherpa.stream_end, session_id, bounded=False)
            except Exception:
                pass


# ==================== Main ====================

if __name__ == "__main__":
    import uvicorn

    # 預設只聽本機；要對外（Docker）得自己設 HOST=0.0.0.0
    host = resolve_bind_host()
    port = int(os.getenv("PORT", "8765"))

    logger.info(f"啟動聲聲慢 Web API: http://{host}:{port}")
    uvicorn.run(
        "sherpa_web_server:app",
        host=host,
        port=port,
        reload=False,
        log_level="info"
    )
