#!/bin/bash
cd "$(dirname "$0")" || exit 1
./setup.sh --start
status=$?
if [[ $status -ne 0 ]]; then
  echo
  echo "初始化或启动未完成（退出码：$status）。请查看上面的提示。"
  read -r -p "按回车关闭窗口..."
fi
exit "$status"
