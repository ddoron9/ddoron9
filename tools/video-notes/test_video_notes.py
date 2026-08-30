"""video_notes 의 순수 함수와 ffmpeg 연동을 확인한다.

    python3 -m unittest discover tools/video-notes
"""

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import video_notes as vn


class TestTimeFormatting(unittest.TestCase):
    def test_under_an_hour_omits_hours(self):
        self.assertEqual(vn.hhmmss(0), "00:00")
        self.assertEqual(vn.hhmmss(9.9), "00:09")
        self.assertEqual(vn.hhmmss(75), "01:15")

    def test_hours_appear_when_needed(self):
        self.assertEqual(vn.hhmmss(3600), "1:00:00")
        self.assertEqual(vn.hhmmss(3725), "1:02:05")


class TestYoutubeId(unittest.TestCase):
    def test_recognises_common_url_shapes(self):
        cases = [
            "https://www.youtube.com/watch?v=Jo-LC_QRomQ",
            "https://www.youtube.com/watch?v=Jo-LC_QRomQ&list=PLFH&index=2",
            "https://youtu.be/Jo-LC_QRomQ",
            "https://www.youtube.com/embed/Jo-LC_QRomQ",
            "https://www.youtube.com/shorts/Jo-LC_QRomQ",
        ]
        for url in cases:
            with self.subTest(url=url):
                self.assertEqual(vn.youtube_id(url), "Jo-LC_QRomQ")

    def test_returns_none_for_non_youtube(self):
        self.assertIsNone(vn.youtube_id("lecture.mp4"))
        self.assertIsNone(vn.youtube_id("https://example.com/video"))


class TestSlugify(unittest.TestCase):
    def test_keeps_hangul_and_drops_punctuation(self):
        self.assertEqual(vn.slugify("파이썬 강의 #3: 데코레이터!"), "파이썬-강의-3-데코레이터")

    def test_falls_back_when_nothing_survives(self):
        self.assertEqual(vn.slugify("!!!"), "video")

    def test_respects_limit(self):
        self.assertLessEqual(len(vn.slugify("a" * 200)), 60)


class TestLoadSrt(unittest.TestCase):
    def _write(self, text: str) -> Path:
        path = Path(self.tmp.name) / "subs.srt"
        path.write_text(text, encoding="utf-8")
        return path

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def test_parses_basic_srt(self):
        segments = vn.load_srt(self._write(
            "1\n00:00:01,500 --> 00:00:04,000\n첫 문장\n\n"
            "2\n00:00:05,000 --> 00:00:07,250\n둘째 문장\n"
        ))
        self.assertEqual(len(segments), 2)
        self.assertAlmostEqual(segments[0].start, 1.5)
        self.assertAlmostEqual(segments[0].end, 4.0)
        self.assertEqual(segments[0].text, "첫 문장")
        self.assertAlmostEqual(segments[1].end, 7.25)

    def test_parses_vtt_style_dots_and_strips_tags(self):
        segments = vn.load_srt(self._write(
            "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<c.colorE5E5E5>태그</c> 제거\n"
        ))
        self.assertEqual(len(segments), 1)
        self.assertEqual(segments[0].text, "태그 제거")

    def test_collapses_repeated_auto_caption_lines(self):
        segments = vn.load_srt(self._write(
            "1\n00:00:01,000 --> 00:00:02,000\n같은 줄\n\n"
            "2\n00:00:02,000 --> 00:00:03,000\n같은 줄\n\n"
            "3\n00:00:03,000 --> 00:00:04,000\n다른 줄\n"
        ))
        self.assertEqual([s.text for s in segments], ["같은 줄", "다른 줄"])
        self.assertAlmostEqual(segments[0].end, 3.0, msg="합쳐진 구간의 끝이 늘어나야 한다")

    def test_multi_line_cue_joins(self):
        segments = vn.load_srt(self._write(
            "1\n00:00:01,000 --> 00:00:02,000\n앞줄\n뒷줄\n"
        ))
        self.assertEqual(segments[0].text, "앞줄 뒷줄")


class TestTextBetween(unittest.TestCase):
    def setUp(self):
        self.segments = [
            vn.Segment(0.0, 9.0, "첫째"),
            vn.Segment(10.0, 19.0, "둘째"),
            vn.Segment(20.0, 29.0, "셋째"),
        ]

    def test_assigns_each_sentence_once(self):
        self.assertEqual(vn.text_between(self.segments, 0, 10), "첫째")
        self.assertEqual(vn.text_between(self.segments, 10, 20), "둘째")

    def test_joins_several_sentences_in_one_window(self):
        self.assertEqual(vn.text_between(self.segments, 0, 20), "첫째 둘째")

    def test_falls_back_to_overlap_when_window_owns_nothing(self):
        long_one = [vn.Segment(0.0, 60.0, "긴 문장")]
        self.assertEqual(vn.text_between(long_one, 40, 50), "긴 문장")

    def test_empty_when_silent(self):
        self.assertEqual(vn.text_between(self.segments, 40, 50), "")


class TestThinOut(unittest.TestCase):
    def test_enforces_minimum_gap(self):
        self.assertEqual(vn.thin_out([0, 1, 2, 10, 11, 20], 5, 0), [0, 10, 20])

    def test_sorts_before_thinning(self):
        self.assertEqual(vn.thin_out([20, 0, 10], 5, 0), [0, 10, 20])

    def test_caps_at_limit_while_spanning_range(self):
        result = vn.thin_out([float(i) for i in range(0, 100, 10)], 1, 3)
        self.assertEqual(len(result), 3)
        self.assertEqual(result[0], 0.0)

    def test_limit_zero_means_unlimited(self):
        self.assertEqual(len(vn.thin_out([float(i) for i in range(50)], 1, 0)), 50)


