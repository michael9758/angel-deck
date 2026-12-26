# Angel Deck

A retro styled, brushed aluminum cassette tape single-track audio recorder that runs directly in the browser.

**[Try Angel Deck live](https://michael9758.github.io/angel-deck)**

![Angel Deck screenshot](docs/screenshot.png)
Crafted with love by Craig P ❤️

## Features

- **Clean single-track recording** — Native 44.1 / 48 kHz mono capture, optional 80 Hz low-cut filter, soft safety limiter, and microphone noise reduction.
- **Tactile hardware controls** — Amber backlit analog VU meter (with live mic check), tape counters, realistic cassette window with toggleable live audio waveform, and recessed piano-key transport buttons.
- **Forgiving take workflow** — Jump back with **Go to last take**, undo/redo recorded takes (`Ctrl+Z` / `Ctrl+Y`), and click anywhere on the waveform to seek.
- **Audio feedback protection** — Speaker output is automatically muted while recording.
- **Local-first saving & export** — Auto-saves your session in IndexedDB; save/load portable `.tape` project files or export 16-bit mono `.wav` recordings.

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `R` | Record |
| `Space` | Play / Stop |
| `P` | Pause / Resume |
| `S` or `Esc` | Stop |
| `←` / `→` | Rewind / Fast-forward |
| `Home` | Cue to `00:00` |
| `Ctrl+Z` / `Cmd+Z` | Undo last take |
| `Ctrl+Y` / `Cmd+Shift+Z` | Redo |
| `M` | Mute / Unmute speaker (when not recording) |
| `↑` / `↓` | Next / Previous take |

## Getting Started

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser and allow microphone access when prompted.

### Available Scripts

- `npm run dev` — Start the local Vite development server on port 3000
- `npm run build` — Build the production bundle into `dist/`
- `npm run preview` — Preview the production build locally
- `npm run lint` — Run TypeScript type checking (`tsc --noEmit`)

## Privacy

All recording, processing, and storage happen locally in your browser. No audio is uploaded to a server.

## License

Copyright (C) 2026 michael9758

This project is licensed under the [GNU General Public License v3.0](LICENSE) (GPL-3.0-only).


