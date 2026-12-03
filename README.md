# Jitoo Team

A local dashboard for running several [Claude Code](https://claude.com/claude-code) sessions at once, on one screen.

Each session is a real terminal you can type into, with a little bot, **Jitoo**, on its card. Jitoo shows what the session is doing: working, asking you something, done, or napping. The plant on its head grows as the session's context fills up, and becomes a tree when it's time to wrap up. (Jitoo is named after *jito-me*, the flat, unimpressed stare it gives you while waiting on your answer: `-_-'`.)

The dashboard also draws a flowchart of the feature each session is building and lights up the step it's on.

![The dashboard: three bots, one waiting on you, one done and one working, each with its feature flowchart](docs/dashboard.png)

Open a bot to see its live terminal next to its charts. The project graph shows how the project's parts feed each other, and flags design problems like loops in red.

![One bot open: its terminal on top and the project graph below](docs/bot-view.png)

Or keep everything side by side: your bots on the left, the open bot's terminal in the middle, and its chart on the right. Here a bot is asking a question, and you answer it right in the terminal. The chart can sit on any side of the terminal (top, bottom, left or right), or press **Hide** to give the terminal the whole space.

![Three panels: the bot list, a bot asking a question in its terminal, and its flowchart](docs/three-panels.png)

> Jitoo Team is an independent project. It is not made by or affiliated with Anthropic.

## Requirements

- macOS (the folder picker and desktop app use built-in macOS tools)
- Node.js 22 or newer
- [Claude Code](https://claude.com/claude-code) installed and logged in (`claude` on your `PATH`)
- Xcode Command Line Tools (`xcode-select --install`), used to build `node-pty` during install

## Install

```sh
git clone https://github.com/T-hchau/jitoo-team.git
cd jitoo-team
npm ci
npm run desktop-app
```

This puts **Jitoo Team.app** on your Desktop. Drag it to your Dock or Applications folder if you like.

The app runs the code from the folder you cloned, so keep that folder where it is. If you move or rename it, run `npm run desktop-app` again from its new place.

## Run

Open **Jitoo Team.app**. It starts Jitoo Team and shows the dashboard in its own window. Press **+ New bot** and pick a project folder to start a Claude Code session there.

Quit the app (⌘Q) to stop everything. Your sessions pause, and you can resume them the next time you open it.

### If port 7420 is already in use

Jitoo Team runs on port 7420, on your own Mac only. If another app already uses that port, pick a different one:

```sh
cd jitoo-team
mkdir -p data && echo 8080 > data/port
```

Then quit and reopen the app. To go back to 7420, delete the file: `rm data/port`.

## Update

```sh
cd jitoo-team
git pull
npm ci
```

Then quit and reopen the app. You don't need to rebuild it after an update, only after moving the folder.

## Security

- The server listens on `127.0.0.1` only, so other machines can't reach it.
- Requests must come from the dashboard's own page (checked with `Host` and `Origin`) or carry a secret token that is new on each run, so websites you visit can't control your sessions.
- Sessions start with plain `claude` and keep Claude Code's normal permission prompts.
- Your `~/.claude/settings.json` is never changed: the hooks are passed to each session it starts with `--settings`.

## Tests

```sh
npm test
```

## Contributing

This is a personal project, and I don't accept pull requests. You're welcome to open an issue to report a bug, or to fork it and make it your own under the license.

## License

[MIT](LICENSE)
