from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from hindsight_local.ids import hash_id
from hindsight_local.models import utc_now_iso
from hindsight_local.redaction import redact_secrets
from hindsight_local.storage.sqlite_store import SQLiteMemoryStore
from hindsight_local.sync.events import MemoryEvent

ADAPTER = "vscode-chat-export.v1"
MAX_EXPORT_BYTES = 64 * 1024 * 1024
MAX_TURN_CHARS = 100_000
_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,200}$")
_SQL_BATCH = 500


@dataclass
class ParsedTurn:
    request_id: str
    index: int
    timestamp: int | None
    model_id: str | None
    user_text: str
    assistant_text: str
    thinking_text: str
    tool_calls: list[dict[str, str]] = field(default_factory=list)


def _markdown_text(value: Any) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, dict) and isinstance(value.get("value"), str):
        return value["value"]
    return ""


def parse_vscode_chat_export(
    data: Any, include_thinking: bool = False, include_tool_calls: bool = True
) -> tuple[list[ParsedTurn], list[str]]:
    """Adapter for the JSON written by VS Code's "Chat: Export Chat..." command."""
    if not isinstance(data, dict) or not isinstance(data.get("requests"), list):
        raise ValueError("not a VS Code chat export: missing 'requests' array")
    turns: list[ParsedTurn] = []
    warnings: list[str] = []
    seen: set[str] = set()
    for position, request in enumerate(data["requests"]):
        if not isinstance(request, dict):
            warnings.append(f"request {position} skipped: not an object")
            continue
        request_id = request.get("requestId")
        if not isinstance(request_id, str) or not request_id or len(request_id) > 200:
            warnings.append(f"request {position} skipped: missing or invalid requestId")
            continue
        if request_id in seen:
            warnings.append(f"request {position} skipped: duplicate requestId")
            continue
        seen.add(request_id)

        message = request.get("message")
        user_text = message.get("text", "") if isinstance(message, dict) else ""
        assistant: list[str] = []
        thinking: list[str] = []
        tools: dict[str, dict[str, str]] = {}
        parts = request.get("response")
        for part in parts if isinstance(parts, list) else []:
            if not isinstance(part, dict):
                continue
            kind = part.get("kind")
            if kind is None and isinstance(part.get("value"), str):
                assistant.append(part["value"])
            elif kind == "thinking" and include_thinking:
                value = part.get("value")
                pieces = value if isinstance(value, list) else [value]
                thinking.extend(p for p in pieces if isinstance(p, str))
            elif kind == "toolInvocationSerialized" and include_tool_calls:
                tool_id = part.get("toolId")
                if not isinstance(tool_id, str) or not tool_id:
                    continue
                call_id = part.get("toolCallId")
                key = call_id if isinstance(call_id, str) and call_id else f"{tool_id}#{len(tools)}"
                summary = _markdown_text(part.get("pastTenseMessage")) or _markdown_text(
                    part.get("invocationMessage")
                )
                previous = tools.get(key)
                tools[key] = {
                    "tool_id": tool_id,
                    "summary": " ".join(summary.split()) or (previous or {}).get("summary", ""),
                }
        timestamp = request.get("timestamp")
        model_id = request.get("modelId")
        turns.append(
            ParsedTurn(
                request_id=request_id,
                index=len(turns),
                timestamp=timestamp if type(timestamp) is int else None,
                model_id=model_id if isinstance(model_id, str) else None,
                user_text=user_text.strip() if isinstance(user_text, str) else "",
                assistant_text="".join(assistant).strip(),
                thinking_text="\n".join(thinking).strip(),
                tool_calls=list(tools.values()),
            )
        )
    return turns, warnings


def render_turn(turn: ParsedTurn) -> str:
    sections = [f"User:\n{turn.user_text or '(empty)'}"]
    if turn.assistant_text:
        sections.append(f"Assistant:\n{turn.assistant_text}")
    if turn.thinking_text:
        sections.append(f"Reasoning:\n{turn.thinking_text}")
    if turn.tool_calls:
        lines = [
            f"- {call['tool_id']}: {call['summary']}" if call["summary"] else f"- {call['tool_id']}"
            for call in turn.tool_calls
        ]
        sections.append("Tool calls:\n" + "\n".join(lines))
    return "\n\n".join(sections)


def import_roots() -> list[Path]:
    roots = {Path(tempfile.gettempdir()).resolve()}
    if os.name != "nt":
        roots.add(Path("/tmp").resolve())
    for part in os.environ.get("HINDSIGHT_IMPORT_DIRS", "").split(os.pathsep):
        if part.strip():
            roots.add(Path(part).expanduser().resolve())
    return sorted(roots)


