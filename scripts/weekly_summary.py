import os
import sys
import datetime
import requests
import anthropic

GITHUB_TOKEN = os.environ["GH_PAT"]
GITHUB_USER = os.environ["GITHUB_USER"]
README_PATH = "README.md"
START_MARKER = "<!--WEEKLY:START-->"
END_MARKER = "<!--WEEKLY:END-->"


def fetch_recent_commits():
    since = (datetime.datetime.utcnow() - datetime.timedelta(days=7)).strftime("%Y-%m-%d")
    query = f"author:{GITHUB_USER} author-date:>{since}"
    resp = requests.get(
        "https://api.github.com/search/commits",
        headers={
            "Authorization": f"Bearer {GITHUB_TOKEN}",
            "Accept": "application/vnd.github.cloak-preview+json",
        },
        params={"q": query, "sort": "author-date", "order": "desc", "per_page": 100},
        timeout=30,
    )
    resp.raise_for_status()
    items = resp.json().get("items", [])
    lines = []
    for item in items:
        repo = item["repository"]["full_name"]
        message = item["commit"]["message"].splitlines()[0]
        lines.append(f"- [{repo}] {message}")
    return lines


def summarize(commit_lines):
    if not commit_lines:
        return "이번 주는 커밋 기록이 없습니다."

    commits_text = "\n".join(commit_lines[:200])
    client = anthropic.Anthropic()
    response = client.messages.create(
        model="claude-opus-4-8",
        max_tokens=1024,
        thinking={"type": "adaptive"},
        output_config={"effort": "medium"},
        system=(
            "너는 개발자의 GitHub 커밋 로그를 보고 한 주간의 개발 활동을 "
            "한국어로 간결하게 요약하는 도우미야. 3~6개의 불릿 포인트로, "
            "레포지토리/기능 단위로 묶어서 요약해. 커밋 해시나 파일 경로 같은 "
            "세부 구현은 언급하지 말고 '무엇을 했는지'에 집중해."
        ),
        messages=[{"role": "user", "content": commits_text}],
    )
    return next(b.text for b in response.content if b.type == "text").strip()


def update_readme(summary_text):
    with open(README_PATH, "r", encoding="utf-8") as f:
        content = f.read()

    today = datetime.date.today().isoformat()
    block = (
        f"{START_MARKER}\n"
        f"### 📅 이번 주 하고 있는 일 (업데이트: {today})\n\n"
        f"{summary_text}\n"
        f"{END_MARKER}"
    )

    if START_MARKER in content and END_MARKER in content:
        pre = content.split(START_MARKER)[0]
        post = content.split(END_MARKER)[1]
        new_content = pre + block + post
    else:
        new_content = content.rstrip() + "\n\n" + block + "\n"

    with open(README_PATH, "w", encoding="utf-8") as f:
        f.write(new_content)


def main():
    commit_lines = fetch_recent_commits()
    summary_text = summarize(commit_lines)
    update_readme(summary_text)


if __name__ == "__main__":
    main()
