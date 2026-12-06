#!/bin/bash
# Double-click this file to start Snapshare on a Mac.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed yet."
  echo "Download the LTS version from https://nodejs.org , install it, then double-click this file again."
  open "https://nodejs.org/en/download"
  read -r -p "Press Enter to close."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing Snapshare's building blocks. This takes about a minute the first time..."
  if ! npm install; then
    echo "Installation failed. Check your internet connection and try again."
    read -r -p "Press Enter to close."
    exit 1
  fi
fi

if [ -z "$ADMIN_PASSWORD" ]; then
  read -r -s -p "Choose an admin password and press Enter: " ADMIN_PASSWORD; echo
  export ADMIN_PASSWORD
fi

echo
echo "Snapshare is starting. Your browser will open http://localhost:3000/admin"
echo "Keep this window open while you use the app. Close it to stop the app."
echo
(sleep 3 && open "http://localhost:3000/admin") &
npm start
