#!/usr/bin/env python3
"""영상에서 STT 전사와 장면 전환 캡처를 뽑아 마크다운 노트를 만든다.

사용 예:
    video_notes.py "https://www.youtube.com/watch?v=XXXXXXXXXXX" -o notes
    video_notes.py lecture.mp4 --lang ko --model small
    video_notes.py "https://youtu.be/XXXXXXXXXXX" --youtube-subs   # STT 대신 유튜브 자막
    video_notes.py lecture.mp4 --srt lecture.ko.srt                # 이미 있는 자막 사용
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import NoReturn

FFMPEG = "ffmpeg"
FFPROBE = "ffprobe"


# --------------------------------------------------------------------- 공통

@dataclass
class Segment:
    """전사 한 조각."""
    start: float
    end: float
    text: str


def die(msg: str) -> NoReturn:
    print(f"오류: {msg}", file=sys.stderr)
    raise SystemExit(1)


def need(binary: str, hint: str) -> None:
    if shutil.which(binary) is None:
        die(f"`{binary}` 를 찾을 수 없습니다. {hint}")


def run(cmd: list[str], *, capture: bool = True, check: bool = True) -> subprocess.CompletedProcess:
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
        text=True,
    )
    if check and proc.returncode != 0:
        tail = (proc.stderr or "").strip().splitlines()[-6:]
        die(f"{cmd[0]} 실패 (exit {proc.returncode})\n  " + "\n  ".join(tail))
    return proc


def hhmmss(seconds: float) -> str:
    total = int(seconds)
    h, m, s = total // 3600, (total % 3600) // 60, total % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def youtube_id(source: str) -> str | None:
    m = re.search(r"(?:v=|youtu\.be/|/shorts/|/embed/)([A-Za-z0-9_-]{11})", source)
    return m.group(1) if m else None


def slugify(text: str, limit: int = 60) -> str:
    cleaned = re.sub(r"[^\w가-힣 -]", "", text, flags=re.UNICODE).strip()
    cleaned = re.sub(r"[\s_-]+", "-", cleaned)
    return (cleaned[:limit].strip("-") or "video").lower()


# ------------------------------------------------------------------ 소스 준비

def fetch_metadata(url: str) -> dict:
    """yt-dlp 로 제목·길이·챕터 등을 읽어온다."""
    proc = run(["yt-dlp", "--no-warnings", "--skip-download", "-J", url])
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        die("yt-dlp 메타데이터를 해석하지 못했습니다.")


def download_video(url: str, workdir: Path, quality: int, want_subs: bool, sub_langs: str) -> Path:
    """영상을 내려받고 경로를 돌려준다. 자막 요청 시 함께 받는다."""
    template = str(workdir / "source.%(ext)s")
    cmd = [
        "yt-dlp", "--no-warnings", "--no-playlist",
        "-f", f"bv*[height<={quality}]+ba/b[height<={quality}]/bv*+ba/b",
        "--merge-output-format", "mp4",
        "-o", template,
    ]
    if want_subs:
        cmd += ["--write-subs", "--write-auto-subs", "--sub-langs", sub_langs,
                "--convert-subs", "srt"]
    cmd.append(url)
    run(cmd, capture=False)

    for candidate in sorted(workdir.glob("source.*")):
        if candidate.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov"}:
            return candidate
    die("다운로드한 영상 파일을 찾지 못했습니다.")


def find_downloaded_srt(workdir: Path, sub_langs: str) -> Path | None:
    """요청한 언어 순서대로 내려받은 자막을 고른다."""
    for lang in [l.strip() for l in sub_langs.split(",") if l.strip()]:
        for path in sorted(workdir.glob(f"source*.{lang}.srt")):
            return path
    found = sorted(workdir.glob("source*.srt"))
    return found[0] if found else None


def probe_duration(video: Path) -> float:
    proc = run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1", str(video)])
    try:
        return float(proc.stdout.strip())
    except ValueError:
        die("영상 길이를 읽지 못했습니다.")


def extract_audio(video: Path, out: Path) -> Path:
    """STT 에 쓸 16kHz 모노 wav 를 뽑는다."""
    run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", str(video),
         "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(out)])
    return out


# --------------------------------------------------------------------- 전사

SRT_TIME = re.compile(
    r"(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})"
)


def load_srt(path: Path) -> list[Segment]:
    """SRT/VTT 파일을 Segment 목록으로 읽는다."""
    def to_seconds(h: str, m: str, s: str, ms: str) -> float:
        return int(h) * 3600 + int(m) * 60 + int(s) + int(ms.ljust(3, "0")) / 1000

    segments: list[Segment] = []
    pending: tuple[float, float] | None = None
    lines: list[str] = []

    def flush() -> None:
        nonlocal pending, lines
        if pending and lines:
            text = " ".join(l.strip() for l in lines if l.strip())
            text = re.sub(r"<[^>]+>", "", text).strip()
            if text:
                segments.append(Segment(pending[0], pending[1], text))
        pending, lines = None, []

    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = raw.strip()
        match = SRT_TIME.search(stripped)
        if match:
            flush()
            g = match.groups()
            pending = (to_seconds(*g[:4]), to_seconds(*g[4:]))
        elif not stripped:
            flush()
        elif pending is not None:
            lines.append(stripped)
        # 자막 번호 줄과 WEBVTT 헤더는 버린다
    flush()

    # 유튜브 자동 자막은 같은 문장을 겹쳐 반복한다 — 연속 중복을 눌러준다
    deduped: list[Segment] = []
    for seg in segments:
        if deduped and seg.text == deduped[-1].text:
            deduped[-1].end = max(deduped[-1].end, seg.end)
            continue
        deduped.append(seg)
    return deduped


def transcribe(audio: Path, model_size: str, lang: str | None) -> tuple[list[Segment], str]:
    """faster-whisper 로 전사하고, 없으면 openai-whisper 로 넘어간다."""
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return transcribe_openai(audio, model_size, lang)

    print(f"[stt] faster-whisper({model_size}) 로 전사 중…", file=sys.stderr)
    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    raw, info = model.transcribe(str(audio), language=lang, vad_filter=True)
    segments = [Segment(s.start, s.end, s.text.strip()) for s in raw if s.text.strip()]
    return segments, info.language


def transcribe_openai(audio: Path, model_size: str, lang: str | None) -> tuple[list[Segment], str]:
    try:
        import whisper
    except ImportError:
        die("faster-whisper 나 openai-whisper 가 필요합니다: pip install faster-whisper")

    print(f"[stt] openai-whisper({model_size}) 로 전사 중…", file=sys.stderr)
    model = whisper.load_model(model_size)
    result = model.transcribe(str(audio), language=lang)
    segments = [
        Segment(s["start"], s["end"], s["text"].strip())
        for s in result.get("segments", []) if s["text"].strip()
    ]
    return segments, result.get("language", lang or "")


def write_srt(segments: list[Segment], path: Path) -> None:
    def stamp(seconds: float) -> str:
        ms = int(round(seconds * 1000))
        h, ms = divmod(ms, 3600_000)
        m, ms = divmod(ms, 60_000)
        s, ms = divmod(ms, 1000)
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

    blocks = [
        f"{i}\n{stamp(seg.start)} --> {stamp(seg.end)}\n{seg.text}\n"
        for i, seg in enumerate(segments, 1)
    ]
    path.write_text("\n".join(blocks), encoding="utf-8")


# --------------------------------------------------------------------- 캡처

def scene_times(video: Path, threshold: float) -> list[float]:
    """장면 전환이 일어난 시각을 찾는다."""
    proc = run([
        FFMPEG, "-hide_banner", "-nostats", "-loglevel", "error", "-i", str(video),
        "-filter:v", f"select='gt(scene,{threshold})',metadata=print:file=-",
        "-an", "-y", "-f", "null", os.devnull,
    ])
    return [float(m) for m in re.findall(r"pts_time:([0-9.]+)", proc.stdout)]


def interval_times(duration: float, step: float) -> list[float]:
    times, t = [], step / 2
    while t < duration:
        times.append(t)
        t += step
    return times


def thin_out(times: list[float], min_gap: float, limit: int) -> list[float]:
    """너무 몰린 캡처를 솎아내고 개수를 상한에 맞춘다."""
    spaced: list[float] = []
    for t in sorted(times):
        if not spaced or t - spaced[-1] >= min_gap:
            spaced.append(t)
    if limit and len(spaced) > limit:
        step = len(spaced) / limit
        spaced = [spaced[int(i * step)] for i in range(limit)]
    return spaced


def grab_frames(video: Path, times: list[float], outdir: Path, width: int) -> list[Path]:
    outdir.mkdir(parents=True, exist_ok=True)
    paths: list[Path] = []
    for i, t in enumerate(times, 1):
        target = outdir / f"shot-{i:04d}.jpg"
        run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
             "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1",
             "-vf", f"scale={width}:-2", "-q:v", "3", str(target)])
        paths.append(target)
    return paths


SIGNATURE_SIDE = 32  # 비교용 축소본 한 변


def frame_signature(image: Path) -> bytes | None:
    """32x32 RGB 축소본. 구조와 색을 함께 담는다."""
    side = SIGNATURE_SIDE
    want = side * side * 3
    proc = subprocess.run(
        [FFMPEG, "-hide_banner", "-loglevel", "error", "-i", str(image),
         "-vf", f"scale={side}:{side},format=rgb24", "-f", "rawvideo", "-"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    if proc.returncode != 0 or len(proc.stdout) < want:
        return None
    return proc.stdout[:want]


def signature_distance(a: bytes, b: bytes) -> float:
    """0(동일)에서 255(정반대) 사이의 평균 절대 차이."""
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a)


def drop_duplicates(
    times: list[float], paths: list[Path], threshold: float
) -> tuple[list[float], list[Path]]:
    """직전에 남긴 캡처와 거의 같은 화면이면 버린다."""
    kept_t: list[float] = []
    kept_p: list[Path] = []
    previous: bytes | None = None
    for t, p in zip(times, paths):
        current = frame_signature(p)
        if current is not None and previous is not None:
            if signature_distance(current, previous) <= threshold:
                p.unlink(missing_ok=True)
                continue
        kept_t.append(t)
        kept_p.append(p)
        if current is not None:
            previous = current
    return kept_t, kept_p


def renumber(paths: list[Path]) -> list[Path]:
    """중복을 버린 뒤 파일 번호를 다시 매긴다."""
    staged = []
    for p in paths:
        tmp = p.with_name(p.name + ".keep")
        p.rename(tmp)
        staged.append(tmp)
    final = []
    for i, tmp in enumerate(staged, 1):
        target = tmp.with_name(f"shot-{i:04d}.jpg")
        tmp.rename(target)
        final.append(target)
    return final


# ----------------------------------------------------------------- 노트 작성

def text_between(segments: list[Segment], start: float, end: float) -> str:
    """구간에 해당하는 전사를 한 문단으로 모은다.

    문장 중심점이 구간 안에 있으면 그 구간의 것으로 본다. 그렇게 하면
    같은 문장이 이웃한 캡처에 중복으로 실리지 않는다. 다만 긴 문장
    하나가 구간 전체를 덮어 배정되는 문장이 없을 때는, 걸쳐 있는
    문장을 대신 싣는다.
    """
    owned = [s.text for s in segments if start <= (s.start + s.end) / 2 < end]
    if owned:
        return " ".join(owned).strip()
    overlapping = [s.text for s in segments if s.end > start and s.start < end]
    return " ".join(overlapping).strip()


def timestamp_link(seconds: float, vid: str | None) -> str:
    label = hhmmss(seconds)
    if not vid:
        return f"`{label}`"
    return f"[{label}](https://youtu.be/{vid}?t={int(seconds)})"


def chapter_at(chapters: list[dict], t: float) -> str | None:
    for ch in chapters:
        if ch.get("start_time", 0) <= t < ch.get("end_time", float("inf")):
            return ch.get("title")
    return None


def build_note(
    *,
    title: str,
    meta: dict,
    source: str,
    vid: str | None,
    duration: float,
    segments: list[Segment],
    shots: list[tuple[float, Path]],
    stt_label: str,
    capture_label: str,
) -> str:
    chapters = meta.get("chapters") or []
    lines: list[str] = [f"# {title}", ""]

    facts = []
    if meta.get("uploader"):
        facts.append(("채널", meta["uploader"]))
    facts.append(("길이", hhmmss(duration)))
    if meta.get("upload_date"):
        d = str(meta["upload_date"])
        facts.append(("업로드", f"{d[:4]}-{d[4:6]}-{d[6:8]}" if len(d) == 8 else d))
    if source.startswith("http"):
        facts.append(("원본", f"<{source}>"))

    lines += ["| 항목 | 내용 |", "|---|---|"]
    lines += [f"| {k} | {v} |" for k, v in facts]
    lines += ["", f"> 자동 생성 노트 · 전사: {stt_label} · 캡처: {capture_label} ({len(shots)}장)", ""]

    if chapters:
        lines += ["## 목차", ""]
        for ch in chapters:
            start = ch.get("start_time", 0)
            lines.append(f"- {timestamp_link(start, vid)} {ch.get('title', '')}".rstrip())
        lines.append("")

    lines += ["---", "", "## 화면과 함께 보는 전사", ""]

    if not shots:
        lines += ["_캡처된 화면이 없습니다._", ""]

    current_chapter = None
    for i, (t, path) in enumerate(shots):
        end = shots[i + 1][0] if i + 1 < len(shots) else duration

        chapter = chapter_at(chapters, t)
        if chapter and chapter != current_chapter:
            lines += [f"## {chapter}", ""]
            current_chapter = chapter

        lines += [f"### {timestamp_link(t, vid)}", ""]
        lines += [f"![{hhmmss(t)}]({path.parent.name}/{path.name})", ""]
        body = text_between(segments, t, end)
        lines += [body if body else "_이 구간에는 말이 없습니다._", ""]

    if segments:
        lines += ["---", "", "## 전체 전사", ""]
        for seg in segments:
            lines.append(f"**[{hhmmss(seg.start)}]** {seg.text}")
            lines.append("")

    return "\n".join(lines).rstrip() + "\n"


# --------------------------------------------------------------------- 진입점

def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="영상에서 STT 전사와 화면 캡처를 뽑아 마크다운 노트를 만든다.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    p.add_argument("source", help="유튜브 URL 또는 로컬 영상 파일")
    p.add_argument("-o", "--outdir", default="video-notes", help="결과를 저장할 폴더")

    stt = p.add_argument_group("전사")
    stt.add_argument("--model", default="small",
                     help="whisper 모델 크기 (tiny/base/small/medium/large-v3)")
    stt.add_argument("--lang", default=None, help="언어 코드 (예: ko, en). 미지정 시 자동 감지")
    stt.add_argument("--srt", type=Path, default=None, help="STT 대신 사용할 자막 파일")
    stt.add_argument("--youtube-subs", action="store_true",
                     help="STT 대신 유튜브 자막(자동 자막 포함)을 사용")
    stt.add_argument("--sub-langs", default="ko,en", help="내려받을 자막 언어 우선순위")
    stt.add_argument("--no-stt", action="store_true", help="전사를 아예 건너뛴다")

    cap = p.add_argument_group("캡처")
    cap.add_argument("--scene-threshold", type=float, default=0.20,
                     help="장면 전환 민감도 (낮을수록 많이 잡힘)")
    cap.add_argument("--interval", type=float, default=0,
                     help="0보다 크면 장면 감지 대신 이 간격(초)마다 캡처")
    cap.add_argument("--min-gap", type=float, default=8.0, help="캡처 사이 최소 간격(초)")
    cap.add_argument("--max-shots", type=int, default=60, help="최대 캡처 수 (0이면 무제한)")
    cap.add_argument("--shot-width", type=int, default=1280, help="캡처 가로 픽셀")
    cap.add_argument("--no-dedupe", action="store_true", help="비슷한 화면 제거를 끈다")
    cap.add_argument("--dedupe-threshold", type=float, default=4.0,
                     help="축소본 평균 픽셀 차이가 이 값 이하이면 같은 화면으로 본다 (0-255)")

    p.add_argument("--quality", type=int, default=720, help="내려받을 최대 세로 해상도")
    p.add_argument("--keep-video", action="store_true", help="작업이 끝나도 영상 파일을 남긴다")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    need(FFMPEG, "예: apt-get install ffmpeg 또는 brew install ffmpeg")
    need(FFPROBE, "ffmpeg 설치에 함께 들어 있습니다.")

    outdir = Path(args.outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    workdir = outdir / ".work"
    workdir.mkdir(exist_ok=True)

    is_url = args.source.startswith(("http://", "https://"))
    meta: dict = {}
    srt_path: Path | None = args.srt

    if is_url:
        need("yt-dlp", "예: pip install yt-dlp")
        print("[1/4] 메타데이터를 읽는 중…", file=sys.stderr)
        meta = fetch_metadata(args.source)
        print(f"[2/4] 영상을 내려받는 중: {meta.get('title', '')}", file=sys.stderr)
        video = download_video(args.source, workdir, args.quality,
                               args.youtube_subs, args.sub_langs)
        if args.youtube_subs and srt_path is None:
            srt_path = find_downloaded_srt(workdir, args.sub_langs)
            if srt_path is None:
                print("[warn] 유튜브 자막이 없어 STT 로 넘어갑니다.", file=sys.stderr)
    else:
        video = Path(args.source)
        if not video.exists():
            die(f"파일이 없습니다: {video}")
        print("[1/4] 로컬 영상을 사용합니다.", file=sys.stderr)

    title = meta.get("title") or video.stem
    vid = youtube_id(args.source) if is_url else None
    duration = float(meta.get("duration") or 0) or probe_duration(video)

    # ---- 전사
    print("[3/4] 전사 준비 중…", file=sys.stderr)
    segments: list[Segment] = []
    stt_label = "없음"
    if args.no_stt:
        pass
    elif srt_path is not None:
        segments = load_srt(srt_path)
        stt_label = f"자막 파일({srt_path.name})"
    else:
        audio = extract_audio(video, workdir / "audio.wav")
        segments, detected = transcribe(audio, args.model, args.lang)
        stt_label = f"whisper {args.model} ({detected})"
    if segments:
        write_srt(segments, outdir / "transcript.srt")
        (outdir / "transcript.json").write_text(
            json.dumps([s.__dict__ for s in segments], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    # ---- 캡처
    print("[4/4] 화면을 캡처하는 중…", file=sys.stderr)
    if args.interval > 0:
        times = interval_times(duration, args.interval)
        capture_label = f"{args.interval:g}초 간격"
    else:
        times = scene_times(video, args.scene_threshold)
        capture_label = f"장면 전환 감지(threshold {args.scene_threshold:g})"
    if not times or times[0] > args.min_gap:
        times.insert(0, min(1.0, duration / 2))

    times = thin_out(times, args.min_gap, args.max_shots)
    paths = grab_frames(video, times, outdir / "images", args.shot_width)
    if not args.no_dedupe and len(paths) > 1:
        times, paths = drop_duplicates(times, paths, args.dedupe_threshold)
        paths = renumber(paths)

    note = build_note(
        title=title, meta=meta, source=args.source, vid=vid, duration=duration,
        segments=segments, shots=list(zip(times, paths)),
        stt_label=stt_label, capture_label=capture_label,
    )
    note_path = outdir / f"{slugify(title)}.md"
    note_path.write_text(note, encoding="utf-8")

    if not args.keep_video:
        shutil.rmtree(workdir, ignore_errors=True)

    print(f"\n완료: {note_path}  (캡처 {len(paths)}장, 전사 {len(segments)}줄)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
