"""Run from the repository root. A failed gate always fails CI."""
import concurrent.futures
import json
import os
from pathlib import Path
import re
import subprocess
import sys

PLAN = {
    "review": [],
    "validation": [
        "npm run lint",
        "node validate-system-paths-coverage.mjs",
        "node test-all.mjs --only update-manifest.test.mjs",
        "node --test tests/workflow-action-pins.test.mjs tests/lapsed-status.test.mjs"
    ],
    "security": [
        "npm audit --prefix web --audit-level=high"
    ]
}


def git(*args):
    return subprocess.check_output(["git", *args])


def review():
    base = os.environ.get("HARNESS_BASE", "HEAD")
    git("diff", "--check", base)
    paths = git("diff", "--name-only", "-z", "--diff-filter=ACMR", base).split(b"\0")
    for raw in filter(None, paths):
        path = Path(os.fsdecode(raw))
        if path.name in {".env", ".env.local", ".env.production"} or path.suffix in {".key", ".p12"}:
            raise ValueError(f"restricted file: {path}")
    patch = git("diff", "-U0", base)
    if re.search(rb"^\+.*(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{36,})", patch, re.M):
        raise ValueError("possible credential in added lines")
    for workflow in Path(".github/workflows").glob("*.yml"):
        for action in re.findall(r"^\s*-?\s*uses:\s*([^\s#]+)", workflow.read_text(), re.M):
            if not action.startswith("./") and not re.search(r"@[a-f0-9]{40}$", action):
                raise ValueError(f"unpinned action in {workflow}")


def worker(role):
    try:
        if role == "review":
            review()
        for command in PLAN[role]:
            subprocess.run(command.split(), check=True, timeout=900)
        return role, "pass"
    except Exception as error:
        return role, str(error)


def cycle():
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        report = dict(pool.map(worker, PLAN))
    print(json.dumps(report, ensure_ascii=False), flush=True)
    return all(status == "pass" for status in report.values())


if __name__ == "__main__":
    if not cycle():
        if sys.argv[1:] != ["--repair"] or os.getenv("CI"):
            sys.exit(1)
        # Opt-in local repair is limited to installed dependencies.
        if not Path("package-lock.json").is_file():
            sys.exit(1)
        subprocess.run(["npm", "ci", "--ignore-scripts"], check=True)
        sys.exit(0 if cycle() else 1)