class TestIntervalTimes(unittest.TestCase):
    def test_starts_mid_interval_and_stays_inside(self):
        times = vn.interval_times(60, 20)
        self.assertEqual(times, [10.0, 30.0, 50.0])

    def test_empty_when_interval_exceeds_duration(self):
        self.assertEqual(vn.interval_times(5, 20), [])


class TestTimestampLink(unittest.TestCase):
    def test_links_to_youtube_when_id_known(self):
        self.assertEqual(
            vn.timestamp_link(83, "Jo-LC_QRomQ"),
            "[01:23](https://youtu.be/Jo-LC_QRomQ?t=83)",
        )

    def test_plain_code_span_for_local_files(self):
        self.assertEqual(vn.timestamp_link(83, None), "`01:23`")


class TestChapterAt(unittest.TestCase):
    def setUp(self):
        self.chapters = [
            {"start_time": 0, "end_time": 60, "title": "도입"},
            {"start_time": 60, "end_time": 120, "title": "본론"},
        ]

    def test_finds_containing_chapter(self):
        self.assertEqual(vn.chapter_at(self.chapters, 0), "도입")
        self.assertEqual(vn.chapter_at(self.chapters, 59.9), "도입")
        self.assertEqual(vn.chapter_at(self.chapters, 60), "본론")

    def test_none_outside_and_when_absent(self):
        self.assertIsNone(vn.chapter_at(self.chapters, 999))
        self.assertIsNone(vn.chapter_at([], 10))


class TestWriteSrt(unittest.TestCase):
    def test_round_trips_through_load_srt(self):
        original = [vn.Segment(1.5, 4.25, "첫 문장"), vn.Segment(5.0, 7.0, "둘째 문장")]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "out.srt"
            vn.write_srt(original, path)
            restored = vn.load_srt(path)
        self.assertEqual([s.text for s in restored], [s.text for s in original])
        for before, after in zip(original, restored):
            self.assertAlmostEqual(before.start, after.start, places=2)
            self.assertAlmostEqual(before.end, after.end, places=2)


class TestBuildNote(unittest.TestCase):
    def _note(self, **overrides):
        kwargs = dict(
            title="테스트 강의",
            meta={"uploader": "채널명", "upload_date": "20240501"},
            source="https://www.youtube.com/watch?v=Jo-LC_QRomQ",
            vid="Jo-LC_QRomQ",
            duration=60.0,
            segments=[vn.Segment(0, 9, "첫째"), vn.Segment(30, 39, "둘째")],
            shots=[(1.0, Path("images/shot-0001.jpg")), (30.0, Path("images/shot-0002.jpg"))],
            stt_label="whisper small (ko)",
            capture_label="장면 전환 감지",
        )
        kwargs.update(overrides)
        return vn.build_note(**kwargs)

    def test_includes_heading_metadata_and_images(self):
        note = self._note()
        self.assertIn("# 테스트 강의", note)
        self.assertIn("| 채널 | 채널명 |", note)
        self.assertIn("| 업로드 | 2024-05-01 |", note)
        self.assertIn("![00:01](images/shot-0001.jpg)", note)
        self.assertIn("## 전체 전사", note)

    def test_deep_links_use_video_id(self):
        self.assertIn("https://youtu.be/Jo-LC_QRomQ?t=30", self._note())

    def test_renders_chapters_when_present(self):
        note = self._note(meta={"chapters": [
            {"start_time": 0, "end_time": 30, "title": "도입"},
            {"start_time": 30, "end_time": 60, "title": "본론"},
        ]})
        self.assertIn("## 목차", note)
        self.assertIn("## 도입", note)
        self.assertIn("## 본론", note)

    def test_marks_silent_windows(self):
        note = self._note(segments=[])
        self.assertIn("이 구간에는 말이 없습니다", note)

    def test_survives_having_no_shots(self):
        self.assertIn("캡처된 화면이 없습니다", self._note(shots=[]))


@unittest.skipIf(shutil.which("ffmpeg") is None, "ffmpeg 없음")
class TestFrameSignature(unittest.TestCase):
    """축소본 비교가 색 변화를 실제로 잡아내는지 확인한다."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def _solid(self, colour: str) -> Path:
        path = Path(self.tmp.name) / f"{colour}.jpg"
        subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
             "-f", "lavfi", "-i", f"color=c={colour}:s=160x90:d=1",
             "-frames:v", "1", str(path)],
            check=True,
        )
        return path

    def test_identical_frames_are_near_zero(self):
        a, b = self._solid("navy"), self._solid("navy")
        self.assertLessEqual(vn.signature_distance(vn.frame_signature(a), vn.frame_signature(b)), 1.0)

    def test_different_colours_are_far_apart(self):
        navy, maroon = self._solid("navy"), self._solid("maroon")
        distance = vn.signature_distance(vn.frame_signature(navy), vn.frame_signature(maroon))
        self.assertGreater(distance, 10.0, "밝기가 비슷해도 색이 다르면 구분되어야 한다")

    def test_returns_none_for_unreadable_file(self):
        broken = Path(self.tmp.name) / "broken.jpg"
        broken.write_bytes(b"not an image")
        self.assertIsNone(vn.frame_signature(broken))


if __name__ == "__main__":
    unittest.main()
