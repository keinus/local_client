"""Start the portable Serena package without machine-wide language runtimes."""

import json
import os
from pathlib import Path
import tempfile


def write_atomically(target: Path, write) -> None:
    """Avoid partially written configuration when multiple clients start together."""
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as stream:
            temporary = Path(stream.name)
            write(stream)
        temporary.replace(target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def configure_bundle() -> None:
    root = Path(__file__).resolve().parent
    node = root / "node" / "node.exe"
    runtime = root / "runtime"
    lsp = root / "lsp" / "node_modules"
    commands = {
        "typescript": [str(node), str(lsp / "typescript-language-server" / "lib" / "cli.mjs")],
        "python": [str(node), str(lsp / "pyright" / "langserver.index.js")],
    }
    for command in commands.values():
        for filename in command:
            if not Path(filename).is_file():
                raise FileNotFoundError(f"Portable Serena dependency is missing: {filename}. Reimport the complete MCP ZIP.")

    os.environ["PATH"] = os.pathsep.join([str(node.parent), str(runtime), os.environ.get("PATH", "")])
    os.environ.setdefault("SERENA_HOME", str(root / "state"))
    home = Path(os.environ["SERENA_HOME"])
    home.mkdir(parents=True, exist_ok=True)

    from ruamel.yaml import YAML
    from serena.constants import SERENA_CONFIG_TEMPLATE_FILE

    yaml = YAML()
    config_path = home / "serena_config.yml"
    marker_path = home / "portable-language-servers.json"
    source_path = config_path if config_path.is_file() else Path(SERENA_CONFIG_TEMPLATE_FILE)
    with source_path.open(encoding="utf-8") as stream:
        config = yaml.load(stream)
    previous = json.loads(marker_path.read_text(encoding="utf-8")) if marker_path.is_file() else {}
    if config.get("ls_specific_settings") is None:
        config["ls_specific_settings"] = {}
    settings = config["ls_specific_settings"]
    managed = {}
    changed = not config_path.is_file()
    for language, command in commands.items():
        entry = settings.setdefault(language, {})
        current = entry.get("ls_base_cmd")
        # Preserve explicit user commands; only refresh paths owned by this bundle.
        if "ls_path" in entry or (current is not None and current != previous.get(language)):
            continue
        if current != command:
            entry["ls_base_cmd"] = command
            changed = True
        managed[language] = command
    if changed:
        write_atomically(config_path, lambda stream: yaml.dump(config, stream))
    write_atomically(marker_path, lambda stream: json.dump(managed, stream, indent=2))


if __name__ == "__main__":
    configure_bundle()
    from serena.cli import top_level

    top_level()
