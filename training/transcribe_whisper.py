#!/usr/bin/env python3
"""
Batch Whisper transcription helper for Spec v0.4 §4.3 (Machine B).

Supports:
- `faster-whisper` (recommended on RTX 4050 Laptop GPU with CUDA float16)
- `openai-whisper` fallback
- Local video/audio folder OR URL list file (`--list` using `yt-dlp`)

Outputs clean `.txt` and timestamped `.json` files in `training/transcripts/`.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

MEDIA_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".mp3", ".wav", ".m4a"}


def collect_local_media(input_path: Path) -> list[Path]:
    if input_path.is_file():
        return [input_path]
    if not input_path.is_dir():
        raise FileNotFoundError(f"Input path not found: {input_path}")
    return sorted(p for p in input_path.rglob("*") if p.is_file() and p.suffix.lower() in MEDIA_EXTS)


def download_from_list(list_file: Path, download_dir: Path) -> list[Path]:
    download_dir.mkdir(parents=True, exist_ok=True)
    urls = [
        line.strip()
        for line in list_file.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]
    if not urls:
        print(f"No URLs found in {list_file}")
        return []

    downloaded: list[Path] = []
    for idx, url in enumerate(urls, start=1):
        out_tpl = str(download_dir / f"video_{idx:02d}_%(id)s.%(ext)s")
        cmd = [
            sys.executable,
            "-m",
            "yt_dlp",
            "-x",
            "--audio-format",
            "wav",
            "-o",
            out_tpl,
            url,
        ]
        print(f"[{idx}/{len(urls)}] Downloading audio: {url}")
        subprocess.run(cmd, check=True)
        matches = sorted(download_dir.glob(f"video_{idx:02d}_*.wav"))
        downloaded.extend(matches)
    return downloaded


def detect_backend() -> str:
    try:
        import faster_whisper  # noqa: F401
        return "faster-whisper"
    except ImportError:
        pass
    try:
        import whisper  # noqa: F401
        return "openai-whisper"
    except ImportError:
        pass
    return "none"


def transcribe_file(media_path: Path, out_dir: Path, backend: str, model_name: str, language: str | None, device: str) -> None:
    stem = media_path.stem
    print(f"Transcribing [{backend}/{model_name}] -> {media_path.name}")

    segments_out: list[dict] = []
    full_lines: list[str] = []

    if backend == "faster-whisper":
        from faster_whisper import WhisperModel

        compute_type = "float16" if device == "cuda" else "int8"
        model = WhisperModel(model_name, device=device, compute_type=compute_type)
        seg_iter, info = model.transcribe(str(media_path), language=language or None, vad_filter=True)
        detected_lang = getattr(info, "language", language)
        for seg in seg_iter:
            text = seg.text.strip()
            if not text:
                continue
            segments_out.append({"start": round(seg.start, 2), "end": round(seg.end, 2), "text": text})
            full_lines.append(text)
    elif backend == "openai-whisper":
        import whisper

        model = whisper.load_model(model_name, device=device)
        result = model.transcribe(str(media_path), language=language or None)
        detected_lang = result.get("language", language)
        for seg in result.get("segments", []):
            text = seg.get("text", "").strip()
            if not text:
                continue
            segments_out.append(
                {
                    "start": round(float(seg["start"]), 2),
                    "end": round(float(seg["end"]), 2),
                    "text": text,
                }
            )
            full_lines.append(text)
    else:
        raise RuntimeError(
            "Neither faster-whisper nor openai-whisper is installed. "
            "Install with: pip install faster-whisper"
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    txt_path = out_dir / f"{stem}.txt"
    json_path = out_dir / f"{stem}.json"

    txt_path.write_text("\n".join(full_lines) + "\n", encoding="utf-8")
    json_path.write_text(
        json.dumps(
            {
                "sourceFile": media_path.name,
                "backend": backend,
                "model": model_name,
                "language": detected_lang,
                "segments": segments_out,
                "fullText": " ".join(full_lines),
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"  Saved: {txt_path} ({len(segments_out)} segments)")


def main() -> int:
    parser = argparse.ArgumentParser(description="Transcribe photography tutorial videos with local Whisper.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--input", type=Path, help="Local video/audio file or folder.")
    group.add_argument("--list", type=Path, help="Text file with 1 video URL per line (requires yt-dlp).")
    parser.add_argument("--out", type=Path, default=Path("training/transcripts"), help="Output transcript directory.")
    parser.add_argument("--model", default="medium", help="Whisper model size (tiny/base/small/medium/large-v3).")
    parser.add_argument("--language", default="vi", help="Language code (e.g., vi, en, or empty for auto).")
    parser.add_argument("--device", default="cuda", choices=["cuda", "cpu"], help="Inference device.")
    args = parser.parse_args()

    backend = detect_backend()
    if backend == "none":
        print(
            "ERROR: Missing Whisper library. Install first:\n"
            "  winget install Gyan.FFmpeg\n"
            "  pip install faster-whisper yt-dlp",
            file=sys.stderr,
        )
        return 1

    if args.input:
        media_files = collect_local_media(args.input)
    else:
        media_files = download_from_list(args.list, Path("training/videos_downloaded"))

    if not media_files:
        print("No media files found to transcribe.")
        return 0

    for media in media_files:
        transcribe_file(media, args.out, backend, args.model, args.language or None, args.device)

    print(f"Done. Transcribed {len(media_files)} file(s) into {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
