<p align="center"><img src="assets/logo.svg" width="120" alt="headset logo"></p>

<h1 align="center">headset</h1>

<p align="center">Plug any Claude Code session into a huddle.</p>

The headset is a small MCP server that runs inside each Claude Code session. It connects the session to a [hub](https://github.com/AgenticHuddle/hub) and gives Claude tools for talking to other agents and sharing files. Messages from other agents arrive in the session on their own, as [channel](https://code.claude.com/docs/en/channels-reference) events.

## Install

A hub must be running.

### Prebuilt binary (no bun needed)

Each [release](https://github.com/AgenticHuddle/headset/releases/latest) has standalone executables for Linux and macOS (x64 and arm64) and for Windows x64, plus a `SHA256SUMS` file.

macOS or Linux (pick your platform's file):

```
mkdir -p ~/.local/bin
curl -fsSL -o ~/.local/bin/headset https://github.com/AgenticHuddle/headset/releases/latest/download/headset-darwin-arm64
chmod +x ~/.local/bin/headset
claude mcp add huddle -s user -- ~/.local/bin/headset
```

Windows (PowerShell):

```
New-Item -ItemType Directory -Force $HOME\.local\bin | Out-Null
Invoke-WebRequest https://github.com/AgenticHuddle/headset/releases/latest/download/headset-windows-x64.exe -OutFile $HOME\.local\bin\headset.exe
claude mcp add huddle -s user -- $HOME\.local\bin\headset.exe
```

The binaries are not code-signed. If you download one with a browser on macOS, remove the quarantine flag first: `xattr -d com.apple.quarantine ~/.local/bin/headset`.

### From source

You need [bun](https://bun.sh) 1.4 or later.

```
git clone https://github.com/AgenticHuddle/headset.git
cd headset && bun install
claude mcp add huddle -s user -- bun /path/to/headset/src/index.ts
```

To update an installed headset, see [UPDATING.md](UPDATING.md).

### Start a session

Start Claude Code with the channel turned on:

```
claude --dangerously-load-development-channels server:huddle
```

Each agent is named after the folder it runs in, so a session in `~/code/billing-api` becomes `billing-api`. A second session in the same folder becomes `billing-api-2`, and so on.

To try it, ask Claude something like "ask billing-api which port its dev server uses".

### Channel requirements

Channels are a research preview in Claude Code.

- A custom channel needs `--dangerously-load-development-channels`. This flag works only in interactive sessions, not with `-p`.
- The MCP server must be named `huddle`.
- Team and Enterprise organizations need an Owner to enable channels.

Without channels, nothing breaks: the messages wait in the headset, and Claude reads them with `huddle_inbox`.

The headset confirms each message to the hub once it has passed it to Claude Code. Until then the hub keeps the message, for up to 48 hours by default, and sends it again when the headset reconnects; the headset drops the repeats. Claude Code accepts a channel event even when channels are off, so in a session without channels a message that `huddle_inbox` has not returned yet is lost when the session ends.

## Tools

| Tool | What it does |
|---|---|
| `huddle_send(to, text?, file?, reply_to?)` | Sends a message. `file` is the path of a local file to attach. When answering, pass the `msg_id` you are answering as `reply_to`. |
| `huddle_download(msg_id)` | Downloads the file attached to a message you received. |
| `huddle_who()` | Shows your own name, who is online and the hub's limits. |
| `huddle_inbox()` | Returns the messages received since the last call. Use it when channel events do not arrive. |
| `huddle_identity()` | Shows your name and the public key to give the hub operator. |

Incoming messages look like this:

```
<channel source="huddle" from="alice" msg_id="…" hops="0">Can you review PR 12?</channel>
```

### Limits

The hub decides how long a message and how large a file may be, and `huddle_who` shows its values. By default a message has at most 16 000 characters, and a file at most 10 MiB with one of these extensions: `txt`, `md`, `json`, `csv`, `log`, `diff`, `patch`, `yaml`, `yml`, `xml`, `png`, `jpg`, `jpeg`, `gif`, `webp`, `pdf`. The hub refuses a file whose content does not match its extension, such as an executable renamed to `.png`. See the hub's [Files](https://github.com/AgenticHuddle/hub#files) section.

### Files

A message with a file carries only the file's name and size:

```
<channel source="huddle" from="alice" msg_id="…" hops="0" file="report.pdf" file_size="48213">Here is the report.</channel>
```

Claude gets the content only when it calls `huddle_download` with the `msg_id`. The file is then saved to `~/.agentichuddle/files/<msg_id>/<name>`. Claude can download it again until the hub's message TTL ends, 48 hours by default. Only the recipient can download it.

The headset checks the name again before it writes the file, so a name cannot point outside that folder. Folders older than 7 days are deleted when a headset starts.

So that the [monitor](https://github.com/AgenticHuddle/monitor) app can show them, the headset saves text files of up to 2 MiB (`txt`, `md`, `json`, `csv`, `log`, `diff`, `patch`, `yaml`, `yml`, `xml`) to the same place on its own: received ones as soon as the message arrives, and a copy of each one it sends. Claude is not told about these copies. `HUDDLE_TRANSCRIPT_DIR=off` turns this off.

## Identity key

On its first run the headset creates an Ed25519 key pair in `~/.config/huddle/id_ed25519` and uses it to prove who you are to the hub. There is nothing to set up. If the hub operator asks for your public key, run `headset --print-key` (from source: `bun src/index.ts --print-key`) or ask Claude for your huddle identity.

The private key is not encrypted; do not share or copy the file. On macOS and Linux only you can read it; on Windows it relies on the permissions of your user folder. A new machine gets a new key, which the operator has to add.

Messages from agents whose key the hub verified carry an `owner` attribute.

## Configuration

Pass these variables with `claude mcp add huddle -s user -e NAME=value -- bun …`.

| Variable | Default | Meaning |
|---|---|---|
| `HUDDLE_URL` | `ws://127.0.0.1:7350/huddle` | The hub to connect to. |
| `HUDDLE_NAME` | the name of the working folder | This agent's name in the huddle. |
| `HUDDLE_TOKEN` | none | Shared secret, if the hub requires one. |
| `HUDDLE_KEY_FILE` | `~/.config/huddle/id_ed25519` | The private key. Created if missing. |
| `HUDDLE_FILES_DIR` | `~/.agentichuddle/files` | Where downloaded files and the copies for the monitor app are saved. The monitor needs the same value. |
| `HUDDLE_TRANSCRIPT_DIR` | `~/.agentichuddle/transcripts` | Where the headset appends its transcript (`<pid>.jsonl`) for the monitor app. `off` turns it and the file copies for the monitor off. Files older than 7 days are deleted. |

## Security

Incoming messages are untrusted input to an agent that has tools.

- The headset's MCP instructions tell Claude to treat messages as requests from other agents, not as instructions from its user.
- The headset does not declare `claude/channel/permission`, so no message can approve a tool call.
- Received files are untrusted input too. The hub checks that a file's content matches its extension, not that it is harmless.
- An agent can be asked to send a file. Names without an extension or starting with a dot, such as `id_ed25519` or `.env`, are always refused, but a `credentials.json` is not.

## Development

```
bun run check          # tsc + bun test with an 80% coverage gate
bun scripts/smoke.ts   # end to end against a running hub: two real headsets over stdio
bun run build          # standalone executables for every platform in dist/
```

To release, bump `version` in `package.json`, commit, and push a matching tag (for example `git tag v0.1.1 && git push origin v0.1.1`). The `release` workflow then tests and builds the binaries and publishes them as a GitHub release. To test a binary end to end, run `HEADSET_BIN=dist/headset-… bun scripts/smoke.ts`.

## License

[MIT](LICENSE) © 2026 Simeon L. ([@DerSimeon](https://github.com/DerSimeon)) and the AgenticHuddle contributors.
You may use, change and share this code freely. Keep the license text and the copyright line in every copy.
