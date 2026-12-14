"""Bound tool arguments: merge, schema hiding, and citation checks."""

from __future__ import annotations

from vera_app.agent_tools import AgentTool, ToolContext, ToolTable, apply_bindings
from vera_app.citations import CitationRegistry
from vera_app.modes import Mode


def _ctx(bindings: dict | None = None) -> ToolContext:
    mode = Mode(id="ask", label="Ask")
    return ToolContext(
        request={},
        mode=mode,
        citations=CitationRegistry(),
        bindings=bindings or {},
    )


def test_apply_bindings_merges_objects_and_replaces_scalars() -> None:
    merged = apply_bindings(
        {"query": "flume", "where": {"cd_sheet_number": "C-701"}, "top_k": 8},
        {"where": {"record_type": "detail"}, "top_k": 3},
    )
    assert merged["query"] == "flume"
    assert merged["where"] == {"cd_sheet_number": "C-701", "record_type": "detail"}
    assert merged["top_k"] == 3


def test_dispatch_runs_with_merged_arguments() -> None:
    seen: dict = {}

    def run(arguments, _ctx):
        seen.update(arguments)
        return {"ok": True}

    tool = AgentTool(
        name="search",
        schema={
            "type": "function",
            "function": {"name": "search", "parameters": {"type": "object", "properties": {}}},
        },
        run=run,
        max_calls=2,
    )
    table = ToolTable([tool])
    ctx = _ctx({"search": {"where": {"record_type": "detail"}}})
    assert table.dispatch(
        "search", {"query": "flume", "where": {"cd_sheet_number": "C-701"}}, ctx
    ) == {"ok": True}
    assert seen["where"] == {"cd_sheet_number": "C-701", "record_type": "detail"}
    assert ctx.calls["search"] == 1


def test_schemas_hide_bound_scalars_and_keep_bound_objects() -> None:
    schema = {
        "type": "function",
        "function": {
            "name": "search",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "top_k": {"type": "integer"},
                    "where": {"type": "object"},
                },
                "required": ["query", "top_k"],
            },
        },
    }
    tool = AgentTool(name="search", schema=schema, run=lambda arguments, ctx: {}, max_calls=1)
    table = ToolTable([tool])
    offered = table.schemas([tool], {"search": {"top_k": 3, "where": {"record_type": "detail"}}})
    assert offered is not None
    properties = offered[0]["function"]["parameters"]["properties"]
    assert "top_k" not in properties
    assert "where" in properties
    assert offered[0]["function"]["parameters"]["required"] == ["query"]
    assert "top_k" in schema["function"]["parameters"]["properties"]


def test_admits_allows_everything_until_a_tool_is_bound() -> None:
    def admits(result, bound):
        return result.get("record_type") == bound["where"]["record_type"]

    tool = AgentTool(
        name="search",
        schema={"type": "function", "function": {"name": "search"}},
        run=lambda arguments, ctx: {},
        max_calls=1,
        admits=admits,
    )
    table = ToolTable([tool])
    detail = {"record_type": "detail"}
    sheet = {"record_type": "sheet"}
    assert table.admits(sheet, _ctx()) is True
    ctx = _ctx({"search": {"where": {"record_type": "detail"}}})
    assert table.admits(detail, ctx) is True
    assert table.admits(sheet, ctx) is False
