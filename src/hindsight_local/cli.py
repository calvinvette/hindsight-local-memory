from __future__ import annotations

import argparse
import json

from hindsight_local.agent.memory_agent import HindsightMemoryAgent
from hindsight_local import json_bridge
from hindsight_local.chat_import import import_chat_export_file
from hindsight_local.paths import resolve_memory_location
from hindsight_local.storage.sqlite_store import SQLiteMemoryStore
from hindsight_local.sync.bundles import export_sync_bundle, import_sync_bundle


def get_db_path(cli_db: str | None = None) -> str:
    """Get database path with precedence: CLI arg > ENV var > scope defaults."""
    return str(resolve_memory_location(db_path=cli_db).db_path)


def main() -> None:
    parser = argparse.ArgumentParser(prog="agent-mem")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init")
    p_init.add_argument("--db", default=None)

    p_ingest = sub.add_parser("ingest")
    p_ingest.add_argument("--db", default=None)
    p_ingest.add_argument("--text", required=True)
    p_ingest.add_argument("--source-uri", default="cli:text")
    p_ingest.add_argument("--title")

    p_search = sub.add_parser("search")
    p_search.add_argument("--db", default=None)
    p_search.add_argument("--query", required=True)
    p_search.add_argument("--limit", type=int, default=5)

    p_export = sub.add_parser("export-sync")
    p_export.add_argument("--db", default=None)
    p_export.add_argument("--out", required=True)

    p_import = sub.add_parser("import-sync")
    p_import.add_argument("--db", default=None)
    p_import.add_argument("--infile", required=True)

    sub.add_parser(
        "bridge",
        help="Serve the versioned line-delimited JSON API for local integrations (non-MCP).",
    )

    p_chat = sub.add_parser(
        "import-chat",
        help="Ingest a VS Code 'Chat: Export Chat...' JSON file, adding only new or changed turns.",
    )
    p_chat.add_argument("--db", default=None)
    p_chat.add_argument("--file", required=True)
    p_chat.add_argument("--conversation-id", default=None)
    p_chat.add_argument("--label", default=None)
    p_chat.add_argument("--dry-run", action="store_true")
    p_chat.add_argument("--include-thinking", action="store_true")
    p_chat.add_argument("--no-tool-calls", action="store_true")
    p_chat.add_argument("--no-redact", action="store_true")

    args = parser.parse_args()

    if args.cmd == "bridge":
        json_bridge.main()
    elif args.cmd == "import-chat":
        summary = import_chat_export_file(
            SQLiteMemoryStore(get_db_path(args.db)),
            args.file,
            conversation_id=args.conversation_id,
            label=args.label,
            dry_run=args.dry_run,
            include_thinking=args.include_thinking,
            include_tool_calls=not args.no_tool_calls,
            redact=not args.no_redact,
        )
        summary.pop("turns", None)
        print(json.dumps(summary, indent=2))
    elif args.cmd == "init":
        db_path = get_db_path(args.db)
        SQLiteMemoryStore(db_path).init()
        print(json.dumps({"ok": True, "db": db_path}))
    elif args.cmd == "ingest":
        db_path = get_db_path(args.db)
        agent = HindsightMemoryAgent(db_path)
        print(json.dumps(agent.remember(args.text, args.source_uri, args.title), indent=2))
    elif args.cmd == "search":
        db_path = get_db_path(args.db)
        agent = HindsightMemoryAgent(db_path)
        print(json.dumps(agent.recall(args.query, args.limit), indent=2))
    elif args.cmd == "export-sync":
        db_path = get_db_path(args.db)
        store = SQLiteMemoryStore(db_path)
        print(json.dumps({"out": str(export_sync_bundle(store, args.out))}))
    elif args.cmd == "import-sync":
        db_path = get_db_path(args.db)
        store = SQLiteMemoryStore(db_path)
        store.init()
        print(json.dumps({"imported": import_sync_bundle(store, args.infile)}))


if __name__ == "__main__":
    main()
