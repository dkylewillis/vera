"""Slash command loading, resolution, and binding overrides."""

from __future__ import annotations

from vera_app.agent_tools import merge_bindings
from vera_app.commands import load_commands, parse_command, render, resolve
from vera_app.modes import Mode


def test_parse_and_load_commands(tmp_path) -> None:
    command = parse_command(
        "---\n"
        "name: Details\n"
        "description: Answer from construction details only\n"
        "mode: ask\n"
        'search.where: {"record_type": "detail"}\n'
        "---\n"
        "Only details.\n\n{{ input }}\n",
        path="details.md",
    )
    assert command is not None
    assert command.id == "details"
    assert command.mode == "ask"
    assert command.bindings["search"]["where"] == {"record_type": "detail"}
    assert render(command, "what flumes?") == "Only details.\n\nwhat flumes?"

    folder = tmp_path / "commands"
    folder.mkdir()
    (folder / "details.md").write_text(
        "---\nname: details\nsearch.where: {\"record_type\": \"detail\"}\n---\n{{ input }}\n",
        encoding="utf-8",
    )
    (folder / "later.md").write_text(
        "---\nid: details\nname: replacement\n---\nReplacement {{ input }}\n",
        encoding="utf-8",
    )
    loaded = load_commands(str(folder))
    assert len(loaded) == 1
    assert loaded[0].name == "replacement"


def test_resolve_unknown_command_is_plain_text() -> None:
    command = parse_command("---\nname: details\n---\n{{ input }}\n")
    assert command is not None
    assert resolve("what is a flume?", [command]) is None
    assert resolve("/other what is a flume?", [command]) is None
    found, text = resolve("/details what is a flume?", [command])
    assert found.id == "details"
    assert text == "what is a flume?"
    found, text = resolve("what /details is a flume?", [command])
    assert found.id == "details"
    assert text == "what is a flume?"
    found, text = resolve("what is a flume? /details", [command])
    assert text == "what is a flume?"
    assert resolve("see /other notes", [command]) is None
    assert resolve("prefix/details stuck", [command]) is None


def test_empty_template_sends_the_input_unchanged() -> None:
    command = parse_command("---\nname: details\n---\n")
    assert command is not None
    assert render(command, "what flumes?") == "what flumes?"


def test_command_bindings_override_the_mode() -> None:
    mode = Mode(
        id="ask",
        label="Ask",
        bindings={"search": {"where": {"record_type": "note"}, "top_k": 8}},
    )
    command = parse_command('---\nname: details\nsearch.where: {"record_type": "detail"}\n---\n')
    assert command is not None
    merged = merge_bindings(mode.bindings, command.bindings)
    assert merged["search"]["where"] == {"record_type": "detail"}
    assert merged["search"]["top_k"] == 8
