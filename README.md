# File Map: a Claude skill

Claude often spends a lot of a session just finding files. This skill makes a map of your computer once, so Claude can look things up instead of searching folder by folder.

It makes:

1. **`FILE MAP.md`**: one short page saying where each project is and which copy is the current one.
2. **`lists/`**: every file by name, size and date, one per line, to be searched and not read whole.
3. **A few lines in your `CLAUDE.md`** that tell Claude to check the map first.
4. **A code map** for your main coding project, if you want one: what calls what, and what a change affects.
5. **A daily refresh**, if you want one.

The scan reads **names, sizes and dates only**. It never opens, moves, changes, deletes or uploads your files. To write the notes, Claude also reads a few project guides, such as README files.

## What you need

- **Claude Code**, or the Claude desktop app (Code tab)
- **Node.js 18 or newer**, from <https://nodejs.org>. There is nothing else to install.

## Install

Download this repo (**Code → Download ZIP**) or clone it:

```
git clone https://github.com/mwalo003/file-map-skill.git
```

Copy the `skill/file-map` folder into your Claude skills folder:

- Windows: `C:\Users\<you>\.claude\skills\file-map\`
- macOS / Linux: `~/.claude/skills/file-map/`

## Use

Start a new Claude session and say any of these:

- "Map my files"
- "Where is my 2027 budget?"
- "Which copy of my website is the latest?"
- "Refresh the file map every day at 1 pm"

## Use the script without Claude

```
node skill/file-map/scripts/file-map.mjs init        # sets up ~/file-map
node ~/file-map/file-map.mjs scan                    # builds the lists
node ~/file-map/file-map.mjs check                   # finds dead paths in your notes
node ~/file-map/file-map.mjs schedule --at 13:00     # daily refresh
node ~/file-map/file-map.mjs unschedule              # stops it
```

Add `--out <folder>` to `init` to put the map somewhere else, and `--area <folder>` to choose what to scan. On Windows you can also double-click `Update file map.bat` in the map folder.

## Settings

`file-map.config.json` in the map folder:

| Setting | What it does |
|---|---|
| `areas` | Folders to scan |
| `countOnly` | Program folders, such as `node_modules`: counted, not listed |
| `skip` | Left out completely |
| `hide` | Private files or folders: counted, but their names are never written down |
| `listOnlyInside` | Folders where only one part is worth listing |

## Good to know

- **Keep your map private.** It shows the names of your files. Don't publish the map folder or put it in a git repo.
- Windows itself, installed programs and app data are not scanned.
- If a USB drive is unplugged, its last list is kept.
- The daily refresh updates lists and numbers. The written notes change only when you or Claude edit them.
- `schedule` creates the task for you on Windows. On macOS and Linux it prints a line to add to your crontab.
- How many tokens this saves depends on how much you have and how you work. I haven't measured it.

## Files

```
skill/file-map/SKILL.md                  the skill Claude follows
skill/file-map/scripts/file-map.mjs      the scanner
skill/file-map/references/code-map.md    how to write a code map
tests/                                   node --test tests/file-map.test.mjs
```

## License

MIT. See [LICENSE](LICENSE).
