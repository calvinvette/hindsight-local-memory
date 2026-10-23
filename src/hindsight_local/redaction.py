from __future__ import annotations

import re
from typing import Callable

# Defense in depth only: pattern redaction cannot guarantee that secrets are removed.
_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "private-key",
        re.compile(
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----", re.DOTALL
        ),
    ),
    ("aws-key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    (
        "github-token",
        re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b"),
    ),
    ("slack-token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("api-key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")),
    ("bearer", re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{16,}")),
)
_ASSIGNMENT = re.compile(
    r"(?i)\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)"
    r"[A-Za-z0-9_.-]*)(\s*[:=]\s*)([\"']?)([^\s\"',;]{8,})"
)

Redactor = Callable[[str], tuple[str, int]]


def redact_secrets(text: str) -> tuple[str, int]:
    """Return text with common secret shapes replaced, and the number of replacements."""
    count = 0
    for kind, pattern in _PATTERNS:
        text, n = pattern.subn(f"[REDACTED:{kind}]", text)
        count += n

    def _assignment(match: re.Match[str]) -> str:
        if match.group(4).startswith("[REDACTED:"):
            return match.group(0)
        return f"{match.group(1)}{match.group(2)}{match.group(3)}[REDACTED:secret]"

    text, n = _ASSIGNMENT.subn(_assignment, text)
    return text, count + n
