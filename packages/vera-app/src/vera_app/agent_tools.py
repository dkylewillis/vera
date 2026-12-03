"""Small tool table for the Ask agent loop.

Each tool has a schema, a handler, a per-answer call budget, and a predicate
that says whether it applies to this request. The loop offers only the tools
that still have budget and currently apply.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from vera_app.cancellation import CancellationToken
from vera_app.citations import CitationRegistry
from vera_app.modes import Mode
from vera_app.types import Request, WriteEvent

ToolHandler = Callable[[dict[str, Any], "ToolContext"], dict[str, Any]]
Availability = Callable[["ToolContext"], bool]
# A tool's own check: does this citation satisfy the arguments the mode bound?
Admits = Callable[[dict[str, Any], dict[str, Any]], bool]
Bindings = dict[str, dict[str, Any]]


@dataclass
class ToolContext:
    """Shared state for every tool call in one answer."""

    request: Request
    mode: Mode
    citations: CitationRegistry
    write_event: WriteEvent | None = None
    cancel: CancellationToken | None = None
    outputs: dict[str, Any] = field(default_factory=dict)
    vision_available: bool = True
    calls: dict[str, int] = field(default_factory=dict)
    search_tool: Any = None
    # tool name -> argument name -> value the model cannot change
    bindings: Bindings = field(default_factory=dict)


@dataclass
class AgentTool:
    """One callable the model may invoke."""

    name: str
    schema: dict[str, Any]
    run: ToolHandler
    max_calls: int
    available: Availability = lambda _ctx: True
    admits: Admits | None = None

    def schema_name(self) -> str:
        return str(self.schema.get("function", {}).get("name") or self.name)


class ToolTable:
    """Budgets and dispatch for the tools offered on one answer."""

    def __init__(self, tools: list[AgentTool]) -> None:
        self._tools = tools

    @property
    def tools(self) -> list[AgentTool]:
        return list(self._tools)

    def max_turns(self) -> int:
        """Model turns: one per allowed tool call, plus one turn to answer."""
        budget = sum(max(0, tool.max_calls) for tool in self._tools)
        return min(24, budget + 1)

    def offered(self, ctx: ToolContext, *, force_answer: bool = False) -> list[AgentTool]:
        if force_answer:
            return []
        offered: list[AgentTool] = []
        for tool in self._tools:
            if ctx.calls.get(tool.name, 0) >= tool.max_calls:
                continue
            try:
                applies = tool.available(ctx)
            except Exception:
                applies = False
            if applies:
                offered.append(tool)
        return offered

    def schemas(
        self,
        offered: list[AgentTool],
        bindings: Bindings | None = None,
    ) -> list[dict[str, Any]] | None:
        if not offered:
            return None
        bound = bindings or {}
        schemas: list[dict[str, Any]] = []
        for tool in offered:
            schema = copy.deepcopy(tool.schema)
            _hide_bound_scalars(schema, bound.get(tool.name) or {})
            schemas.append(schema)
        return schemas

    def admits(self, result: dict[str, Any], ctx: ToolContext) -> bool:
        """Whether a chunk may be cited under the bound arguments.

        Tools that did not implement ``admits``, and tools with no bindings,
        do not constrain citations. When at least one bound tool can judge,
        the chunk must satisfy one of them.
        """
        judges = [
            tool
            for tool in self._tools
            if tool.admits is not None and ctx.bindings.get(tool.name)
        ]
        if not judges:
            return True
        return any(bool(tool.admits(result, ctx.bindings[tool.name])) for tool in judges)

    def dispatch(self, name: str, arguments: dict[str, Any], ctx: ToolContext) -> dict[str, Any]:
        tool = next((item for item in self._tools if item.name == name), None)
        if tool is None:
            return {"error": f"Unknown tool: {name}"}
        arguments = apply_bindings(arguments, ctx.bindings.get(name))
        used = ctx.calls.get(name, 0)
        if used >= tool.max_calls:
            return {"error": f"Tool budget exhausted for {name}; answer with what you have."}
        ctx.calls[name] = used + 1
        if ctx.write_event:
            ctx.write_event({"event": "tool_start", "name": name, "arguments": arguments})
        try:
            output = tool.run(arguments, ctx)
        finally:
            if ctx.write_event:
                ctx.write_event({"event": "tool_done", "name": name})
        if not isinstance(output, dict):
            return {"result": output}
        return output


def apply_bindings(arguments: dict[str, Any] | None, bound: dict[str, Any] | None) -> dict[str, Any]:
    """Fill in bound arguments. Object values merge, and bound keys win."""
    merged = dict(arguments or {})
    for key, value in (bound or {}).items():
        current = merged.get(key)
        if isinstance(value, dict) and isinstance(current, dict):
            merged[key] = {**current, **value}
        else:
            merged[key] = copy.deepcopy(value) if isinstance(value, dict) else value
    return merged


def merge_bindings(*layers: Bindings | None) -> Bindings:
    """Combine binding layers. Later layers win for the same tool argument."""
    merged: Bindings = {}
    for layer in layers:
        for tool, args in (layer or {}).items():
            slot = merged.setdefault(tool, {})
            slot.update(args)
    return merged


def binding_note(bindings: Bindings | None) -> str:
    """Tell the model which arguments are fixed, without interpreting them."""
    lines: list[str] = []
    for tool in sorted(bindings or {}):
        args = (bindings or {})[tool]
        for name in sorted(args):
            lines.append(
                f"In this mode `{tool}` always uses {name} = {json.dumps(args[name])}. "
                "Say so when the allowed results do not answer the question."
            )
    return "\n".join(lines)


def _hide_bound_scalars(schema: dict[str, Any], bound: dict[str, Any]) -> None:
    """Remove bound non-object arguments from the schema the model sees."""
    function = schema.get("function")
    if not isinstance(function, dict):
        return
    parameters = function.get("parameters")
    if not isinstance(parameters, dict):
        return
    properties = parameters.get("properties")
    if not isinstance(properties, dict):
        return
    required = parameters.get("required")
    for key, value in bound.items():
        if isinstance(value, dict):
            continue
        properties.pop(key, None)
        if isinstance(required, list) and key in required:
            required.remove(key)


def allowlisted(tools: list[AgentTool], mode: Mode) -> list[AgentTool]:
    """Drop tools a mode's ``tools:`` frontmatter does not list.

    An empty allowlist means every built-in tool.
    """
    allowed = getattr(mode, "tools", ()) or ()
    if not allowed:
        return tools
    names = set(allowed)
    return [tool for tool in tools if tool.name in names]