def resolve_export_path(path: str | Path) -> Path:
    """Only files inside an approved directory (temp dir, or HINDSIGHT_IMPORT_DIRS) are read."""
    resolved = Path(path).expanduser().resolve(strict=True)
    if not resolved.is_file():
        raise ValueError("export path must be a regular file")
    if not any(resolved.is_relative_to(root) for root in import_roots()):
        raise ValueError(
            "export path must be inside an approved import directory "
            "(the system temp directory or HINDSIGHT_IMPORT_DIRS)"
        )
    if resolved.suffix.lower() != ".json":
        raise ValueError("export file must have a .json extension")
    if resolved.stat().st_size > MAX_EXPORT_BYTES:
        raise ValueError(f"export file exceeds the {MAX_EXPORT_BYTES} byte limit")
    return resolved


def _batches(items: list[str]) -> Iterable[list[str]]:
    for start in range(0, len(items), _SQL_BATCH):
        yield items[start : start + _SQL_BATCH]


def import_chat_export_file(store: SQLiteMemoryStore, path: str | Path, **options: Any) -> dict:
    resolved = resolve_export_path(path)
    raw = resolved.read_bytes()
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"export is not valid JSON: {exc}") from exc
    return import_chat_export(store, data, source_sha256=hashlib.sha256(raw).hexdigest(), **options)


def import_chat_export(
    store: SQLiteMemoryStore,
    data: Any,
    *,
    source_sha256: str = "",
    conversation_id: str | None = None,
    label: str | None = None,
    dry_run: bool = False,
    include_thinking: bool = False,
    include_tool_calls: bool = True,
    redact: bool = True,
    preview_chars: int = 0,
    max_turn_chars: int = MAX_TURN_CHARS,
) -> dict[str, Any]:
    if conversation_id is not None and not _ID_PATTERN.match(conversation_id):
        raise ValueError("conversation_id must be 1-200 characters of letters, digits, . _ : -")
    if label is not None and (not isinstance(label, str) or len(label) > 500):
        raise ValueError("label must be a string of at most 500 characters")
    if type(preview_chars) is not int or not 0 <= preview_chars <= 2000:
        raise ValueError("preview_chars must be an integer between 0 and 2000")
    if type(max_turn_chars) is not int or not 1000 <= max_turn_chars <= MAX_TURN_CHARS:
        raise ValueError(f"max_turn_chars must be between 1000 and {MAX_TURN_CHARS}")

    turns, warnings = parse_vscode_chat_export(data, include_thinking, include_tool_calls)
    prepared: list[dict[str, Any]] = []
    total_redactions = 0
    for turn in turns:
        text = render_turn(turn)
        redactions = 0
        if redact:
            text, redactions = redact_secrets(text)
        truncated = len(text) > max_turn_chars
        if truncated:
            text = text[:max_turn_chars]
        total_redactions += redactions
        prepared.append(
            {
                "turn": turn,
                "text": text,
                "hash": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                "redactions": redactions,
                "truncated": truncated,
            }
        )

    store.init()
    result: dict[str, Any] = {
        "adapter": ADAPTER,
        "dry_run": dry_run,
        "source_sha256": source_sha256,
        "turns_total": len(prepared),
        "warnings": warnings,
        "redactions": total_redactions,
    }
    with store.connect() as conn:
        existing: dict[str, Any] = {}
        request_ids = [item["turn"].request_id for item in prepared]
        for batch in _batches(request_ids):
            marks = ",".join("?" for _ in batch)
            for row in conn.execute(
                f"SELECT request_id, conversation_id, content_hash, doc_id FROM chat_turns "
                f"WHERE request_id IN ({marks})",
                batch,
            ):
                existing[row["request_id"]] = row

        known = {row["conversation_id"] for row in existing.values()}
        if conversation_id is not None and known - {conversation_id}:
            raise ValueError("export overlaps a different existing conversation")
        if conversation_id is None:
            if len(known) > 1:
                raise ValueError("export overlaps multiple conversations; pass conversation_id")
            if known:
                conversation_id = next(iter(known))
            elif prepared:
                first = prepared[0]["turn"].request_id
                conversation_id = "chat_" + hashlib.sha256(first.encode("utf-8")).hexdigest()[:24]
        result["conversation_id"] = conversation_id

        stored_ids: set[str] = set()
        if conversation_id is not None:
            stored_ids = {
                row["request_id"]
                for row in conn.execute(
                    "SELECT request_id FROM chat_turns WHERE conversation_id = ?",
                    (conversation_id,),
                )
            }
        counts = {"new": 0, "unchanged": 0, "revised": 0}
        report: list[dict[str, Any]] = []
        for item in prepared:
            turn = item["turn"]
            row = existing.get(turn.request_id)
            if row is None:
                status = "new"
            elif row["content_hash"] == item["hash"]:
                status = "unchanged"
            else:
                status = "revised"
            counts[status] += 1
            item["status"] = status
            entry: dict[str, Any] = {
                "request_id": turn.request_id,
                "index": turn.index,
                "status": status,
                "redactions": item["redactions"],
                "truncated": item["truncated"],
            }
            if preview_chars and status != "unchanged":
                entry["preview"] = item["text"][:preview_chars]
            report.append(entry)
        missing = sorted(stored_ids - set(request_ids))
        result.update(counts)
        result["missing"] = len(missing)
        result["missing_request_ids"] = missing[:100]
        result["turns"] = report

        if dry_run or conversation_id is None:
            return result

        now = utc_now_iso()
        conn.execute(
            "INSERT OR IGNORE INTO chat_conversations(conversation_id, label, adapter, created_at) "
            "VALUES (?, ?, ?, ?)",
            (conversation_id, label, ADAPTER, now),
        )
        if label is not None:
            conn.execute(
                "UPDATE chat_conversations SET label = ? WHERE conversation_id = ?",
                (label, conversation_id),
            )
        for item in prepared:
            if item["status"] == "unchanged":
                continue
            turn = item["turn"]
            if item["status"] == "revised":
                store._scrub(conn, [], [existing[turn.request_id]["doc_id"]])
            doc = store._ingest_text_in_connection(
                conn,
                item["text"],
                source_uri=f"vscode-chat://{conversation_id}/{turn.request_id}",
                title=f"Chat turn {turn.index + 1}",
            )
            conn.execute(
                """
                INSERT INTO chat_turns(request_id, conversation_id, turn_index, occurred_at,
                                       content_hash, doc_id, truncated, imported_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(request_id) DO UPDATE SET
                  turn_index = excluded.turn_index, occurred_at = excluded.occurred_at,
                  content_hash = excluded.content_hash, doc_id = excluded.doc_id,
                  truncated = excluded.truncated, imported_at = excluded.imported_at
                """,
                (
                    turn.request_id,
                    conversation_id,
                    turn.index,
                    turn.timestamp,
                    item["hash"],
                    doc.doc_id,
                    int(item["truncated"]),
                    now,
                ),
            )
            edge_id = hash_id(
                "edge", {"s": doc.doc_id, "r": "part_of_conversation", "t": conversation_id}
            )
            inserted = conn.execute(
                "INSERT OR IGNORE INTO graph_edges VALUES (?, ?, ?, ?, ?, ?)",
                (edge_id, doc.doc_id, "part_of_conversation", conversation_id, now, "{}"),
            ).rowcount
            if inserted:
                store._append_event(
                    conn,
                    MemoryEvent.create(
                        "link",
                        edge_id,
                        {
                            "edge_id": edge_id,
                            "source_id": doc.doc_id,
                            "relation": "part_of_conversation",
                            "target_id": conversation_id,
                        },
                    ),
                )
        import_id = hash_id("imp", {"c": conversation_id, "h": source_sha256, "t": now})
        conn.execute(
            "INSERT INTO chat_imports(import_id, conversation_id, adapter, source_sha256, "
            "imported_at, new_count, unchanged_count, revised_count, missing_count) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                import_id,
                conversation_id,
                ADAPTER,
                source_sha256,
                now,
                counts["new"],
                counts["unchanged"],
                counts["revised"],
                len(missing),
            ),
        )
        store._append_event(
            conn,
            MemoryEvent.create(
                "import_chat",
                import_id,
                {"conversation_id": conversation_id, "adapter": ADAPTER, **counts},
            ),
        )
        result["import_id"] = import_id
    return result


