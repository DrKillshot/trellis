# Trellis

Trellis is a local web app for designing software with Claude on an Excalidraw canvas. You and the agent talk through a diagram instead of paragraphs, and every decision gets written down.

![A Trellis session: a decision card on the left, the architecture diagram on the right](https://raw.githubusercontent.com/DrKillshot/trellis/main/docs/screenshot.png)

## Install

You need [Bun](https://bun.sh) and a working Claude Code login (run `claude` once if you're not sure).

```bash
bun install -g @bruno.mota/trellis
cd your/project && trellis
```

That starts Trellis at http://127.0.0.1:3210. To try it without installing, run `bunx @bruno.mota/trellis`.

## What it does

- The agent draws boxes and arrows. You edit them, select a few, and send the selection back as context.
- When there's a real choice, it draws two or three options side by side. Picking one records the decision, and the rejected options stay on the canvas with a one-line reason.
- It reads your repo before proposing anything, and tells you when the code has changed since.
- "Build from this" lets the agent edit code from the design. A diff view groups the changes by diagram box, and you can comment on any line and send the comments back as one batch.
- At the end you get a summary (context, a Mermaid diagram, the decision table, open questions) that you can export as Markdown.

Sessions are grouped by project, and everything is stored in `~/.trellis`, not in your repo. The server only listens on `127.0.0.1`.

## Run from source

```bash
bun install
bun run build
bun run start
```

For hot reload, use `bun run dev` and open http://127.0.0.1:5173. To try the UI without a Claude login, run `TRELLIS_FAKE_AGENT=1 bun run start`, which uses a scripted stand-in agent.

## Status

Early. Real Claude sessions have had limited testing, so expect rough edges and please open an issue when you hit one.

## License

MIT, see `LICENSE`. The interface takes its visual cues from [Kanna](https://github.com/jakemor/kanna). No Kanna code, fonts or assets are included.
