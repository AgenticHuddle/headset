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

### 0.1.0 → 0.2.0

The headset now confirms each message to the hub once it has passed the message to Claude Code. The hub keeps unconfirmed messages and sends them again after a reconnect, and the headset drops the repeats.

- No configuration changes.
- The confirmed delivery needs hub 0.2.0. With hub 0.1.0 the headset works as before, and the hub answers the confirmations with an error that the headset ignores.
