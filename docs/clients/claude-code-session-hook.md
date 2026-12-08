# Claude Code session id hook (optional)

Altum identifies a conversation by `chatId`. If the agent passes its own session id as `externalId` to `chat_start`, the chat can be matched to the Claude Code session. This hook tells the agent its session id at session start.

Requires `jq`. Add to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '\"Altum: your Claude Code session id is \" + .session_id + \"; pass it as externalId to chat_start.\"'"
          }
        ]
      }
    ]
  }
}
```

SessionStart hooks receive JSON on stdin that includes `session_id`, and their stdout is added to the model's context. Verify this against the current Claude Code hooks documentation, as hook inputs and settings format may change.