def list_chat_conversations(store: SQLiteMemoryStore, limit: int = 50) -> list[dict[str, Any]]:
    if type(limit) is not int or not 1 <= limit <= 100:
        raise ValueError("limit must be an integer between 1 and 100")
    store.init()
    with store.connect() as conn:
        rows = conn.execute(
            """
            SELECT c.conversation_id, c.label, c.adapter, c.created_at,
                   COUNT(t.request_id) AS turns, MAX(t.imported_at) AS last_imported_at
            FROM chat_conversations c LEFT JOIN chat_turns t USING (conversation_id)
            GROUP BY c.conversation_id
            ORDER BY last_imported_at DESC, c.conversation_id
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]


def delete_chat_conversation(
    store: SQLiteMemoryStore, conversation_id: str, reason: str | None = None
) -> dict[str, Any]:
    if not isinstance(conversation_id, str) or not _ID_PATTERN.match(conversation_id):
        raise ValueError("conversation_id must be 1-200 characters of letters, digits, . _ : -")
    store.init()
    with store.connect() as conn:
        if (
            conn.execute(
                "SELECT 1 FROM chat_conversations WHERE conversation_id = ?", (conversation_id,)
            ).fetchone()
            is None
        ):
            return {"deleted": False, "object_id": conversation_id}
        doc_ids = [
            row["doc_id"]
            for row in conn.execute(
                "SELECT doc_id FROM chat_turns WHERE conversation_id = ?", (conversation_id,)
            )
        ]
        conn.execute("DELETE FROM chat_turns WHERE conversation_id = ?", (conversation_id,))
        conn.execute("DELETE FROM chat_imports WHERE conversation_id = ?", (conversation_id,))
        conn.execute("DELETE FROM chat_conversations WHERE conversation_id = ?", (conversation_id,))
        removed = store._scrub(conn, [conversation_id], doc_ids)
        store._record_forget(conn, conversation_id, "chat_conversation", reason)
    return {"deleted": True, "object_id": conversation_id, "removed": removed}
