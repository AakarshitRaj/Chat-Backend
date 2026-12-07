#!/usr/bin/env bash
# End-to-end walkthrough of every endpoint. Requires: server running, jq installed.
# Usage: ./scripts/demo.sh [base-url]
set -euo pipefail
BASE="${1:-http://localhost:3000}"
J='content-type: application/json'
post() { curl -sS -X POST "$BASE$1" -H "$J" -d "$2"; }
say()  { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
RUN=$RANDOM

say "0. Create two users (helper endpoint)"
A=$(post /users "{\"name\":\"Asha\",\"email\":\"asha$RUN@example.com\"}" | jq -r .id)
B=$(post /users "{\"name\":\"Ben\",\"email\":\"ben$RUN@example.com\"}"  | jq -r .id)
echo "A=$A"; echo "B=$B"

say "1. POST /chat/create (twice, opposite order -> same chatId)"
CHAT=$(post /chat/create "{\"userAId\":\"$A\",\"userBId\":\"$B\"}" | tee /dev/stderr | jq -r .chatId)
echo
post /chat/create "{\"userAId\":\"$B\",\"userBId\":\"$A\"}"; echo

say "2. POST /chat/:chatId/message/send"
M1=$(post /chat/$CHAT/message/send "{\"senderId\":\"$A\",\"text\":\"Hey Ben!\"}" | tee /dev/stderr | jq -r .id)
echo
M2=$(post /chat/$CHAT/message/send "{\"senderId\":\"$A\",\"text\":\"Are you there?\"}" | jq -r .id)

say "3. GET /chat/:chatId/messages?limit=50 (as Ben)"
curl -sS "$BASE/chat/$CHAT/messages?limit=50&userId=$B" | jq

say "4. POST .../message/:id/read (Ben reads M1)"
post /chat/$CHAT/message/$M1/read "{\"userId\":\"$B\"}" | jq

say "5. POST /chat/:chatId/lastseen (Ben -> M2, then try to go back to M1: stays M2)"
post /chat/$CHAT/lastseen "{\"userId\":\"$B\",\"messageId\":\"$M2\"}" | jq
post /chat/$CHAT/lastseen "{\"userId\":\"$B\",\"messageId\":\"$M1\"}" | jq

say "6. GET /user/:userId/chats"
curl -sS "$BASE/user/$A/chats" | jq

say "Bonus: edit + delete"
curl -sS -X PATCH  "$BASE/chat/$CHAT/message/$M2" -H "$J" -d "{\"userId\":\"$A\",\"text\":\"Are you free?\"}" | jq
curl -sS -X DELETE "$BASE/chat/$CHAT/message/$M2?userId=$A" | jq

say "Security: stranger cannot read"
C=$(post /users "{\"name\":\"Eve\",\"email\":\"eve$RUN@example.com\"}" | jq -r .id)
curl -sS -w '\nHTTP %{http_code}\n' "$BASE/chat/$CHAT/messages?userId=$C"
