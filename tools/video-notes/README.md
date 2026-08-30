# video-notes

영상 하나를 넣으면 **화면 캡처 + STT 전사**가 시각순으로 엮인 마크다운 노트를 만들어 준다.
강의나 발표처럼 슬라이드가 넘어가는 영상에서 특히 쓸모 있다.

```
영상 ──▶ yt-dlp ──▶ ffmpeg 장면 전환 감지 ──▶ 캡처 ──┐
                └─▶ 오디오 ──▶ whisper STT ──▶ 전사 ──┴──▶ notes.md
```

## 설치

```bash
# ffmpeg 는 필수
sudo apt-get install ffmpeg        # macOS: brew install ffmpeg

pip install -r requirements.txt
```

## 쓰기

```bash
# 유튜브 영상 → 노트 (STT 는 whisper small 로 자동)
python3 video_notes.py "https://www.youtube.com/watch?v=XXXXXXXXXXX" -o notes

# 한국어 강의를 더 정확하게
python3 video_notes.py "<URL>" --lang ko --model medium

# STT 를 돌리지 않고 유튜브 자막(자동 자막 포함)을 그대로 쓰기 — 제일 빠르다
python3 video_notes.py "<URL>" --youtube-subs

# 손에 있는 영상 파일과 자막으로
python3 video_notes.py lecture.mp4 --srt lecture.ko.srt
```

결과 폴더:

```
notes/
├── 강의-제목.md        ← 캡처와 전사가 엮인 노트
├── images/shot-0001.jpg …
├── transcript.srt      ← 다시 쓸 수 있게 남겨 둔 전사
└── transcript.json
```

노트의 타임스탬프는 유튜브 링크(`?t=초`)로 걸리므로, 눌러서 해당 장면으로 바로 갈 수 있다.
영상에 챕터가 있으면 목차와 소제목으로 반영된다.

## 옵션 고르기

**캡처가 너무 적을 때**는 장면 전환 문턱값을 낮춘다. ffmpeg 의 장면 점수는 **밝기 기준**이라,
배경색만 바뀌고 밝기가 비슷한 슬라이드는 기본값 `0.20` 에서 놓칠 수 있다.

```bash
python3 video_notes.py "<URL>" --scene-threshold 0.10
```

**화면 전환이 거의 없는 영상**(말하는 사람만 잡히는 영상)이라면 장면 감지 대신 일정 간격으로 자른다.

```bash
python3 video_notes.py "<URL>" --interval 60      # 60초마다 한 장
```

**캡처가 너무 많을 때**는 `--min-gap`(캡처 사이 최소 간격)과 `--max-shots`(총 개수 상한)로 조인다.

| 옵션 | 기본값 | 하는 일 |
|---|---|---|
| `--model` | `small` | whisper 모델 크기. `medium` 이상은 느리지만 정확하다 |
| `--lang` | 자동 감지 | `ko`, `en` 처럼 지정하면 오인식이 줄어든다 |
| `--scene-threshold` | `0.20` | 낮출수록 장면 전환을 많이 잡는다 |
| `--interval` | `0` | 0보다 크면 장면 감지 대신 이 간격(초)으로 캡처 |
| `--min-gap` | `8` | 캡처 사이 최소 간격(초) |
| `--max-shots` | `60` | 캡처 수 상한. `0` 이면 무제한 |
| `--shot-width` | `1280` | 캡처 가로 픽셀 |
| `--dedupe-threshold` | `4.0` | 축소본 평균 픽셀 차이가 이 값 이하면 같은 화면으로 보고 버린다 |
| `--quality` | `720` | 내려받을 최대 세로 해상도 |
| `--keep-video` | 꺼짐 | 작업이 끝나도 내려받은 영상을 남긴다 |

## 중복 캡처를 거르는 방법

같은 슬라이드가 여러 번 잡히면 노트가 지저분해진다. 그래서 각 캡처를 32x32 RGB 로 줄여
직전 캡처와 **평균 픽셀 차이**를 재고, 차이가 `--dedupe-threshold` 이하이면 버린다.

흔히 쓰는 dHash 같은 그래디언트 해시를 쓰지 않은 이유가 있다. 그래디언트 해시는 밝기 변화에
둔감해서, 글자 배치가 비슷하고 배경색만 다른 슬라이드를 같은 화면으로 판정해 버린다.
축소본을 그대로 비교하면 구조와 색이 함께 반영된다.

## 테스트

```bash
cd tools/video-notes && python3 -m unittest discover -v
```

ffmpeg 가 없으면 축소본 비교 테스트는 건너뛰고 나머지만 돌아간다.
