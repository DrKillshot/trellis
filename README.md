# Trellis

Design with Claude on a shared canvas. You and the agent talk through an Excalidraw diagram instead of paragraphs.

- **Draw together.** The agent draws boxes and arrows with tools. You edit, select boxes, press *Add to message*, and it sees the selection and a screenshot.
- **Fork, then decide.** When there is a real choice, the agent draws 2 to 3 options in frames and shows a decision card. Picking one is the approval. Rejected options stay on the canvas, folded, with a one-line reason and a "revisit if". Each decision goes to an editable, project-wide decision log (D1, D2, …).
- **Always grounded in code.** The agent reads the repo before it proposes. If the code changes while you think, a *Look again* chip appears.
- **Build from the design.** *Build from this* takes a snapshot and lets the agent edit code. Boxes linked to code paths light up while the agent edits those files. Linking is optional; boxes can stay high level.
- **Review the code.** The *Changes* tab shows what the agent changed, live, as a diff grouped by the diagram box each file belongs to. Click the `+` on any line to comment, optionally tie the comment to a decision ("this breaks D3"), then send all comments as one batch. The agent keeps working while you review (a review sent mid-run is queued), answers every comment in its thread, and *Since last review* shows only what it changed afterwards. Comments follow their line when the file shifts. Review is comment-only: nothing is edited from Trellis. Diffs compare against a snapshot taken when Build starts, using a throwaway git index, so your staging area is never touched.
- **Wrap up.** A summary (context, Mermaid diagram generated from the canvas, decision table, rules, open questions) you can export as `.md`.

Sessions are grouped by project (discovered from your Claude Code history) and you can have several per project. Everything is stored in a private folder (`~/.trellis`), not in your repo.

## Install

Requires [Bun](https://bun.sh) (`curl -fsSL https://bun.sh/install | bash`) and a working Claude Code login (run `claude` once if unsure).

```bash
bun install -g @bruno.mota/trellis
cd your/project && trellis          # opens http://127.0.0.1:3210
```

Or without installing: `bunx @bruno.mota/trellis`.

## Run it from source

```bash
bun install
bun run build
bun run start            # http://127.0.0.1:3210, registers the current folder as a project
bun run start /path/to/repo --port 4000 --home ~/some/dir
```

Development (hot reload): `bun run dev`, then open http://127.0.0.1:5173.

Try the UI without a Claude login: `TRELLIS_FAKE_AGENT=1 bun run start`. A scripted stand-in agent draws a sketch and, if you mention a failure or options, a fork.

## How it works

```
browser (React + Excalidraw)  <-- WebSocket RPC -->  Bun server  --Agent SDK-->  Claude Code
                                                       |   \-- in-process MCP server: canvas tools
                                                       \-- ~/.trellis (sessions, scenes, decisions)
```

- The server owns the scene. Agent tools build Excalidraw elements server-side (no browser needed) and choose positions themselves (layered layout and free-slot placement), because agents lay out diagrams badly. The browser and server merge by element `version`.
- Canvas tools: `canvas_read`, `canvas_screenshot`, `canvas_draw`, `canvas_connect`, `canvas_note`, `canvas_update`, `canvas_remove`, `canvas_tidy`, `propose_options`, `record_decision`, `update_summary`.
- Design mode: read-only. Build mode: edits go through permission cards.
- Change detection compares `git HEAD` and the dirty file list against the last check, and maps changed files to boxes by their linked paths/globs.
- Security: the server binds to `127.0.0.1` and rejects WebSocket connections from other origins, because this tool can drive an agent that runs code.

### Storage layout

```
~/.trellis/
  settings.json
  projects.json                 # folders added by hand
  projects/<id>/decisions.json  # + decisions.md
  projects/<id>/sessions/<session>/
    meta.json  transcript.jsonl  scene.json  summary.md  options/  review.json
```

## Not done yet

- Configurable storage folder (for example `docs/` in the repo). Today it is private-only.
- Drift warning when edited code no longer matches the diagram.
- Desktop shell around the web app.
- Real Claude sessions and the Excalidraw rendering have had limited testing. Expect rough edges and please open issues.

## License

MIT, see `LICENSE`. The interface takes its visual cues from [Kanna](https://github.com/jakemor/kanna). No Kanna code, fonts or assets are included; Trellis is an independent implementation.
