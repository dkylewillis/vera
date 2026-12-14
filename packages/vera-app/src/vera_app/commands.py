"""Slash commands: one-message overrides of a mode's prompt and tool bindings.

A command is a markdown file in the user's commands folder. Its frontmatter
uses the same ``tool.arg`` keys as a mode, and its body is a prompt template.
``{{ input }}`` is replaced with the rest of the message, with the command
token removed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from vera_app.modes import _parse_frontmatter, _slugify, parse_bindings

_COMMAND_TOKEN = re.compile(r"(?<!\S)/([A-Za-z0-9-]+)(?!\S)")


@dataclass(frozen=True)
class Command:
    """One slash command loaded from a markdown file."""

    id: str
    name: str
    description: str = ""
    mode: str = ""
    bindings: dict[str, dict[str, Any]] = field(default_factory=dict)
    template: str = ""
    path: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "mode": self.mode,
            "bindings": {tool: dict(args) for tool, args in self.bindings.items()},
            "template": self.template,
            "path": self.path,
        }


def parse_command(text: str, *, path: str = "") -> Command | None:
    meta, body = _parse_frontmatter(text)
    name = meta.get("name") or meta.get("label") or (Path(path).stem if path else "")
    if not name and not body and "." not in "".join(meta):
        return None
    command_id = (meta.get("id") or _slugify(name or Path(path).stem or "command")).strip().lower()
    return Command(
        id=command_id,
        name=name or command_id,
        description=meta.get("description", ""),
        mode=meta.get("mode", "").strip(),
        bindings=parse_bindings(meta),
        template=body,
        path=path,
    )


def load_commands(user_dir: str | None = None) -> list[Command]:
    """Return commands from the user folder. There are no built-in commands."""
    if not user_dir:
        return []
    directory = Path(user_dir)
    if not directory.is_dir():
        return []
    commands: list[Command] = []
    for file in sorted(directory.glob("*.md")):
        try:
            command = parse_command(file.read_text(encoding="utf-8"), path=str(file))
        except OSError:
            continue
        if command is not None:
            commands.append(command)
    by_id: dict[str, Command] = {}
    for command in commands:
        by_id[command.id] = command
    return list(by_id.values())


def resolve(prompt: str, commands: list[Command]) -> tuple[Command, str] | None:
    """Match a ``/id`` token anywhere in the prompt.

    An unknown command leaves the prompt unchanged. The returned text is the
    prompt with that token removed.
    """
    text = prompt.strip()
    for match in _COMMAND_TOKEN.finditer(text):
        command_id = match.group(1).lower()
        command = next((item for item in commands if item.id == command_id), None)
        if command is None:
            continue
        before = text[: match.start()].strip()
        after = text[match.end() :].strip()
        if before and after:
            return command, f"{before} {after}"
        return command, before or after
    return None


def render(command: Command, text: str) -> str:
    """Fill ``{{ input }}``. An empty template sends the user's text unchanged."""
    template = command.template.strip()
    if not template:
        return text.strip()
    return template.replace("{{ input }}", text.strip()).strip()
