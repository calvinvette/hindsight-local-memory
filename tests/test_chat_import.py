from __future__ import annotations

import copy
import json
import os
import sqlite3
import stat
from pathlib import Path

import pytest

from hindsight_local.chat_import import (
    import_chat_export,
    import_chat_export_file,
    parse_vscode_chat_export,
)
from hindsight_local.json_bridge import handle_request
from hindsight_local.storage.sqlite_store import SQLiteMemoryStore


def make_request(n: int, assistant: str | None = None) -> dict:
    return {
        "requestId": f"request_{n}",
        "timestamp": 1_700_000_000_000 + n,
        "modelId": "test-model",
        "message": {"text": f"question {n} about marmots", "parts": []},
        "response": [
            {"value": assistant if assistant is not None else f"answer {n} "},
            {"value": "continued"},
            {"kind": "thinking", "id": "t", "value": f"private reasoning {n}"},
            {
                "kind": "toolInvocationSerialized",
                "toolId": "copilot_readFile",
                "toolCallId": f"call_{n}",
                "invocationMessage": {"value": "Reading file"},
                "pastTenseMessage": {"value": f"Read file_{n}.py"},
            },
            {"kind": "undoStop", "id": "u"},
        ],
    }


def make_export(count: int, **overrides: str) -> dict:
    return {
        "responderUsername": "GitHub Copilot",
        "requests": [make_request(i, overrides.get(str(i))) for i in range(count)],
    }


@pytest.fixture()
def store(tmp_path: Path) -> SQLiteMemoryStore:
    return SQLiteMemoryStore(tmp_path / "chat.db")


def doc_count(store: SQLiteMemoryStore) -> int:
    with store.connect() as conn:
        return conn.execute("SELECT COUNT(*) FROM documents").fetchone()[0]


def test_parser_extracts_markdown_tools_and_gates_thinking() -> None:
    turns, warnings = parse_vscode_chat_export(make_export(1))
    assert warnings == []
    assert turns[0].assistant_text == "answer 0 continued"
    assert turns[0].thinking_text == ""
    assert turns[0].tool_calls == [{"tool_id": "copilot_readFile", "summary": "Read file_0.py"}]

    with_thinking, _ = parse_vscode_chat_export(make_export(1), include_thinking=True)
    assert with_thinking[0].thinking_text == "private reasoning 0"
    no_tools, _ = parse_vscode_chat_export(make_export(1), include_tool_calls=False)
    assert no_tools[0].tool_calls == []


def test_parser_is_tolerant_and_reports_bad_requests() -> None:
    data = {"requests": [{"message": {"text": "no id"}}, "junk", make_request(1), make_request(1)]}
    turns, warnings = parse_vscode_chat_export(data)
    assert [t.request_id for t in turns] == ["request_1"]
    assert len(warnings) == 3
    with pytest.raises(ValueError):
        parse_vscode_chat_export({"nope": []})


def test_reimport_only_adds_new_turns_and_detects_revisions(store) -> None:
    first = import_chat_export(store, make_export(3))
    assert (first["new"], first["unchanged"], first["revised"]) == (3, 0, 0)
    convo = first["conversation_id"]
    assert doc_count(store) == 3

    again = import_chat_export(store, make_export(3))
    assert (again["new"], again["unchanged"], again["revised"]) == (0, 3, 0)
    assert again["conversation_id"] == convo and doc_count(store) == 3

    grown = import_chat_export(store, make_export(5))
    assert (grown["new"], grown["unchanged"]) == (2, 3)
    assert [t["status"] for t in grown["turns"]] == ["unchanged"] * 3 + ["new"] * 2

    revised = import_chat_export(store, make_export(5, **{"4": "a rewritten finale about otters "}))
    assert (revised["new"], revised["unchanged"], revised["revised"]) == (0, 4, 1)
    assert doc_count(store) == 5
    assert store.search_chunks_fts("otters")
    assert not store.search_chunks_fts("answer 4")

    older = import_chat_export(store, make_export(2))
    assert older["unchanged"] == 2 and older["missing"] == 3
    assert doc_count(store) == 5  # missing turns are reported, never deleted


def test_dry_run_previews_without_writing(store) -> None:
    result = import_chat_export(store, make_export(2), dry_run=True, preview_chars=30)
    assert result["new"] == 2 and result["dry_run"] is True
    assert result["turns"][0]["preview"].startswith("User:")
    assert doc_count(store) == 0
    with store.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM chat_turns").fetchone()[0] == 0


