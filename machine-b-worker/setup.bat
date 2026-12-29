@echo off
title Setup AI Photography Director - May B (RTX 5060 Ti)
echo ===================================================
echo  CAI DAT 1 LAN CHO MAY B (RTX 5060 Ti - 8GB VRAM)
echo ===================================================
echo.

echo [1/4] Kiem tra va cai dat Python / ffmpeg / Ollama qua winget...
winget install -e --id Python.Python.3.11 --accept-package-agreements --accept-source-agreements
winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements
winget install -e --id Ollama.Ollama --accept-package-agreements --accept-source-agreements

echo.
echo [2/4] Cai dat thu vien Python...
python -m pip install --upgrade pip
pip install -r requirements.txt

echo.
echo [3/4] Tao file .env tu .env.example (neu chua co)...
if not exist .env (
  copy .env.example .env
  echo Da tao .env - hay mo file .env va dien DISCORD_TOKEN + DISCORD_CHANNEL_ID!
)

echo.
echo [4/4] Tai model nhin anh qwen2.5vl:7b qua Ollama (~5GB)...
ollama pull qwen2.5vl:7b

echo.
echo ===================================================
echo  XONG! Hay dien DISCORD_TOKEN va DISCORD_CHANNEL_ID
echo  vao file .env, sau do bam Chay_AI.bat de su dung.
echo ===================================================
pause
