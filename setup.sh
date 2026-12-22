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

progress() {
  printf 'GIT_PANEL_PROGRESS {"id":"%s","label":"%s","status":"%s","progress":%s,"detail":"%s"}\n' "$1" "$2" "$3" "$4" "$5"
}

need_brew() {
  if ! command -v brew >/dev/null 2>&1; then
    progress homebrew "Homebrew" running 10 "正在安装"
    echo "缺少 Homebrew，正在安装以补齐所需工具。"
    NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    for dir in /opt/homebrew/bin /usr/local/bin; do
      [[ ! -x "$dir/brew" ]] || eval "$("$dir/brew" shellenv)"
    done
  fi
}

if ! xcode-select -p >/dev/null 2>&1 && { ! git --version >/dev/null 2>&1 || ! [[ -x claude-session && ("${GIT_PANEL_PACKAGED:-0}" == 1 || claude-session -nt claude-session.swift) ]] || ! ./claude-session --foreground-agent >/dev/null 2>&1; }; then
  progress helper "系统辅助程序" running 10 "等待安装 Command Line Tools"
  echo "需要 macOS Command Line Tools（Git / Swift）。"
  xcode-select --install || true
  if [[ " $* " == *" --desktop "* ]]; then
    echo "请在系统窗口确认安装，安装完成后会自动继续。"
    for ((attempt=0; attempt<180; attempt++)); do
      if xcode-select -p >/dev/null 2>&1 && git --version >/dev/null 2>&1; then break; fi
      sleep 5
    done
    if ! xcode-select -p >/dev/null 2>&1; then
      echo "命令行工具尚未安装完成，请完成安装后点击重试。"
      exit 1
    fi
  else
    echo "请完成系统安装窗口，再重新运行本脚本。"
    exit 1
  fi
fi

git_ok() {
  local version
  version="$("$1" --version 2>/dev/null)" || return 1
  [[ "$version" =~ ([0-9]+)\.([0-9]+) ]] || return 1
  (( BASH_REMATCH[1] > 2 || (BASH_REMATCH[1] == 2 && BASH_REMATCH[2] >= 38) ))
}
find_git() {
  if command -v git >/dev/null 2>&1 && git_ok "$(command -v git)"; then return 0; fi
  local dir
  local -a path_dirs
  IFS=: read -r -a path_dirs <<< "$PATH"
  for dir in "${path_dirs[@]}" /opt/homebrew/opt/git/bin /usr/local/opt/git/bin; do
    if [[ -n "$dir" && -x "$dir/git" ]] && git_ok "$dir/git"; then
      export PATH="$dir:$PATH"
      return 0
    fi
  done
  return 1
}
if ! find_git; then
  progress git "Git 2.38+" running 20 "正在安装或升级"
  need_brew
  if brew list --versions git >/dev/null 2>&1; then
    brew upgrade git
  else
    brew install git
  fi
  export PATH="$(brew --prefix git)/bin:$PATH"
fi
find_git || { echo "Git 2.38+ 不可用，无法使用分支合并等功能。"; exit 1; }
progress git "Git 2.38+" done 100 "$(git --version)"

python_ok() {
  command -v "$1" >/dev/null 2>&1 &&
    "$1" -c 'import sys, sqlite3, ssl; sys.exit(sys.version_info < (3, 9))' >/dev/null 2>&1
}
python_bin=""
IFS=: read -r -a python_dirs <<< "$PATH"
for dir in "${python_dirs[@]}"; do
  [[ -n "$dir" ]] || continue
  for candidate in python3 python3.14 python3.13 python3.12 python3.11 python3.10 python3.9; do
    if python_ok "$dir/$candidate"; then python_bin="$dir/$candidate"; break 2; fi
  done
done
if [[ -z "$python_bin" ]]; then
  for candidate in "${PYENV_ROOT:-$HOME/.pyenv}"/versions/*/bin/python3 /opt/homebrew/opt/python@*/bin/python3 /usr/local/opt/python@*/bin/python3; do
    if python_ok "$candidate"; then python_bin="$candidate"; break; fi
  done
fi
if [[ -z "$python_bin" ]]; then
  progress python "Python 3.9+" running 20 "正在安装"
  need_brew
  if brew list --versions python >/dev/null 2>&1; then
    brew upgrade python
  else
    brew install python
  fi
  python_bin="$(brew --prefix)/bin/python3"
fi

python_ok "$python_bin" || { echo "Python 3.9+ 不可用。"; exit 1; }
progress python "Python 3.9+" done 100 "$($python_bin --version 2>&1)"
exec "$python_bin" setup_env.py "$@"
