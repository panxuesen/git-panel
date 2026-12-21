#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

if [[ "$(uname -s)" != Darwin ]]; then
  echo "此入口适用于 macOS；Windows 请运行 setup.ps1。"
  exit 1
fi

# Homebrew may already be installed but not yet on this shell's PATH.
for dir in /opt/homebrew/bin /usr/local/bin; do
  [[ ! -d "$dir" ]] || export PATH="$PATH:$dir"
done

need_brew() {
  if ! command -v brew >/dev/null 2>&1; then
    echo "缺少 Homebrew，正在安装以补齐所需工具。"
    NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    for dir in /opt/homebrew/bin /usr/local/bin; do
      [[ ! -x "$dir/brew" ]] || eval "$("$dir/brew" shellenv)"
    done
  fi
}

if ! xcode-select -p >/dev/null 2>&1 && { ! git --version >/dev/null 2>&1 || ! [[ -x claude-session && claude-session -nt claude-session.swift ]] || ! ./claude-session --foreground-agent >/dev/null 2>&1; }; then
  echo "需要 macOS Command Line Tools（Git / Swift）。"
  xcode-select --install
  echo "请完成系统安装窗口，再重新运行本脚本。"
  exit 1
fi

if ! git --version >/dev/null 2>&1; then
  need_brew
  brew install git
fi

python_ok() {
  command -v "$1" >/dev/null 2>&1 &&
    "$1" -c 'import sys, sqlite3, ssl; sys.exit(sys.version_info < (3, 9))' >/dev/null 2>&1
}
python_bin=""
for candidate in python3 python3.14 python3.13 python3.12 python3.11 python3.10 python3.9; do
  if python_ok "$candidate"; then python_bin="$candidate"; break; fi
done
if [[ -z "$python_bin" ]]; then
  need_brew
  brew install python
  python_bin="$(brew --prefix)/bin/python3"
fi

python_ok "$python_bin" || { echo "Python 3.9+ 不可用。"; exit 1; }
exec "$python_bin" setup_env.py "$@"
