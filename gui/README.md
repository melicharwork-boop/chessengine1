# Human Chess GUI

A fork of [Nibbler](https://github.com/rooklift/nibbler) (GPL-3.0, by Rooklift) for the human-centered engine in this repository. It keeps everything Nibbler does (board, arrows, Lc0 statistics, PGN and FEN loading, game tree, play against the engine) and adds a **Human view** panel on the right. That panel shows why the engine picked its move and how the pick differs from Stockfish and the plain Lc0 network.

Forked from Nibbler 2.5.9 (commit `772a023`). It runs in Electron 9.4.4, the version Nibbler's own releases use.

## What the Human view shows

The engine sends these numbers when the GUI sets `ExplainMoves` (see [HUMAN_CENTERED.md](../HUMAN_CENTERED.md#5-explaining-the-choice-explainmoves)):

- **Engine / Stockfish / Lc0 net chips:** the engine's pick, Stockfish's best move and the Lc0 network's favourite. On the board, Stockfish's move is a dashed blue arrow marked SF, and the network's is a dashed purple arrow marked Lc0.
- **Objective badge and "why" lines:** which goal decided the move (Stockfish's best, Trap, Ease, Natural move or Expected score), and the numbers compared with Stockfish's best move.
- **Table, one row per candidate move:**
  - **Engine:** expected score in % against the modelled human opponent. This is what the engine maximises.
  - **SF:** Stockfish's evaluation in pawns. Grey rows were removed by the soundness floor.
  - **Lc0:** the Lc0 network's own evaluation after the move, before any human modelling.
  - **You find it:** Maia's chance that a player of your rating plays the move.
  - **Opp. mistake:** Maia's chance that the opponent replies with a mistake (one that loses at least 10 points of winning chances).
  - **Ease:** the chance that you keep finding good moves after the opponent's likely replies.
  - **Search:** the share of the search spent on the move.
- **Survives:** looking several opponent moves ahead, the chance that the opponent never makes a mistake.
- **Details** for the move you click (the engine's pick by default), with the opponent's likely replies and which of them are mistakes.
- **Looking ahead** in the details shows several things:
  - the survival chances;
  - your score if the opponent plays perfectly, or only good moves;
  - the most likely line, with each side's hard decisions;
  - the **trap line**: where the opponent is most likely to go wrong, how often the trap works, and a link that puts it on the board.
- **Plain-language help:** italic captions under each section, "?" marks with hover explanations, and a **What do these numbers mean?** page.
- **Hovering** over a target square on the board shows the same numbers.
- **Engine settings:** style, both ratings, the soundness floor, the ease weight and the Maia network. They are sent to the engine right away and saved for the next start.

Click a row to see its details. Double-click a row to play the move.

## Differences from Nibbler

- `renderer/85_human.js` is new: the panel, board marks, hover numbers, settings and first-start engine detection.
- The other changes are small hooks, each marked "Human Chess GUI" in a comment:
  - `80_info.js` reads the `info string HCE ...` lines.
  - `95_hub.js` draws the panel, starts analysing on start-up and keeps analysing a newly loaded game.
  - `10_globals.js` always sends `ExplainMoves`.
  - `50_table.js` stores the explanations.
  - `99_start.js` finds `..\engine\lc0.exe` on first start.
- The layout has three columns, with a brown board by default. It uses its own settings folder (`%APPDATA%\Human Chess GUI`), so an installed Nibbler keeps its own.

## Running it

On Windows, install it with the engine manager (menu **1** or **5**, see [SETUP_WINDOWS.md](../SETUP_WINDOWS.md)). It goes to `C:\chess\engine\gui\HumanChessGUI.exe`, with shortcuts on the desktop and in the Start menu.

From source, with Electron installed, run `electron gui/src`. To point it at an engine on first start, set the `HCE_ENGINE` environment variable.

GitHub's "Windows engine" workflow packages it (job `gui`) as `human-chess-gui-windows-x64.zip` in each release.
