"""Claude Code SessionStart hook: add the Git 工作台 entry to the project's .claude/launch.json.

Existing entries are never changed. In a linked Git worktree the entry goes into the main
checkout, because Claude Desktop falls back to that file when the worktree has none.
Any problem exits 0 without output so the session is never blocked.
"""
import json
import os
import sys
import tempfile
from pathlib import Path

NAME = 'Git 工作台'
ENTRY = {'name': NAME, 'url': 'http://127.0.0.1:4368'}


def session_folder():
    folder = None
    try:
        folder = json.load(sys.stdin.buffer).get('cwd')
    except (ValueError, AttributeError):
        pass
    folder = folder or os.environ.get('CLAUDE_PROJECT_DIR')
    if not isinstance(folder, str) or not os.path.isabs(folder):
        return None
    path = Path(folder)
    if not path.is_dir() or path.resolve() in (Path('/'), Path.home().resolve()):
        return None
    return path


def main_checkout(folder):
    """Return the main checkout when folder is a linked worktree, else None."""
    marker = folder / '.git'
    if not marker.is_file() or marker.is_symlink():
        return None
    text = marker.read_text(encoding='utf-8').strip()
    if not text.startswith('gitdir:'):
        return None
    gitdir = Path(text[len('gitdir:'):].strip())
    if not gitdir.is_absolute():
        gitdir = (folder / gitdir).resolve()
    # Linked worktrees point at <main>/.git/worktrees/<name>; submodules point elsewhere.
    if gitdir.parent.name != 'worktrees' or gitdir.parent.parent.name != '.git':
        return None
    main = gitdir.parent.parent.parent
    return main if main.is_dir() else None


def ensure(folder, create):
    claude_dir = folder / '.claude'
    target = claude_dir / 'launch.json'
    if claude_dir.is_symlink() or target.is_symlink():
        return
    if target.exists():
        try:
            data = json.loads(target.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return  # Unreadable or JSON with comments: leave it alone.
        configs = data.get('configurations') if isinstance(data, dict) else None
        if not isinstance(configs, list):
            return
        if any(isinstance(c, dict) and str(c.get('name', '')).casefold() == NAME.casefold()
               for c in configs):
            return
        configs.append(dict(ENTRY))
        mode = target.stat().st_mode & 0o777
    elif create:
        data = {'version': '0.0.1', 'configurations': [dict(ENTRY)]}
        mode = 0o644
        claude_dir.mkdir(exist_ok=True)
    else:
        return
    fd, tmp = tempfile.mkstemp(dir=claude_dir, prefix='.launch.', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            handle.write(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
        os.chmod(tmp, mode)
        os.replace(tmp, target)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def main():
    folder = session_folder()
    if folder is None:
        return
    main = main_checkout(folder)
    if main is None:
        ensure(folder, create=True)
    else:
        ensure(main, create=True)
        ensure(folder, create=False)


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:  # Never block the session.
        print(f'git-panel launch hook: {exc}', file=sys.stderr)
    sys.exit(0)
