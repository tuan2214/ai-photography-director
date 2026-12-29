"""
Machine B Worker (RTX 5060 Ti 8GB VRAM)
- Connects to a private Discord channel via discord.py
- Scans missed messages on startup (so links sent while PC was OFF are processed!)
- Downloads Facebook video temporarily via yt-dlp
- Extracts transcript via faster-whisper (skips cleanly if no speech)
- Extracts smart keyframes via ffmpeg
- Sends transcript + keyframes to local Ollama (qwen2.5vl:7b) to draft structured JSON
- Deletes all temporary video/audio/frame files
- Saves JSON draft into OUTPUT_DIR and optionally git commits & pushes
"""

import asyncio
import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import discord
import requests
from dotenv import load_dotenv

load_dotenv()

DISCORD_TOKEN = os.getenv("DISCORD_TOKEN", "").strip()
DISCORD_CHANNEL_ID = int(os.getenv("DISCORD_CHANNEL_ID", "0").strip() or "0")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5vl:7b").strip()
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434/api/chat").strip()
WHISPER_MODEL_NAME = os.getenv("WHISPER_MODEL", "medium").strip()
MAX_KEYFRAMES = int(os.getenv("MAX_KEYFRAMES", "14"))
OUTPUT_DIR = Path(os.getenv("OUTPUT_DIR", "../learnings")).resolve()
GIT_AUTO_PUSH = os.getenv("GIT_AUTO_PUSH", "true").lower() == "true"
AUTO_SHUTDOWN = os.getenv("AUTO_SHUTDOWN_WHEN_DONE", "false").lower() == "true"
FB_COOKIES_FROM_BROWSER = os.getenv("FB_COOKIES_FROM_BROWSER", "").strip()

STATE_FILE = Path(__file__).parent / "processed_ids.json"
URL_REGEX = re.compile(r"https?://(?:www\.|m\.|web\.)?(?:facebook\.com|fb\.watch)/\S+")

_whisper_model = None


def load_processed_ids() -> set[str]:
    if STATE_FILE.exists():
        try:
            return set(json.loads(STATE_FILE.read_text(encoding="utf-8")))
        except Exception:
            return set()
    return set()


def save_processed_ids(ids: set[str]) -> None:
    STATE_FILE.write_text(json.dumps(sorted(ids), indent=2), encoding="utf-8")


def get_whisper_model():
    global _whisper_model
    if _whisper_model is None:
        from faster_whisper import WhisperModel

        _whisper_model = WhisperModel(WHISPER_MODEL_NAME, device="auto", compute_type="int8")
    return _whisper_model


def download_video(url: str, tmp_dir: Path) -> Path:
    output_tpl = str(tmp_dir / "video.%(ext)s")
    cmd = ["yt-dlp", "-f", "best[ext=mp4]/best", "-o", output_tpl, url]
    if FB_COOKIES_FROM_BROWSER:
        cmd.extend(["--cookies-from-browser", FB_COOKIES_FROM_BROWSER])
    subprocess.run(cmd, check=True)
    files = list(tmp_dir.glob("video.*"))
    if not files:
        raise FileNotFoundError("Khong tim thay file video sau khi tai")
    return files[0]


def extract_transcript(video_path: Path) -> str:
    try:
        model = get_whisper_model()
        segments, _ = model.transcribe(str(video_path), vad_filter=True)
        lines = [f"[{s.start:.1f}s-{s.end:.1f}s] {s.text.strip()}" for s in segments if s.text.strip()]
        return "\n".join(lines)
    except Exception as exc:
        print(f"[Whisper] Bo qua loi thoai: {exc}")
        return ""


def extract_keyframes(video_path: Path, tmp_dir: Path) -> list[Path]:
    frames_dir = tmp_dir / "frames"
    frames_dir.mkdir(exist_ok=True)
    pattern = str(frames_dir / "frame_%03d.jpg")

    # Uu tien loc theo doi canh; neu it qua thi lay deu moi 2 giay
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(video_path),
            "-vf",
            "select='gt(scene,0.28)',scale=960:-2",
            "-vsync",
            "vfr",
            "-frames:v",
            str(MAX_KEYFRAMES),
            pattern,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    frames = sorted(frames_dir.glob("frame_*.jpg"))
    if len(frames) < 4:
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(video_path),
                "-vf",
                "fps=0.5,scale=960:-2",
                "-frames:v",
                str(MAX_KEYFRAMES),
                pattern,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        frames = sorted(frames_dir.glob("frame_*.jpg"))
    return frames[:MAX_KEYFRAMES]


