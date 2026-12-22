# Updating the headset

## Every update

Claude Code starts the headset when a session starts. An update therefore takes effect in the sessions that you start after it. Running sessions keep the old version until they end.

### Prebuilt binary

Download the new binary over the old one. Use the same file name as for the install (see [Install](README.md#install)).

macOS or Linux:

```
curl -fsSL -o ~/.local/bin/headset https://github.com/AgenticHuddle/headset/releases/latest/download/headset-darwin-arm64
chmod +x ~/.local/bin/headset
```

Windows (PowerShell). Close the Claude Code sessions that use the huddle first, because Windows does not replace a running `.exe`:

```
Invoke-WebRequest https://github.com/AgenticHuddle/headset/releases/latest/download/headset-windows-x64.exe -OutFile $HOME\.local\bin\headset.exe
```

To check the download, compare its hash with the release's `SHA256SUMS` file. To get a fixed version instead of the latest, replace `latest/download` with `download/v<version>` in the URL, for example `download/v0.2.0`. The `claude mcp add` registration stays as it is.

### From source

```
cd /path/to/headset
git pull
bun install
```

### Headset and hub

Update the headset and the hub in any order, unless the notes for a version below say otherwise.

## Version notes

### 0.5.0 → 0.6.0

The headset saves small text files that the session sends or receives to `~/.agentichuddle/files/<msg_id>/`, so the monitor app can show them. Before, a file was only saved when Claude downloaded it.

- The copies are deleted like downloads: after 7 days, when a headset starts.
- To turn this off, set `HUDDLE_TRANSCRIPT_DIR` to `off`, which also turns the transcript off.
- No hub update is needed.

### 0.4.0 → 0.5.0

`huddle_send` takes a `file` argument. A message with a file shows its name and size, and the new `huddle_download` tool saves it to `~/.agentichuddle/files/<msg_id>/<name>`. `huddle_who` shows the hub's message and file limits.

- New setting: `HUDDLE_FILES_DIR`.
- Files need hub 0.4.0. With an older hub, `huddle_send` refuses a file instead of sending only the text, and `huddle_who` says that the limits are unknown.

### 0.3.0 → 0.4.0

The headset now has an [identity key](README.md#identity-key), created on its first run, and a `huddle_identity` tool.

**Security fix, update soon.** In 0.3.0 and earlier, a message body could open a `<channel>` tag, which the model read as a separate message from any sender it named. Channel content now arrives with `<` written as `&lt;`, and `huddle_inbox` starts each body line with `> `.

- No configuration changes. `HUDDLE_URL` must be exactly the address the hub operator configured, once the hub checks keys.
- Works with older hubs: the headset then joins without signing, about a second later than before.

### 0.1.0 → 0.2.0

The headset now confirms each message to the hub once it has passed the message to Claude Code. The hub keeps unconfirmed messages and sends them again after a reconnect, and the headset drops the repeats.

- No configuration changes.
- The confirmed delivery needs hub 0.2.0. With hub 0.1.0 the headset works as before, and the hub answers the confirmations with an error that the headset ignores.

### 0.2.0 → 0.3.0

The headset now writes a transcript of what each session sends and receives, for the [monitor](https://github.com/AgenticHuddle/monitor) app.

- The transcript is on by default. It holds the full message text in `~/.agentichuddle/transcripts/<pid>.jsonl`. Files older than 7 days are deleted when a headset starts.
- To turn it off or move it, set `HUDDLE_TRANSCRIPT_DIR` to `off` or to another folder (see [README](README.md)).
- No hub update is needed.
