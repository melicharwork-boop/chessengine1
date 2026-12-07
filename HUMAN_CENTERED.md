# Human-Centered Engine: Changes on Top of OpponentModeling

This repository is a private fork of [Emmennater/OpponentModeling](https://github.com/Emmennater/OpponentModeling), an Lc0 fork. In that engine, the opponent plays like a Maia network of a given rating. We extend it toward three separately weighted goals:

1. **Soundness:** Stockfish's verdict. A hard floor caps how much objective value the engine may give up.
2. **Ease (coach):** the chance that the engine's own side, played by a human of a given rating, keeps finding good moves.
3. **Trap / no counterplay:** the opponent's practical chances, measured as the expected result when the opponent plays like Maia. OpponentModeling already optimizes this.

The "no counterplay" rule works like this. Stockfish's evaluation only has to stay above the floor. Among the moves that do, the engine picks the one that most reduces the opponent's practical chances. It does this even when Stockfish prefers another move by a few centipawns, for example giving back material to kill an attack. Steps 1 and 3 already give exactly that. The expected-score search does the "practical chances" part, and the soundness floor keeps it honest.

## 1. Soundness floor (done)

Before each search, Stockfish (at `OpponentStockfishPath`) scores every root move with MultiPV. A move is left out of the search if it:
- loses more than **SoundnessMaxLoss** centipawns (default 100) against Stockfish's best move, or
- scores below **SoundnessMinEval** centipawns for the side to move (default -10000, off).

Stockfish's best move is always kept. The engine reports the result as an `info string`, for example `Soundness floor: Stockfish best 45 cp; kept 9 of 31 moves; dropped d4e5(-210) ...`.

**WinningFloor** (centipawns, default 300 = +3.00, 0 = off): when Stockfish's best move scores at least this much, every move that stays at or above it counts as sound, whatever it loses against the best (+6 against +5 hardly matters), and moves below it are left out. While the floor is active, the search counts on the moves you would likely play yourself with weight **WinningFloorEase** (default 0.8; it replaces PlayerEase where higher), so it prefers the move that keeps you above the floor most easily over a sharp line only perfect play holds. The info string then reads `Winning floor 300 cp: Stockfish best ...`, and the HCE pick line carries `floor`, `floor_on` and `floor_ease`. The floor is not used when the opponent is to move at the root or when you are worse.

Stockfish's mate scores keep their distance: mate in N is reported as 10000 - N, being mated in N as -(10000 - N), so the GUI can show "mate in 4" and the review can list missed mates.

Further options:
- **SoundnessDepth** (default 14) and **SoundnessTimeMs** (default 2000): how deep and how long Stockfish scores the moves. The time counts against the search's own time.

The floor runs only with an opponent model loaded, a Stockfish path set, and no `searchmoves` or tablebase filter. For the floor, use a plain Stockfish build (for example the official Stockfish 17 or 18). Do not use the modified Stockfish in `stockfish/`, whose opponent model changes its scores.

It fixes a known failure documented in [LC0_PLAN.md](LC0_PLAN.md). In the game-report position, the engine preferred the trap `19...Rd3`, which Stockfish rates +0.12 against +6.33 for `19...Re7`. With the default floor, `19...Rd3` should no longer be a candidate. This is not yet verified on that position.

## 2. Ease / coach mode (done)

The engine can now also model **its own side** as a human. A third network, the **player model**, predicts the moves of the side the engine plays, as a human of `OpponentModelOwnRating` would play them:
- **PlayerModelWeights:** the player model's network. Empty uses the opponent model's network when it is a Maia-3 network (`.onnx`), with the two ratings swapped. With Maia-1 opponent models, set it to the Maia-1 network nearest your rating.
- **PlayerEase** (0 to 1, default 0): how much the engine assumes its own side plays like that human. Two things happen at the engine's own positions below the root, within `OpponentHorizon`:
  - **Value.** The position's value becomes `(1 - PlayerEase) x engine value + PlayerEase x player-model expected value`. The player-model expected value is the average of the searched moves' values, weighted by the player model's probabilities.
  - **Search.** The prior moves `PlayerEase` of the way toward the player model's probabilities, so the moves a human would actually play get searched.

At 0 the engine is exactly as before, assuming perfect play by its own side. Higher values prefer positions where natural moves keep the advantage. This is the coach idea, related to Hsueh and Ikeda's target-loss selector in Go, expressed inside the search. The player model is loaded only while PlayerEase is above 0.

**First check (CPU build, Maia-1 1900 main net, Maia-1 1500 opponent and player, 6,000 nodes, after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6):**
- `4.Ng5` (the Fried Liver attack) scored 0.125 at PlayerEase 0. At 0.8 it fell to 0.022, while castling rose from 0.016 to 0.026.
- The sharp line needs precise play from the attacker, so coach mode ranks it lower.

These are tiny test networks, so the numbers only show that the mechanism works, not how strong it is.

## 3. Style presets (done)

**Style** sets PlayerEase and SoundnessMaxLoss together:

| Style | PlayerEase | SoundnessMaxLoss | Intent |
|---|---|---|---|
| Trap | 0 | 150 | maximize the opponent's chances to go wrong |
| Practical | 0.35 | 100 | balanced |
| Coach | 0.7 | 60 | positions where natural moves keep the advantage |
| Sound | 0.5 | 20 | stay near Stockfish's best, prefer the easier move |
| Custom (default) | as set | as set | |

The preset values are first guesses, to be tuned in step 3 (measurement).

## 4. Probability-weighted opponent backup (done, off by default)

**OpponentProbabilityBackup** (default off). A position where the opponent is to move is normally valued by the visit-weighted average of its replies. With this on, it is valued by the opponent model's probability-weighted average instead.

The two differ when a move's probability changes after visits were spent on it. That happens when the closer look (OpponentDeepTactics) cuts a move from 50% to 5% at 500 visits. Its old visits otherwise keep counting at the old weight. The research report lists this as weakness W1.

It stays off until the test harness (step 3) shows it helps.

## 5. Explaining the choice: ExplainMoves (done)

**ExplainMoves** (default off; the Human Chess GUI in `gui/` turns it on). About once a second, and before `bestmove`, the engine reports what went into its choice. For every root move, it sends one `info string HCE move {...}` line in JSON. Then it sends one `info string HCE pick {...}` line.

The fields of a move line:

| Field | Meaning |
|---|---|
| `m`, `n`, `p` | the move, its visits, and the Lc0 policy prior |
| `q` | this engine's value: expected result against the modeled opponent, from -1 to 1 |
| `v` | the Lc0 network's own value after the move, before any human modeling |
| `qb` | the value if the opponent finds its best reply |
| `sf`, `drop` | Stockfish's score in centipawns, and whether the soundness floor removed the move |
| `own` | the player model's chance that a human of `OpponentModelOwnRating` plays the move |
| `err`, `blun` | the opponent model's chance of a reply that loses at least 0.2 or 0.6 Q (10 or 30 points of winning chances, as Lichess counts mistakes and blunders) against the opponent's best reply |
| `cov` | the probability share of replies searched so far, which `err` and `blun` are based on |
| `gain` | the average Q the opponent gives up |
| `ease` | over the three likeliest replies, the player model's probability on moves within 0.1 Q of this engine's most searched move there |
| `rep` | the four likeliest replies, each with its probability and the Q it gives up |

The pick line has these fields:
- `m`: the engine's move.
- `sf`: Stockfish's best move.
- `lc0`: the move with the best network value.
- `obj`: what decided it:
  - `stockfish`: the same move as Stockfish's best.
  - `trap`: the opponent's mistake chance is at least 3 points higher than after Stockfish's move.
  - `ease`: ease is at least 3 points higher.
  - `natural`: a human finds it at least 5 points more often.
  - `expected`: otherwise, the better expected result.
- `why`: a sentence that explains it.
- `style`, `ease_w`, `maxloss`: the settings in force.

For the eight most searched moves, a `deep` object looks **ExplainHorizon** opponent moves ahead (default 5) through the search tree. At each opponent turn there, a reply is *good* when it loses at most **ExplainGoodLoss** points of winning chances (default 10; 1 point = 0.02 Q) against the best reply. A turn is *hard* when the good replies together are less than **ExplainHardShare** percent likely (default 40). At this engine's turns, the line follows the most searched move.

| Field | Meaning |
|---|---|
| `x`, `seen` | the horizon, and how many opponent turns the most likely line has in the tree |
| `surv` | the chance that the opponent plays only good replies for `x` turns, weighted by the opponent model over the searched replies, as far as the tree goes |
| `survY` | the same with the looser **ExplainLooseLoss** limit (default 20) |
| `perf` | our value if the opponent plays its best reply for `x` turns |
| `goodq` | our value if the opponent plays only good replies, as likely as the model has them |
| `main` | the most likely line: the opponent's likeliest reply `m` (probability `p`), the share of good replies there `g`, and this engine's answer `me` |
| `mine` | at your turns on that line, the player model's probability on moves within the good limit of the most searched move |
| `trap` | the opponent turn where reaching it by good replies, times going wrong there, is likeliest (searched down the three likeliest good replies per turn). It has the `line` to it, `chance`, `reach`, `err`, and the likeliest mistake `mis` with its probability and loss |

`lim` repeats the three limits. These are measurements of the search tree, so they are only as deep and reliable as the search. They do not change the move choice yet.

For these numbers the engine also loads the player model when PlayerEase is 0, and has Stockfish score the root moves when the soundness floor is off. The player model is asked once for the root, and each report for the positions after the likely replies to the eight most searched moves. Both are cached.

**Progress reports.** With ExplainMoves the engine also sends `info string HCE status {...}` lines, so a GUI can show what it is doing before the first report:

| `stage` | when | fields |
|---|---|---|
| `start` | at each `go` | `opp`, `player` (models loaded), `sf` (Stockfish path set), `filtered` (searchmoves or tablebase filter), `tree` (visits kept) |
| `stockfish` | while Stockfish scores the root moves | `state` (`start`, `depth`, `done`, `error`), `moves`, `of` (SoundnessDepth), `max_ms` (SoundnessTimeMs), `ms` elapsed, `depth`, `best` (cp), `text` |
| `search` | every 0.5 s | `nodes`, `depth`, `seldepth`, `ms`, `nps`, `reports` (explanations sent), `report_ms` (how long the last one took) |
| `error` | an explanation failed | `text`; it is then tried again only before `bestmove` |

A slow explanation (a slow player model) waits four times its own duration before the next one, so that it takes at most about a fifth of the search time.

## 6. Side lock: PlayerSide (done)

**PlayerSide** (`Side to move`, `White`, `Black`; default `Side to move`) fixes the side this engine plays for, the player's. With `White` or `Black`, when the other side is to move at the root, the root is the opponent's turn:

- The opponent model chooses the moves at the root and at every other depth from there (the opponent is to move at odd depths, counting the root as 1). The search then spends its visits roughly as the opponent is likely to play, so `bestmove` is the opponent's likeliest move, as far as the search agrees.
- The soundness floor does not filter the opponent's moves (Stockfish still scores them for the explanation), and root halving is off.
- The player model is asked at the player's nodes from depth 2 on, and IdentityPlane marks the player's side.
- ExplainMoves sends, for each opponent move, `HCE move {"turn":"opp", ...}`: `p` (the opponent model's probability), `loss` (Q lost against the opponent's best by the search, or from Stockfish's scores where unsearched), `sf`, `q` and `v` from the player's side, `ans` (the player's most searched answer) with `ans_n` (its share of visits), `ease` (the player model's mass on good answers), and, for the eight likeliest moves, `deep` as in §5 counted from the player's answer on (the moves after `m` and `ans`), with `hard`, the opponent's hard decisions on the likely line, and `mine` empty. Then `HCE pick {"turn":"opp", ...}`: `m` (most searched), `likely`, `sf` (the opponent's best by Stockfish), `err` (the chance of a move that loses more than ExplainGoodLoss, over the moves with a known loss, `known`), and `us` (the player's expected value).

The `start` status reports `side` (`white`/`black`) and `turn` (`player`/`opponent`). Changing PlayerSide clears the tree.

## 7. Your preparation: PrepMoves (done)

**PrepMoves** (default 0, off) and **PrepPlayerEase** (default 0). Up to move PrepMoves (both sides' moves of that number), your side is assumed to know its moves: in those positions the search uses PrepPlayerEase instead of PlayerEase. With the default 0 the engine may choose lines that need a series of hard moves from you while you are still in your preparation. Once a line leaves it, your normal PlayerEase (or Style) applies again.

It is decided per position inside the search, from the root's game ply plus the depth, so a line that starts in your prep and leaves it is valued correctly on both sides of the boundary. The player model is loaded when either value is above 0. The `HCE pick` line reports `prep`, `prep_ease` and `in_prep` (whether the root is inside the prep).

First check (CPU build, Maia-1 1900 main net, Maia-1 1500 opponent and player, PlayerEase 0.7, 3,000 nodes, after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6): with PrepMoves 0 the engine picked 4.O-O; with PrepMoves 10 it picked 4.d4, the sharper move, because inside the prep the ease penalty is off.

## 8. Deep analysis in the GUI (step 1: game review, step 2: deepening, step 3: prep summary)

Design: [Deep analysis mode: design](https://claude.ai/artifact/GEJRmBoephpib6VNNucaSE). Code: `gui/src/renderer/86_deep.js`; test without a window: `gui/tests/deep_test.js`.

- Analysis > Deep analysis of this game (Ctrl+Shift+D), or the Deep analysis button in the human view. A dialog asks for your side, the opponent rating (from the PGN's Elo, converted FIDE -> model scale as 2000 + (FIDE - 1800) x 5/6, or fixed), your rating, your prep depth, the style, the time budget and the thresholds, each with an explanation, plus "I want to..." recipes that set them.
- A second engine process (the same lc0 with ExplainMoves, PlayerSide and PrepMoves set) analyses every position of the game and its variations, children before parents (end of each line first, as Lichess's fishnet does), then the critical positions again with more nodes and a deeper Stockfish, then those positions for any extra opponent ratings.
- Results go to `Documents\Human Chess Analyses\<White> - <Black> <Date>.hca` (gzipped JSON): per position, one layer per side, ratings, style and prep depth. A new run reuses what is there and only adds what is missing or deeper. Analysis > Open saved deep analysis reopens it.
- The report: practical-chance and Stockfish curves, counts of hard decisions and mistakes per side, and lists of your missed chances, traps you could have set, must-know moves (your likely move at your rating is worse than Stockfish's best), your hard decisions after your prep, the opponent's mistakes and the hard decisions it survived. Click an item to go to the position.
- Analysis > Export deep analysis as annotated PGN writes the game with comments, symbols and the suggested lines, and copies it to the clipboard.

### Step 2: deepening along likely lines

- Setting "Deepen" (Along likely lines / Off). After the first look the engine grows the tree past the end of the game and of its variations, position by position, always the line most likely to happen first (drop-out expansion by reach probability). At the opponent's turn it adds the replies above "Add opponent replies above (%)" (default 10), at most "...this many per position" (4); at your turn your best answer, plus your likely slip when it is likely enough and loses more than a good move may. A line stops when it is less likely than "Stop a line when..." (3%), after "Add at most (half-moves per line)" (16) or when the time budget ends. Reach is counted from where the line leaves the PGN.
- New positions get the first-look nodes; the second look and the rating layers run over them too. Values are backed up from the deepest positions: at the opponent's turn weighted by Maia's move probabilities, at yours the best move (after your prep mixed with your likely moves by the style's ease weight).
- The engine's moves are variations in the move list (saved in the .hca as `added`, not in your PGN); reopening restores them. The report adds "Likely lines (deepened)": where the game could have gone, the reach, practical chances after deepening vs the first look, and the likely continuation. Must-know moves and opponent mistakes inside added lines are listed too.
- Report buttons: "Go deeper from this position" (deepens below the board position: the PGN's moves for at most the half-move limit, then the added lines further) and "Whole tree one level" (one more half-move under every position). Both reuse the same project file.

### Step 3: prep summary

- A PGN with several games (for example 10 games up to move 15): the game list has "Merge all N games into one tree", and the deep analysis dialog offers the same. Shared moves appear once, differences become variations; games from another start position are skipped. The tree is named "Prep: <file> (N games)".
- The report opens as the **prep summary** when the tree looks like a prep file (merged games, or at least 3 lines); "Show game review" / "Show prep summary" switches. It lists:
  - **Your lines**: every end of the file, named from where it splits off; who chooses the split (the opponent's Maia chance, or your choice); must-know moves inside your prep; the chance that you (after your prep) and the opponent get through the line and its likely continuation without a mistake; your practical chances at the end. One extra opponent column per compared rating.
  - **Where you are likeliest to go wrong**: your turns that the file does not answer inside your prep (its ends, after your prep, after the opponent deviates), ranked by reach x mistake chance, with the likely mistake and the best move.
  - **Traps for the opponent**: opponent turns ranked by reach x mistake chance, with the likely mistake, plus the mistake chance at each compared rating ("works at 1900 but much less at 1700").
  - **Gaps to fill**: opponent moves over the reply threshold inside your prep that the file does not cover, ranked by how often they come x how hard your answer is.
  - **What to prep**: the must-know list.
- Rating comparisons now analyse each position with the same nodes and Stockfish depth as the main layer (so differences come from the rating), and for a prep file every position of the file.
- Export writes the line summary in the PGN header comment and the risks, traps and gaps as comments in place.

### Game review improvements (Melda's testing, 2026-12-07)

- Graph: y-axis 0-100% practical chances with "you better" / "opponent better", move numbers, a readout of the move under the mouse (practical %, Stockfish cp, who is better), click to go there. Red dots = your mistakes, amber = missed chances, green = opponent's mistakes.
- Difficulty strip under the graph: one cell per move in your row or the opponent's, green / amber / red by the chance of finding a good move, framed when the move lost value.
- Overview numbers: positions analysed, engine lines added, deepest line, branching, nodes, time.
- Move tree (fold-out, replaced the search tree map, which was hard to read): an opening-explorer style table. The game runs down the left edge, one row per stretch of moves up to the next point where other moves were analysed; "+N" opens those alternatives, indented, each with its own line. Columns: how likely the first move was, your practical chances and Stockfish's score (with winning chance) after the row, and the nodes and Stockfish depth of that position.
- Key moments: small boards (from your side, the move's squares marked) of up to 8 decisive positions: your mistakes and blunders, missed mates, the opponent's mistakes, a trap you could have set, a missed chance, a must-know move. Each card has the lesson's first sentence and how deeply the position was explored; click it to open that item in the report.
- "Your mistakes" section (lost more than the good-move limit; twice that = blunder), also ?/?? in the export.
- Click an item: details box with every move (good ones marked, chance to play it, practical %, Stockfish, nodes), the search depth and a reliability label, buttons "Show the better line" (adds the engine's likely continuation as a variation), "Show what was played", "Search deeper here" (4x nodes, deeper Stockfish, then deepen below), plus a Reviewed mark and a note saved in the .hca.
- Collapsible sections, N / P to step through items, run history, and a Recent analyses list in the dialog.

### Winning floor and winning chance (Melda's answers, 2026-12-07)

- Stockfish losses in the review are measured in winning-chance points (Lichess's conversion: +3.00 is about 75%), not centipawns: "costs at most N points of winning chance" (default 5) replaces the old centipawn limit. The dialog shows the centipawn equivalent near equality and from +3.00.
- Winning floor (dialog, default +3.00, shown with its winning chance; 0 = off). When Stockfish's best is at or above it: every move staying above it is good (no missed chances listed there), dropping below it is a mistake, allowing a forced mate is a blunder. A missed mate in 10 or less is always listed: as a missed chance when the move played stays above the floor, else as a mistake. No floor when you are worse.
- Deepening above the floor follows your easiest safe move: of the moves Stockfish keeps above the floor, the one you are most likely to play (a mate in 10 or less is played instead). The run also sends WinningFloor to the engine.
- The engine settings page has WinningFloor and WinningFloorEase, with the winning-chance equivalent; the panel's status line says when the winning floor is active.

### Step 4: new ideas for a prep file (prep improvement, GUI 0.8.0)

Built on the questionnaire defaults (2026-12-07):
- Where: every one of your turns inside your prep (up to PrepMoves + 2 when set), plus up to 2 of your moves past where a line leaves your file (the end of a line, or after the opponent deviates).
- Sound: at most 4 points of winning chance below Stockfish's best ("Idea may cost at most"); above the winning floor any move staying above it.
- New idea: a move your file does not have with at least 3 more points of practical score than your file's move (Stockfish's best where the file has none), or one that raises the opponent's mistake chance by at least 10 points without costing practical score.
- Check: during a run, the top ideas are added and the opponent's likely replies (over the reply limit) are followed for 6 half-moves ("Check each idea for"). The idea's value is then backed up from there; "holds" means the gain survived (at least half of it).
- Rank: expected gain = how often the position comes (here the opponent's moves count by the model's chances, also on your file) times the points gained (after the check, the points that survived), plus a quarter of the extra mistake chance. Top N (report size).
- Show: "New ideas" section in the prep summary, under the lines: cards with small boards for the best six (green holds, red does not hold, amber not checked yet), then the list with details. "Add to my prep" adds the idea and its likely replies to the file (saved as `adopted` in the .hca; they stay engine lines for the game's identity but count as your file in the summary). The annotated PGN marks each idea with !? and a comment.
- Ratings: with compared opponent ratings, each idea shows its gain per rating and where it works and where not.
- Settings: "New ideas (prep files)" on/off in the dialog; thresholds under More settings.

## Building

See [README.md](README.md). Upstream Lc0's meson `subprojects/` folder was missing from the fork and has been restored from Lc0 v0.32.1, so a fresh clone builds.