def analyze_with_ollama(url: str, transcript: str, frames: list[Path]) -> dict:
    images_b64 = [base64.b64encode(p.read_bytes()).decode("ascii") for p in frames]
    transcript_block = transcript if transcript else "(Video khong co loi thoai - chi phan tich hinh anh & chu tren man hinh)"

    prompt = f"""Ban la tro ly dao dien nhiep anh. Hay phan tich video nay dua tren CAC ANH KEYFRAME va LOI THOAI (neu co).
Chi ghi nhung gi thay ro trong anh hoac nghe/doc ro (OCR tren anh); khong chac thi ghi null.
Tra ve DUNG 1 JSON hop le, khong giai thich them:
{{
  "title": "Ten ngan gon cua ky thuat chup",
  "sourceVideo": "{url}",
  "sceneTags": ["indoor|outdoor|forest|city_depth|building_corner|minimal_wall|backlit_art"],
  "lightingTags": ["front|side-left|side-right|top|backlight|soft|hard|night"],
  "cameraAngle": "low|eye_level|high|top_down|null",
  "framing": "full_body|half_body|close_up|wide_scene|null",
  "layoutHint": "Cach sap xep chu the va boi canh ngan gon, de ap dung",
  "poseHint": "Huong dan tao dang ngan gon neu co, khong co thi null",
  "mistakesToAvoid": ["..."],
  "onScreenText": "Chu ghi chu doc duoc tren man hinh neu co",
  "keyQuotes": ["Trich ngan loi thoai kem moc giay neu co"],
  "confidence": 0.0,
  "status": "draft"
}}

LOI THOAI:
{transcript_block}
"""

    payload = {
        "model": OLLAMA_MODEL,
        "stream": False,
        "format": "json",
        "messages": [
            {
                "role": "user",
                "content": prompt,
                "images": images_b64,
            }
        ],
    }
    resp = requests.post(OLLAMA_URL, json=payload, timeout=300)
    resp.raise_for_status()
    content = resp.json()["message"]["content"]
    data = json.loads(content)
    data["analyzedAt"] = datetime.now(timezone.utc).isoformat()
    data["sourceVideo"] = url
    data["keyframeCount"] = len(frames)
    data["hasTranscript"] = bool(transcript.strip())
    return data


def save_and_git_push(data: dict, msg_id: str) -> Path:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-z0-9]+", "-", (data.get("title") or "pose").lower()).strip("-")[:48] or "pose"
    out_file = OUTPUT_DIR / f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{slug}_{msg_id[-6:]}.json"
    out_file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    if GIT_AUTO_PUSH:
        repo_root = OUTPUT_DIR.parent
        subprocess.run(["git", "add", str(out_file)], cwd=repo_root, check=True)
        subprocess.run(
            ["git", "commit", "-m", f"learn: draft {slug}"],
            cwd=repo_root,
            check=True,
        )
        subprocess.run(["git", "push"], cwd=repo_root, check=True)

    return out_file


def process_video_sync(url: str, msg_id: str) -> tuple[dict, Path]:
    tmp_dir = Path(tempfile.mkdtemp(prefix="aidir_"))
    try:
        video_path = download_video(url, tmp_dir)
        transcript = extract_transcript(video_path)
        frames = extract_keyframes(video_path, tmp_dir)
        data = analyze_with_ollama(url, transcript, frames)
        out_file = save_and_git_push(data, msg_id)
        return data, out_file
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


intents = discord.Intents.default()
intents.message_content = True
client = discord.Client(intents=intents)
processed_ids = load_processed_ids()
processing_lock = asyncio.Lock()


async def handle_message(message: discord.Message) -> bool:
    if message.channel.id != DISCORD_CHANNEL_ID or message.author.bot:
        return False
    msg_id = str(message.id)
    if msg_id in processed_ids:
        return False

    urls = URL_REGEX.findall(message.content or "")
    if not urls:
        return False

    async with processing_lock:
        for url in urls:
            try:
                await message.add_reaction("⏳")
                data, out_file = await asyncio.to_thread(process_video_sync, url, msg_id)
                await message.add_reaction("✅")
                await message.reply(
                    f"Da xong & xoa file tam: **{data.get('title', 'Khong ten')}**\n"
                    f"Boi canh: `{', '.join(data.get('sceneTags') or [])}` | "
                    f"Anh sang: `{', '.join(data.get('lightingTags') or [])}`\n"
                    f"File: `{out_file.name}`"
                )
            except Exception as exc:
                await message.add_reaction("❌")
                await message.reply(f"Loi khi xu ly link: `{exc}`")

        processed_ids.add(msg_id)
        save_processed_ids(processed_ids)
    return True


@client.event
async def on_ready():
    print(f"Da ket noi Discord bot: {client.user}")
    channel = client.get_channel(DISCORD_CHANNEL_ID)
    if channel is None:
        print("Khong tim thay DISCORD_CHANNEL_ID!")
        return

    count = 0
    async for msg in channel.history(limit=100, oldest_first=True):
        if await handle_message(msg):
            count += 1

    print(f"Da xu ly xong {count} tin nhan ton dong. Dang cho link moi...")
    if AUTO_SHUTDOWN and count > 0:
        print("AUTO_SHUTDOWN_WHEN_DONE=true -> Se tat may sau 30 giay...")
        await asyncio.sleep(30)
        os.system("shutdown /s /t 10")


@client.event
async def on_message(message: discord.Message):
    await handle_message(message)


if __name__ == "__main__":
    if not DISCORD_TOKEN or not DISCORD_CHANNEL_ID:
        raise SystemExit("Hay dien DISCORD_TOKEN va DISCORD_CHANNEL_ID trong file .env truoc khi chay!")
    client.run(DISCORD_TOKEN)