def test_secrets_are_redacted_before_storage(store) -> None:
    secret = "ghp_" + "a1B2c3D4e5" * 4
    export = make_export(1, **{"0": f"token is {secret} and password=hunter2hunter2"})
    result = import_chat_export(store, export)
    assert result["redactions"] >= 2
    with store.connect() as conn:
        everything = json.dumps([tuple(r) for r in conn.execute("SELECT text FROM chunks")])
        everything += "".join(r[0] for r in conn.execute("SELECT event_json FROM sync_events"))
    assert secret not in everything and "hunter2hunter2" not in everything
    assert "[REDACTED:" in everything

    raw = import_chat_export(
        SQLiteMemoryStore(store.db_path.parent / "raw.db"), export, redact=False
    )
    assert raw["redactions"] == 0


def test_conversation_identity_conflicts_and_delete(store) -> None:
    first = import_chat_export(store, make_export(2), label="one")
    with pytest.raises(ValueError, match="different existing conversation"):
        import_chat_export(store, make_export(2), conversation_id="other")

    listed = handle_request(
        {
            "id": 1,
            "method": "memory.list_chat_conversations",
            "params": {"db_path": str(store.db_path)},
        }
    )["result"]["conversations"]
    assert listed[0]["conversation_id"] == first["conversation_id"] and listed[0]["turns"] == 2

    turn_doc = store.search_chunks_fts("marmots")[0]["doc_id"]
    assert (
        "conversation"
        in handle_request(
            {
                "id": 2,
                "method": "memory.delete_document",
                "params": {"db_path": str(store.db_path), "doc_id": turn_doc},
            }
        )["error"]["message"]
    )

    deleted = handle_request(
        {
            "id": 3,
            "method": "memory.delete_chat_conversation",
            "params": {"db_path": str(store.db_path), "conversation_id": first["conversation_id"]},
        }
    )["result"]
    assert deleted["deleted"] is True
    assert doc_count(store) == 0 and not store.search_chunks_fts("marmots")
    with sqlite3.connect(store.db_path) as conn:
        assert "marmots" not in "".join(
            r[0] for r in conn.execute("SELECT event_json FROM sync_events")
        )


def test_file_import_is_restricted_to_approved_directories(store, tmp_path, monkeypatch) -> None:
    export = tmp_path / "exports" / "chat.json"
    export.parent.mkdir()
    export.write_text(json.dumps(make_export(1)))

    monkeypatch.setenv("HINDSIGHT_IMPORT_DIRS", str(export.parent))
    ok = import_chat_export_file(store, export)
    assert ok["new"] == 1 and len(ok["source_sha256"]) == 64

    monkeypatch.delenv("HINDSIGHT_IMPORT_DIRS")
    outside = Path(__file__)
    with pytest.raises(ValueError, match="approved import directory"):
        import_chat_export_file(store, outside)
    with pytest.raises(FileNotFoundError):
        import_chat_export_file(store, "/tmp/definitely-missing-export.json")


def test_bridge_import_validates_options(store, tmp_path, monkeypatch) -> None:
    export = tmp_path / "chat.json"
    export.write_text(json.dumps(make_export(1)))
    monkeypatch.setenv("HINDSIGHT_IMPORT_DIRS", str(tmp_path))
    base = {"db_path": str(store.db_path), "path": str(export)}

    bad = handle_request(
        {"id": 1, "method": "memory.import_chat_export", "params": {**base, "dry_run": "yes"}}
    )
    ok = handle_request(
        {"id": 2, "method": "memory.import_chat_export", "params": {**base, "dry_run": True}}
    )
    assert "must be a boolean" in bad["error"]["message"]
    assert ok["result"]["new"] == 1 and doc_count(store) == 0


@pytest.mark.skipif(os.name == "nt", reason="POSIX permissions")
def test_new_database_and_directory_are_private(tmp_path) -> None:
    store = SQLiteMemoryStore(tmp_path / "nested" / "private.db")
    store.init()
    assert stat.S_IMODE(store.db_path.stat().st_mode) == 0o600
    assert stat.S_IMODE(store.db_path.parent.stat().st_mode) == 0o700

    report = handle_request(
        {"id": 1, "method": "memory.config", "params": {"db_path": str(store.db_path)}}
    )["result"]["db_permissions"]
    assert report == {"mode": "0600", "private": True}

    store.db_path.chmod(0o644)
    loose = handle_request(
        {"id": 2, "method": "memory.config", "params": {"db_path": str(store.db_path)}}
    )["result"]["db_permissions"]
    assert loose["private"] is False and stat.S_IMODE(store.db_path.stat().st_mode) == 0o644


@pytest.mark.skipif(
    not Path("docs/chat-example.json").exists(), reason="local-only real export not present"
)
def test_real_export_parses() -> None:
    data = json.loads(Path("docs/chat-example.json").read_text())
    turns, warnings = parse_vscode_chat_export(copy.deepcopy(data))
    assert turns and not warnings
    assert len({t.request_id for t in turns}) == len(turns)
