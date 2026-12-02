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

Further options:
- **SoundnessDepth** (default 14) and **SoundnessTimeMs** (default 2000): how deep and how long Stockfish scores the moves. The time counts against the search's own time.

The floor runs only with an opponent model loaded, a Stockfish path set, and no `searchmoves` or tablebase filter. For the floor, use a plain Stockfish build (for example the official Stockfish 17 or 18). Do not use the modified Stockfish in `stockfish/`, whose opponent model changes its scores.

It fixes a known failure documented in [LC0_PLAN.md](LC0_PLAN.md). In the game-report position, the engine preferred the trap `19...Rd3`, which Stockfish rates +0.12 against +6.33 for `19...Re7`. With the default floor, `19...Rd3` should no longer be a candidate. This is not yet verified on that position.

## 2. Ease / player model (next)

Planned design:
- A third network, the **player model** (`PlayerModelWeights`, `PlayerModelRating`). It is Maia at the user's rating and predicts the engine's own side's moves.
- At the engine's own nodes below the root, the node value becomes `(1 - PlayerEase) × engine value + PlayerEase × player-model expected value`. The engine value is what the search uses today. The player-model expected value is the average of the children's values weighted by the player model's probabilities. **PlayerEase** = 0 is today's engine, and 1 assumes the user plays exactly like Maia at their rating.
- This prefers positions where natural, human moves keep the advantage, which is Hsueh and Ikeda's target-loss idea from Go, expressed inside the search.

## 3. Presets (planned)

A `Style` option will set the weights together: Sound, Coach, Trap, Practical and Custom.

## Building

See [README.md](README.md). Upstream Lc0's meson `subprojects/` folder was missing from the fork and has been restored from Lc0 v0.32.1, so a fresh clone builds.
