"use strict";

// Human Chess GUI: deep analysis mode.
//
// Design: https://claude.ai/artifact/GEJRmBoephpib6VNNucaSE (step 1: game review).
//
// A run takes the game in the GUI (with its variations) and analyses every
// position with a second copy of the engine, so the live analysis is not
// disturbed. Like Lichess's fishnet, it goes from the end of each line back to
// the start. Then it looks again, with more nodes and a deeper Stockfish, at
// the positions that matter (hot spots), and at those positions for any extra
// opponent ratings to compare. Every result is stored by position in a project
// file (.hca, gzipped JSON), one layer per set of ratings and settings, so a
// project can be reopened, deepened or re-run with other ratings later.
//
// The report and the PGN comments are built from the engine's numbers only,
// with fixed sentence templates: no language model.
//
// The first part of this file (DeepCore, DeepEngine) does not touch the page,
// so tests can run it in Node (gui/tests). The view (NewDeepView) draws into
// the human view panel.

const DEEP_FORMAT = "human-chess-analysis";
const DEEP_VERSION = 1;

const DEEP_BUDGETS = {
	Quick: {minutes: 5, fast_nodes: 800, deep_mult: 4, sf_fast: 12, sf_deep: 16,
		help: "About 5 minutes for a game: a first look at every position, and a short second look at the critical ones."},
	Normal: {minutes: 30, fast_nodes: 3000, deep_mult: 8, sf_fast: 14, sf_deep: 20,
		help: "About 30 minutes at most: a reliable review. The usual choice."},
	Overnight: {minutes: 480, fast_nodes: 10000, deep_mult: 10, sf_fast: 16, sf_deep: 24,
		help: "Up to 8 hours: the most reliable numbers. Leave the computer on."},
};

const DEEP_DEFAULTS = {
	side: "White",
	opp_rating_source: "PGN headers",
	opp_rating: 1900,
	my_rating: 1900,
	compare_ratings: "",
	prep_moves: 15,
	style: "Practical",
	budget: "Normal",
	flag_points: 5,
	flag_win: 5,
	win_floor: 300,
	trap_points: 15,
	good_points: 10,
	hard_share: 40,
	top_n: 10,
	ideas: "Look for new ideas",
	idea_win: 4,
	idea_points: 3,
	idea_trap: 10,
	idea_plies: 6,
	deepen: "Along likely lines",
	stop_below: 3,
	reply_min: 10,
	reply_max: 4,
	max_plies: 16,
	fast_nodes: "",
	deep_mult: "",
	sf_fast: "",
	sf_deep: "",
};

// The dialog. Every setting explains itself; "group" puts the rarely changed
// ones under "More settings".

const DEEP_SETTINGS = [
	{key: "side", label: "I play", kind: "choice", choices: ["White", "Black"],
		help: "Your side. The opponent model (Maia) plays the other side; your own moves are judged with the player model at your rating."},
	{key: "opp_rating_source", label: "Opponent rating from", kind: "choice", choices: ["PGN headers", "Fixed"],
		help: "PGN headers: the opponent's Elo from the game (converted from FIDE to the model's scale), or the fixed value below if the game has none. Fixed: always the value below."},
	{key: "opp_rating", label: "Opponent rating (model scale)", kind: "rating",
		help: "Used when the source is Fixed, or the PGN has no rating. Maia's scale is Lichess-like: FIDE 1800 to 2400 is about 2000 to 2500 here."},
	{key: "my_rating", label: "My rating (model scale)", kind: "rating",
		help: "How strong the engine assumes you are when it asks whether you would find a move."},
	{key: "compare_ratings", label: "Also compare opponent ratings", kind: "text", placeholder: "e.g. 1800, 2200",
		help: "Optional. The critical positions are analysed again for these opponent ratings, so the report shows where a trap works at one level but not another. Each rating adds about a quarter of the run's time."},
	{key: "prep_moves", label: "My prep goes to move", kind: "number", min: 0, max: 60, step: 1,
		help: "Up to this move you are assumed to know your moves: hard moves there are listed as must-know moves, not as risks, and the engine may choose lines that need precise play from you. After it, your rating decides. 0 = no prep."},
	{key: "style", label: "Engine style", kind: "choice", choices: ["Trap", "Practical", "Coach", "Sound", "Custom"],
		help: "The engine's style for this analysis (as in Engine settings). Custom uses your saved ease weight and soundness floor."},
	{key: "budget", label: "Time budget", kind: "choice", choices: ["Quick", "Normal", "Overnight"],
		help: "How long the run may take. When the time is up, everything done so far is saved, and the next run continues from there."},
	{key: "win_floor", label: "Winning floor (cp)", kind: "number", min: 0, max: 2000, step: 50, equiv: "cp",
		help: "When Stockfish's best move is at least this good for you, every move that stays at or above it counts as good: a win is a win. The review then prefers easy safe moves over sharp ones; dropping below the floor is a mistake, allowing a forced mate a blunder, and a missed mate in 10 or less is always listed. The deepening follows the safe move you are most likely to play, and the engine gets the same floor (WinningFloor). 0 = off. Not used when you are worse."},
	{key: "deepen", label: "Deepen", kind: "choice", choices: ["Along likely lines", "Off"],
		help: "Along likely lines: after the first look, the engine adds the opponent's likely replies and your answers past the end of the game (or deviations inside it), position by position, always the line most likely to happen first, until the lines become unlikely or the time is up. Off: only the moves in the PGN."},
	{key: "stop_below", label: "Stop a line when it is less likely than (%)", kind: "number", min: 0.1, max: 50, step: 0.5, group: "deepen",
		help: "Chance of reaching the position from where the line leaves your PGN, multiplying the opponent's move probabilities (and your own for your likely slips). 3% means: about 1 game in 33 that reaches the branching point gets there. Lower = more lines, slower."},
	{key: "reply_min", label: "Add opponent replies above (%)", kind: "number", min: 1, max: 100, step: 1, group: "deepen",
		help: "Which opponent moves get their own branch. 10% catches the realistic tries; 5% also the surprising ones (useful against stronger opponents)."},
	{key: "reply_max", label: "...at most this many per position", kind: "number", min: 1, max: 10, step: 1, group: "deepen",
		help: "The likeliest replies first."},
	{key: "max_plies", label: "Add at most (half-moves per line)", kind: "number", min: 1, max: 80, step: 1, group: "deepen",
		help: "How far past the PGN a line may grow in one run. Running again continues deeper."},
	{key: "ideas", label: "New ideas (prep files)", kind: "choice", choices: ["Look for new ideas", "Off"],
		help: "For a prep file: look for sound moves your file does not have that are harder for the opponent to answer (more practical score, or a trap), check each against the opponent's likely replies, and list them by expected gain. Only used when the PGN is a prep file."},
	{key: "idea_win", label: "Idea may cost at most (winning-chance points)", kind: "number", min: 0, max: 50, step: 1, group: "more", equiv: "win",
		help: "How sound a new idea must be: at most this many points of winning chance below Stockfish's best (above the winning floor, any move staying above it). Looser than for flagging your moves, so speculative tries can show up."},
	{key: "idea_points", label: "Idea gains at least (points)", kind: "number", min: 0, max: 50, step: 1, group: "more",
		help: "A move counts as a new idea when it gives at least this many more points of practical score than your file's move (or Stockfish's best where your file has none)..."},
	{key: "idea_trap", label: "...or raises the opponent's mistake chance by (points)", kind: "number", min: 0, max: 100, step: 1, group: "more",
		help: "...or when the opponent goes wrong at least this many percentage points more often after it."},
	{key: "idea_plies", label: "Check each idea for (half-moves)", kind: "number", min: 0, max: 20, step: 1, group: "more",
		help: "After finding an idea, the engine follows the opponent's likely replies (above the reply limit) for this many half-moves, so an idea that only works against one reply shows as such. 0 = no check."},
	{key: "flag_points", label: "Flag my move when a better one gains (points)", kind: "number", min: 1, max: 50, step: 1, group: "more",
		help: "Practical score is your expected result in % against this opponent. A move is flagged when another sound move scores at least this many points more."},
	{key: "flag_win", label: "...and costs at most (winning-chance points) by Stockfish", kind: "number", min: 0, max: 50, step: 1, group: "more", equiv: "win",
		help: "The better move may cost at most this many points of winning chance against Stockfish's best (Stockfish's score turned into a winning chance, as Lichess does). Winning chance rather than centipawns, because +6.00 against +5.00 hardly matters while 0.00 against +1.00 does. Raise it to accept riskier practical ideas, lower it to stay close to Stockfish."},
	{key: "trap_points", label: "Count a trap when mistake chance rises by (points)", kind: "number", min: 1, max: 100, step: 1, group: "more",
		help: "A move is a missed trap when it raises the opponent's chance of a mistake by at least this many percentage points over the move played."},
	{key: "good_points", label: "Good move loses at most (points)", kind: "number", min: 1, max: 50, step: 1, group: "more",
		help: "A move counts as good when it loses at most this many points of practical score against the best move. Lichess calls 10 an inaccuracy, 20 a mistake, 30 a blunder."},
	{key: "hard_share", label: "Hard decision when good moves are below (%)", kind: "number", min: 1, max: 100, step: 5, group: "more",
		help: "A turn is a hard decision when a player of that rating finds a good move less often than this."},
	{key: "top_n", label: "Report size (items per list)", kind: "number", min: 1, max: 50, step: 1, group: "more",
		help: "How many critical moments, traps and must-know moves each list shows."},
	{key: "fast_nodes", label: "First look: nodes per position", kind: "number", min: 100, max: 1000000, step: 100, group: "more", placeholder: "from budget",
		help: "Leave empty to take it from the time budget. More nodes = more reliable, slower."},
	{key: "deep_mult", label: "Second look: times more nodes", kind: "number", min: 1, max: 100, step: 1, group: "more", placeholder: "from budget",
		help: "Leave empty to take it from the time budget."},
	{key: "sf_fast", label: "Stockfish depth, first look", kind: "number", min: 6, max: 40, step: 1, group: "more", placeholder: "from budget",
		help: "Leave empty to take it from the time budget."},
	{key: "sf_deep", label: "Stockfish depth, second look", kind: "number", min: 6, max: 50, step: 1, group: "more", placeholder: "from budget",
		help: "Leave empty to take it from the time budget."},
];

// "I want to..." buttons: they set the values for you. First guesses, to be
// tuned on real games (design doc, step 5).

const DEEP_RECIPES = [
	{id: "risk", label: "Take more risk for practical chances",
		values: {style: "Trap", flag_win: 8, flag_points: 3, trap_points: 10},
		text: "Style Trap, accepts ideas up to 8 winning-chance points (about 0.90 pawns near equality) below Stockfish's best, flags smaller practical gains."},
	{id: "stable", label: "Build a stable advantage",
		values: {style: "Coach", flag_win: 3, win_floor: 250, flag_points: 5, trap_points: 25},
		text: "Style Coach: prefers positions where your natural moves keep the advantage, instead of positions that rely on one mistake; the winning floor starts at +2.50."},
	{id: "theory", label: "Stay close to theory",
		values: {style: "Sound", flag_win: 2, flag_points: 5, trap_points: 20},
		text: "Style Sound: only ideas within 2 winning-chance points (about 0.20 pawns near equality) of Stockfish's best."},
	{id: "weak", label: "Find where I am weakest",
		values: {style: "Practical", hard_share: 50, good_points: 8},
		text: "Counts more of your turns as hard decisions, so the report shows where a bad day would hurt."},
	{id: "stronger", label: "Prepare for a stronger opponent",
		values: {style: "Sound", trap_points: 20},
		text: "Fewer speculative traps. Also raise the opponent rating above, or add higher ratings to compare."},
];

// ------------------------------------------------------------------------------------------------
// Small helpers

function DeepKey(board) {				// A position without the move counters.
	return board.fen(true).split(" ").slice(0, 4).join(" ");
}

function DeepFideToModel(fide) {		// FIDE Elo -> Maia's Lichess-like scale (design: FIDE 1800-2400 = 2000-2500).
	return Math.round(Math.max(800, Math.min(3000, 2000 + (fide - 1800) * 5 / 6)));
}

function DeepPoints(q) {				// Q (-1..1) -> points of practical score (0..100).
	return (q + 1) * 50;
}

function DeepQ(d) {						// A move's practical value: the engine's Q, or Stockfish's score where unsearched.
	if (!d) return null;
	if (typeof d.q === "number") return d.q;
	if (typeof d.sf === "number") return QfromPawns(d.sf / 100);
	return null;
}

// Stockfish's score (cp, mates as +-(10000 - N)) -> winning chance 0..100, as Lichess does.
function DeepWin(cp) {
	if (typeof cp !== "number") return null;
	if (cp >= 9900) return 100;
	if (cp <= -9900) return 0;
	return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

function DeepMateIn(cp) {				// Mate in N moves: N > 0 you mate, N < 0 you are mated; null if no mate.
	if (typeof cp !== "number") return null;
	if (cp >= 9900) return Math.max(1, 10000 - cp);
	if (cp <= -9900) return -Math.max(1, 10000 + cp);
	return null;
}

function DeepWinLoss(best_cp, cp) {		// Winning-chance points lost against Stockfish's best.
	let a = DeepWin(best_cp), b = DeepWin(cp);
	return a === null || b === null ? null : Math.max(0, a - b);
}

function DeepCpForPoints(points, from = 0) {	// Centipawns that cost this many winning-chance points, starting from a score.
	let w = DeepWin(from) - points;
	if (w <= 0) return 2000;
	let x = w / 50 - 1;
	let cp = Math.log((1 + x) / (1 - x)) / 0.00368208;
	return Math.round(from - cp);
}

function DeepEval(cp) {					// "+3.00 (75%)" or "mate in 4".
	if (typeof cp !== "number") return "?";
	let m = DeepMateIn(cp);
	if (m !== null) return m > 0 ? `mate in ${m}` : `mated in ${-m}`;
	return `${DeepPawns(cp)} (${Math.round(DeepWin(cp))}%)`;
}

function DeepPct(x) {
	return typeof x === "number" && Number.isFinite(x) ? `${Math.round(x * 100)}%` : "?";
}

function DeepPawns(cp) {
	if (typeof cp !== "number") return "?";
	if (Math.abs(cp) >= 9900) {			// A mate: +-(10000 - N).
		let n = 10000 - Math.abs(cp);
		return (cp > 0 ? "+M" : "-M") + (n > 0 && n < 100 ? n : "");
	}
	let p = cp / 100;
	return (p > 0 ? "+" : "") + p.toFixed(2);
}

function DeepSan(board, move) {
	try {
		return board.nice_string(board.c960_castling_converter(move));
	} catch (err) {
		return move;
	}
}

function DeepEscape(s) {
	return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function DeepMoveLabel(board, san) {	// "14.Rd1" or "14...Nxe4"
	return `${board.fullmove}${board.active === "w" ? "." : "..."}${san}`;
}

function DeepMainLine(root) {			// The game's identity: start position and main line.
	let moves = [];
	let node = root;
	while (node.children.length && !node.children[0].deep_added) {	// The engine's added lines are not the game.
		node = node.children[0];
		moves.push(node.move);
	}
	return root.board.fen(true) + " | " + moves.join(" ");
}

function DeepStyleEase(r) {			// The style's ease weight, for valuing your turns after your prep.
	let presets = {Trap: 0, Practical: 0.35, Coach: 0.7, Sound: 0.5};
	return presets[r.style] !== undefined ? presets[r.style] : (typeof r.custom_ease === "number" ? r.custom_ease : 0.35);
}

// ------------------------------------------------------------------------------------------------
// DeepEngine: a second copy of the engine, run position by position.

function DeepEngine(exe, args, cwd) {

	let eng = Object.create(null);
	eng.exe = exe;
	eng.args = args || [];
	eng.cwd = cwd;
	eng.proc = null;
	eng.waiting = [];				// [{test, resolve, reject}] for uciok / readyok
	eng.search = null;				// {batch, final, status, resolve, reject, timer}
	eng.log = [];					// Last lines, for error messages.
	eng.dead = false;

	eng.start = function(options) {
		return new Promise((resolve, reject) => {
			try {
				this.proc = child_process.spawn(this.exe, this.args, {cwd: this.cwd || path.dirname(this.exe)});
			} catch (err) {
				reject(new Error(`Could not start the engine: ${err}`));
				return;
			}
			let rest = "";
			this.proc.stdout.on("data", (chunk) => {
				rest += chunk.toString();
				let lines = rest.split("\n");
				rest = lines.pop();
				for (let line of lines) this.on_line(line.trim());
			});
			this.proc.stderr.on("data", (chunk) => {
				for (let line of chunk.toString().split("\n")) if (line.trim()) this.remember("stderr: " + line.trim());
			});
			this.proc.on("error", (err) => this.on_exit(`Engine error: ${err}`));
			this.proc.on("exit", (code) => this.on_exit(`The engine stopped (exit code ${code}).`));
			this.wait_for(l => l === "uciok", 60000).then(() => {
				for (let [name, value] of Object.entries(options || {})) {
					this.send(`setoption name ${name} value ${value}`);
				}
				return this.ready();
			}).then(resolve, reject);
			this.send("uci");
		});
	};

	eng.remember = function(line) {
		this.log.push(line);
		if (this.log.length > 30) this.log.shift();
	};

	eng.send = function(msg) {
		if (!this.proc || this.dead) return;
		try {
			this.proc.stdin.write(msg + "\n");
		} catch (err) {
			this.on_exit(`Could not talk to the engine: ${err}`);
		}
	};

	eng.wait_for = function(test, timeout_ms) {
		return new Promise((resolve, reject) => {
			let w = {test, resolve, reject};
			w.timer = setTimeout(() => {
				this.waiting = this.waiting.filter(x => x !== w);
				reject(new Error("The engine did not answer in time."));
			}, timeout_ms);
			this.waiting.push(w);
		});
	};

	eng.ready = function() {
		let p = this.wait_for(l => l === "readyok", 120000);
		this.send("isready");
		return p;
	};

	eng.setoption = function(name, value) {
		this.send(`setoption name ${name} value ${value}`);
	};

	eng.on_line = function(line) {
		if (!line) return;
		if (!line.startsWith("info") || line.startsWith("info string")) this.remember(line);
		for (let w of this.waiting.slice()) {
			if (w.test(line)) {
				clearTimeout(w.timer);
				this.waiting = this.waiting.filter(x => x !== w);
				w.resolve(line);
			}
		}
		let s = this.search;
		if (!s) return;
		if (line.startsWith("info string HCE move ")) {
			try {
				let o = JSON.parse(line.slice(21));
				s.batch[o.m] = o;
			} catch (err) {}
		} else if (line.startsWith("info string HCE pick ")) {
			try {
				s.final = {moves: s.batch, pick: JSON.parse(line.slice(21))};
			} catch (err) {}
			s.batch = Object.create(null);
		} else if (line.startsWith("info string HCE status ")) {
			try {
				s.status = JSON.parse(line.slice(23));
				if (s.on_status) s.on_status(s.status);
			} catch (err) {}
		} else if (line.startsWith("bestmove")) {
			this.search = null;
			clearTimeout(s.timer);
			if (s.final) {
				s.resolve(s.final);
			} else {
				s.reject(new Error("The engine sent no explanation. Is it the human-centred engine, with an opponent model loaded?"));
			}
		}
	};

	eng.on_exit = function(msg) {
		if (this.dead) return;
		this.dead = true;
		let err = new Error(`${msg} Last engine output: ${this.log.slice(-5).join(" | ")}`);
		for (let w of this.waiting) {
			clearTimeout(w.timer);
			w.reject(err);
		}
		this.waiting = [];
		if (this.search) {
			clearTimeout(this.search.timer);
			this.search.reject(err);
			this.search = null;
		}
	};

	// position: the "position ..." command. Resolves to {moves, pick}.
	eng.analyse = function(position, nodes, timeout_ms, on_status) {
		return new Promise((resolve, reject) => {
			if (this.dead) {
				reject(new Error("The engine is not running."));
				return;
			}
			let s = {batch: Object.create(null), final: null, status: null, resolve, reject, on_status};
			s.timer = setTimeout(() => this.send("stop"), timeout_ms);		// Then bestmove ends it.
			this.search = s;
			this.send(position);
			this.send(`go nodes ${nodes}`);
		});
	};

	eng.stop = function() {
		this.send("stop");
	};

	eng.quit = function() {
		if (!this.proc) return;
		this.send("quit");
		let proc = this.proc;
		setTimeout(() => {
			try { proc.kill(); } catch (err) {}
		}, 2000);
		this.dead = true;
	};

	return eng;
}

// ------------------------------------------------------------------------------------------------
// DeepCore: projects, runs, reports and PGN export. No page access.

const DeepCore = {

	new_project: function(root, settings) {
		return {
			format: DEEP_FORMAT,
			version: DEEP_VERSION,
			created: new Date().toISOString(),
			updated: new Date().toISOString(),
			source_pgn: make_pgn_string(root),
			tags: Object.assign({}, root.tags || {}),	// All PGN tags (the PGN writer keeps only 7; Elo is needed).
			game_id: DeepMainLine(root),
			added: [],							// Lines the engine added: move lists from the root.
			settings: Object.assign({}, settings),
			positions: Object.create(null),		// key -> {fen, layers: {layer: entry}}
			runs: [],
			notes: Object.create(null),
		};
	},

	save: function(project, filepath) {
		project.updated = new Date().toISOString();
		let zlib = require("zlib");
		fs.mkdirSync(path.dirname(filepath), {recursive: true});
		let tmp = filepath + ".tmp";
		fs.writeFileSync(tmp, zlib.gzipSync(Buffer.from(JSON.stringify(project))));
		fs.renameSync(tmp, filepath);
	},

	load: function(filepath) {
		let zlib = require("zlib");
		let buf = fs.readFileSync(filepath);
		let text = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf).toString() : buf.toString();
		let project = JSON.parse(text);
		if (project.format !== DEEP_FORMAT) throw new Error("This is not a Human Chess GUI analysis file.");
		if (project.version > DEEP_VERSION) throw new Error("This analysis file was made by a newer version of the GUI.");
		return project;
	},

	// The game tree with the engine's added lines, as Nibbler nodes.
	build_tree: function(project) {
		let root = LoadPGNRecord(PreParsePGN(Buffer.from(project.source_pgn)));
		this.restore_tags(root, project);
		this.add_lines(root, project);
		this.mark_adopted(root, project);
		return root;
	},

	// Ideas you added to your prep (project.adopted, lists of moves from the start):
	// they stay engine lines for the game's identity, but count as your file.
	mark_adopted: function(root, project) {
		for (let line of project.adopted || []) {
			let node = root;
			for (let m of line) {
				node = node.children.find(c => c.move === m);
				if (!node) break;
				if (node.deep_added) node.deep_adopted = true;
			}
		}
	},

	adopt: function(project, root, node, layer, plies = 6) {
		let line = [node].concat(this.likely_line(node, project, layer, plies));
		let last = line[line.length - 1];
		project.adopted = project.adopted || [];
		project.adopted.push(last.history());
		this.mark_adopted(root, project);
		return line;
	},

	// Puts back the tags the PGN writer drops (WhiteElo, BlackElo, ...). Files made
	// before the tags were saved get the opponent's Elo back from the run's settings.
	restore_tags: function(root, project) {
		if (!root.tags) root.tags = Object.create(null);
		for (let [k, v] of Object.entries(project.tags || {})) {
			if (!root.tags[k]) root.tags[k] = v;
		}
		let st = project.settings || {};
		let m = /FIDE (\d+)/.exec(st.opp_rating_note || "");
		if (m && !project.tags) {
			let key = st.side === "Black" ? "WhiteElo" : "BlackElo";
			if (!root.tags[key]) root.tags[key] = m[1];
		}
	},

	add_lines: function(root, project) {
		for (let line of project.added || []) {
			let node = root;
			for (let m of line) {
				if (node.board.illegal(m)) break;
				let existed = node.children.some(c => c.move === m);
				node = node.make_move(m);
				if (!existed) node.deep_added = true;
			}
		}
	},

	file_pgn: function(root) {				// The PGN without the engine's lines.
		let saved = [];
		let strip = (node) => {
			let keep = node.children.filter(c => !c.deep_added);
			if (keep.length !== node.children.length) {
				saved.push([node, node.children]);
				node.children = keep;
			}
			for (let c of node.children) strip(c);
		};
		strip(root);
		try {
			return make_pgn_string(root);
		} finally {
			for (let [node, children] of saved) node.children = children;
		}
	},

	game_id: function(project) {
		if (!project.game_id) project.game_id = DeepMainLine(LoadPGNRecord(PreParsePGN(Buffer.from(project.source_pgn))));
		return project.game_id;
	},

	default_filename: function(root) {
		let t = root.tags || {};
		let clean = s => String(UnsafeStringHTML(s || "")).replace(/[^A-Za-z0-9 ,.'_-]+/g, "").trim() || "Unknown";
		let date = clean(t.Date || DateString(new Date())).replace(/\?/g, "");
		return `${clean(t.White)} - ${clean(t.Black)} ${date}.hca`.replace(/\s+/g, " ");
	},

	// The ratings and settings a run uses, all in one object.
	resolve_settings: function(s, root) {
		let r = Object.assign({}, DEEP_DEFAULTS, s);
		let b = DEEP_BUDGETS[r.budget] || DEEP_BUDGETS.Normal;
		let num = (v, d) => {
			let n = parseFloat(v);
			return Number.isFinite(n) ? n : d;
		};
		r.fast_nodes = Math.round(num(r.fast_nodes, b.fast_nodes));
		r.deep_mult = num(r.deep_mult, b.deep_mult);
		r.sf_fast = Math.round(num(r.sf_fast, b.sf_fast));
		r.sf_deep = Math.round(num(r.sf_deep, b.sf_deep));
		r.minutes = b.minutes;
		for (let k of ["opp_rating", "my_rating", "prep_moves", "flag_points", "flag_win", "win_floor", "trap_points", "good_points", "hard_share", "top_n", "idea_win", "idea_points", "idea_trap", "idea_plies",
			"stop_below", "reply_min", "reply_max", "max_plies"]) {
			r[k] = num(r[k], DEEP_DEFAULTS[k]);
		}
		r.opp_rating_used = r.opp_rating;
		r.opp_rating_note = "fixed";
		if (r.opp_rating_source === "PGN headers" && root && root.tags) {
			let tag = r.side === "White" ? root.tags.BlackElo : root.tags.WhiteElo;
			let elo = parseInt(tag, 10);
			if (Number.isFinite(elo) && elo > 0) {
				r.opp_rating_used = DeepFideToModel(elo);
				r.opp_rating_note = `from the PGN: FIDE ${elo}`;
			} else {
				r.opp_rating_note = "the PGN has no rating, so the fixed value";
			}
		}
		r.compare = String(r.compare_ratings || "").split(/[ ,;]+/).map(x => parseInt(x, 10))
			.filter(x => Number.isFinite(x) && x >= 500 && x <= 3000 && x !== r.opp_rating_used);
		r.compare = Array.from(new Set(r.compare)).slice(0, 6);
		return r;
	},

	layer_key: function(r, opp_rating) {
		return [r.side, `opp ${Math.round(opp_rating)}`, `me ${Math.round(r.my_rating)}`, r.style, `prep ${r.prep_moves}`].join(" | ");
	},

	engine_options: function(r, opp_rating, sf_depth) {
		return {
			ExplainMoves: "true",
			PlayerSide: r.side,
			OpponentModelRating: opp_rating,
			OpponentModelOwnRating: r.my_rating,
			Style: r.style,
			PrepMoves: r.prep_moves,
			PrepPlayerEase: 0,
			ExplainGoodLoss: r.good_points,
			ExplainHardShare: r.hard_share,
			SoundnessDepth: sf_depth,
			SoundnessTimeMs: Math.max(5000, sf_depth * 1500),
			WinningFloor: Math.round(r.win_floor),
		};
	},

	// Every position of the tree that can be analysed, children before parents
	// ("end of each line first"), each position once.
	collect: function(root) {
		let out = [];
		let seen = new Set();
		let visit = (node) => {
			for (let child of node.children) visit(child);
			if (node.terminal_reason() !== "") return;
			let key = DeepKey(node.board);
			if (seen.has(key)) return;
			seen.add(key);
			out.push({node, key});
		};
		visit(root);
		return out;
	},

	position_command: function(node) {
		let root_fen = node.get_root().board.fen(true);
		let setup = root_fen === "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1" ? "startpos" : `fen ${root_fen}`;
		let moves = node.history_old_format();
		return moves.length ? `position ${setup} moves ${moves.join(" ")}` : `position ${setup}`;
	},

	entry: function(project, key, layer) {
		let p = project.positions[key];
		return p && p.layers ? p.layers[layer] || null : null;
	},

	store: function(project, node, layer, nodes, sf_depth, result) {
		let key = DeepKey(node.board);
		let p = project.positions[key];
		if (!p) {
			p = project.positions[key] = {fen: node.board.fen(true), layers: Object.create(null)};
		}
		let old = p.layers[layer];
		if (old && old.n > nodes) return;			// Keep the deeper look.
		let moves = Object.create(null);
		for (let [m, d] of Object.entries(result.moves)) {
			let o = Object.assign({}, d);
			delete o.lim;
			moves[node.board.c960_castling_converter(m)] = o;
		}
		let pick = Object.assign({}, result.pick);
		for (let k of ["m", "sf", "lc0", "likely"]) {
			if (typeof pick[k] === "string") pick[k] = node.board.c960_castling_converter(pick[k]);
		}
		p.layers[layer] = {n: nodes, sfd: sf_depth, at: new Date().toISOString(),
			turn: pick.turn === "opp" ? "opp" : "me", pick, moves};
	},

	// A run. ctx: {project, root, settings (resolved), make_engine(options) -> DeepEngine started,
	// on_progress(info), should_stop() -> bool}. Resolves to a summary.
	run: async function(ctx) {

		let r = ctx.settings;
		let project = ctx.project;
		let layer = this.layer_key(r, r.opp_rating_used);
		let started = Date.now();
		let deadline = started + r.minutes * 60000;
		let positions = this.collect(ctx.root);
		let run = {layer, settings: Object.assign({}, r), started: new Date().toISOString(), done: 0, phase: "", stopped: null};
		project.runs.push(run);
		project.settings = Object.assign({}, r);

		let deep_nodes = Math.round(r.fast_nodes * r.deep_mult);
		let timeout = n => Math.max(60000, n * 30 + r.sf_deep * 4000);
		let progress = (phase, i, total, extra) => {
			run.phase = phase;
			if (ctx.on_progress) ctx.on_progress(Object.assign({phase, i, total, elapsed: Date.now() - started, deadline}, extra || {}));
		};
		let out_of_time = () => {
			if (ctx.should_stop && ctx.should_stop()) { run.stopped = "by you"; return true; }
			if (Date.now() > deadline) { run.stopped = "time budget used up"; return true; }
			return false;
		};

		let eng = await ctx.make_engine(this.engine_options(r, r.opp_rating_used, r.sf_fast));

		try {
			// 0. "Search deeper here": the chosen position with 4x the nodes it had and a deeper Stockfish.
			if (ctx.boost && ctx.from && ctx.from.terminal_reason() === "") {
				let key = DeepKey(ctx.from.board);
				let old = this.entry(project, key, layer);
				let n = Math.max(deep_nodes, (old ? old.n : r.fast_nodes) * 4);
				let sfd = Math.max(r.sf_deep, (old && old.sfd ? old.sfd : r.sf_fast) + 2);
				eng.setoption("SoundnessDepth", sfd);
				eng.setoption("SoundnessTimeMs", Math.max(5000, sfd * 1500));
				await eng.ready();
				progress("deeper look at this position", 0, 1, {key});
				let res = await eng.analyse(this.position_command(ctx.from), n, timeout(n) * 2);
				this.store(project, ctx.from, layer, n, sfd, res);
				run.done++;
				run.boosted = {key, nodes: n, sf: sfd};
				eng.setoption("SoundnessDepth", r.sf_fast);
				eng.setoption("SoundnessTimeMs", Math.max(5000, r.sf_fast * 1500));
				await eng.ready();
			}

			// 1. First look, end of each line first.
			let todo = positions.filter(x => { let e = this.entry(project, x.key, layer); return !e || e.n < r.fast_nodes; });
			for (let i = 0; i < todo.length; i++) {
				if (out_of_time()) break;
				progress("first look", i, todo.length, {key: todo[i].key});
				let res = await eng.analyse(this.position_command(todo[i].node), r.fast_nodes, timeout(r.fast_nodes));
				this.store(project, todo[i].node, layer, r.fast_nodes, r.sf_fast, res);
				run.done++;
			}

			// 2. Deepen along the likely lines.
			if (!run.stopped && (r.deepen !== "Off" || ctx.mode === "here" || ctx.mode === "level")) {
				run.added = await this.deepen(ctx, eng, layer, out_of_time, progress, timeout);
			}

			// 2b. New ideas for a prep file: each idea's position and the opponent's
			// likely replies to it, idea_plies half-moves deep.
			if (!run.stopped && r.ideas !== "Off" && r.idea_plies > 0 && ctx.mode !== "here" && ctx.mode !== "level" && this.looks_like_prep(ctx.root)) {
				let found = this.ideas(project, ctx.root, r, layer).slice(0, r.top_n);
				run.ideas = found.length;
				for (let i = 0; i < found.length; i++) {
					if (out_of_time()) break;
					let x = found[i];
					progress("checking new ideas", i, found.length, {key: DeepKey(x.node.board)});
					let existed = x.node.children.some(c => c.move === x.move);
					let child = x.node.make_move(x.move);
					if (!existed) {
						child.deep_added = true;
						project.added.push(child.history());
					}
					if (child.terminal_reason() === "" && !this.entry(project, DeepKey(child.board), layer)) {
						let res = await eng.analyse(this.position_command(child), r.fast_nodes, timeout(r.fast_nodes));
						this.store(project, child, layer, r.fast_nodes, r.sf_fast, res);
						run.done++;
					}
					let sub = Object.assign({}, ctx, {from: child, mode: "here", settings: Object.assign({}, r, {max_plies: r.idea_plies})});
					run.added = (run.added || 0) + await this.deepen(sub, eng, layer, out_of_time, progress, timeout);
				}
			}

			// 3. Second look at the hot spots, deeper Stockfish.
			let hot = run.stopped ? [] : this.hot_spots(project, ctx.root, r, layer);
			let hot_todo = hot.filter(x => { let e = this.entry(project, x.key, layer); return !e || e.n < deep_nodes; });
			if (hot_todo.length && !run.stopped) {
				eng.setoption("SoundnessDepth", r.sf_deep);
				eng.setoption("SoundnessTimeMs", Math.max(5000, r.sf_deep * 1500));
				await eng.ready();
			}
			for (let i = 0; i < hot_todo.length; i++) {
				if (out_of_time()) break;
				progress("second look", i, hot_todo.length, {key: hot_todo[i].key});
				let res = await eng.analyse(this.position_command(hot_todo[i].node), deep_nodes, timeout(deep_nodes));
				this.store(project, hot_todo[i].node, layer, deep_nodes, r.sf_deep, res);
				run.done++;
			}

			// 4. The hot spots again for the other opponent ratings (for a prep
			// file also every position of the file, for the per-line comparison).
			let compare_set = hot;
			if (r.compare.length && this.looks_like_prep(ctx.root)) {
				let seen = new Set(hot.map(x => x.key));
				compare_set = hot.concat(positions.filter(x => !seen.has(x.key)));
			}
			for (let rating of r.compare) {
				if (run.stopped) break;
				let other = this.layer_key(r, rating);
				eng.setoption("OpponentModelRating", rating);
				eng.setoption("SoundnessDepth", r.sf_fast);
				eng.setoption("SoundnessTimeMs", Math.max(5000, r.sf_fast * 1500));
				await eng.ready();
				let cur_sfd = r.sf_fast;
				// The same number of nodes as the main layer, so differences come from the rating, not from search depth.
				let nodes_for = x => { let e = this.entry(project, x.key, layer); return e ? e.n : r.fast_nodes; };
				let list = compare_set.filter(x => { let e = this.entry(project, x.key, other); return !e || e.n < nodes_for(x); });
				for (let i = 0; i < list.length; i++) {
					if (out_of_time()) break;
					progress(`opponent ${rating}`, i, list.length, {key: list[i].key});
					let n = nodes_for(list[i]);
					let me = this.entry(project, list[i].key, layer);
					let sfd = me && me.sfd ? me.sfd : r.sf_fast;
					if (sfd !== cur_sfd) {
						eng.setoption("SoundnessDepth", sfd);
						eng.setoption("SoundnessTimeMs", Math.max(5000, sfd * 1500));
						await eng.ready();
						cur_sfd = sfd;
					}
					let res = await eng.analyse(this.position_command(list[i].node), n, timeout(n));
					this.store(project, list[i].node, other, n, sfd, res);
					run.done++;
				}
			}
		} finally {
			eng.quit();
		}

		run.finished = new Date().toISOString();
		run.seconds = Math.round((Date.now() - started) / 1000);
		return run;
	},

	// Moves to add below an analysed position: the opponent's likely replies,
	// or your best practical move plus your likely slip. Each with its chance.
	expansion: function(node, entry, r, alternatives = false) {
		let out = [];
		let have = new Set(node.children.map(c => c.move));
		if (entry.turn === "opp") {
			let list = Object.entries(entry.moves).filter(([m, d]) => typeof d.p === "number" && d.p * 100 >= r.reply_min)
				.sort((a, b) => b[1].p - a[1].p).slice(0, r.reply_max);
			for (let [m, d] of list) if (!have.has(m)) out.push({move: m, chance: d.p, why: "likely reply"});
		} else {
			// Your move is already there (PGN or earlier run), unless alternatives are asked for.
			if (node.children.length && !alternatives) return out;
			let best = entry.pick ? entry.pick.m : null;
			// Above the winning floor: the safe move (still above it) you are most likely to play.
			let easy = this.floor_move(entry, r);
			if (easy) best = easy;
			if (best && entry.moves[best] && !have.has(best)) out.push({move: best, chance: 1, why: easy ? "your easiest move above the winning floor" : "your best practical move"});
			let mine = Object.entries(entry.moves).filter(([m, d]) => typeof d.own === "number").sort((a, b) => b[1].own - a[1].own)[0];
			if (mine && mine[0] !== best && !have.has(mine[0]) && mine[1].own * 100 >= r.reply_min && best && entry.moves[best]) {
				let qb = DeepQ(entry.moves[best]), qm = DeepQ(mine[1]);
				if (typeof qb === "number" && typeof qm === "number" && (qb - qm) * 50 > r.good_points) {
					out.push({move: mine[0], chance: mine[1].own, why: "your likely slip"});
				}
			}
		}
		return out.filter(x => !node.board.illegal(x.move));
	},

	// Above the winning floor: of the moves Stockfish keeps at or above it, the
	// one you are most likely to play. Null below the floor or when it is off.
	floor_move: function(entry, r) {
		if (!(r.win_floor > 0) || entry.turn !== "me") return null;
		let list = Object.entries(entry.moves).filter(([m, d]) => typeof d.sf === "number");
		if (!list.length) return null;
		let best = Math.max(...list.map(([m, d]) => d.sf));
		if (best < r.win_floor) return null;
		let mate = DeepMateIn(best);
		if (mate !== null && mate > 0 && mate <= 10) return null;		// A short mate: play it.
		let safe = list.filter(([m, d]) => d.sf >= r.win_floor && typeof d.own === "number").sort((a, b) => b[1].own - a[1].own);
		return safe.length ? safe[0][0] : null;
	},

	// Grows the tree along the likeliest lines first (as opening-book builders
	// do), analysing each new position, until lines drop below stop_below, the
	// added half-moves reach max_plies, or the time is up.
	deepen: async function(ctx, eng, layer, out_of_time, progress, timeout) {
		let r = ctx.settings;
		let project = ctx.project;
		let base = ctx.from || ctx.root;
		let stop = r.stop_below / 100;
		let max_level = ctx.mode === "level" ? 1 : r.max_plies;
		let queue = [];						// {node, move, reach, level}
		let consider = (node, reach, level) => {
			if (level >= max_level || node.terminal_reason() !== "") return;
			let entry = this.entry(project, DeepKey(node.board), layer);
			if (!entry) return;
			for (let x of this.expansion(node, entry, r, ctx.mode === "here" && node === base)) {
				let child_reach = reach * x.chance;
				if (child_reach >= stop) queue.push({node, move: x.move, reach: child_reach, level: level + 1});
			}
		};
		// The existing tree below the start, with each position's chance of being
		// reached from it. Half-moves are counted from what exists, so a new run
		// continues deeper.
		let walk = (node, reach, dist) => {
			consider(node, reach, 0);
			let entry = this.entry(project, DeepKey(node.board), layer);
			for (let child of node.children) {
				// "Go deeper here" stays near this position: the PGN's moves only for
				// max_plies half-moves, the engine's lines below it as deep as they go.
				if (ctx.mode === "here" && !child.deep_added && dist + 1 > r.max_plies) continue;
				walk(child, reach * this.step_chance(node, child, entry, r), dist + 1);
			}
		};
		walk(base, 1, 0);
		let added = 0;
		while (queue.length) {
			if (out_of_time()) break;
			queue.sort((a, b) => b.reach - a.reach);
			let item = queue.shift();
			let existed = item.node.children.some(c => c.move === item.move);
			let child = item.node.make_move(item.move);
			if (!existed) {
				child.deep_added = true;
				project.added.push(child.history());
				added++;
			}
			progress("deepening", added, added + queue.length, {reach: item.reach});
			let key = DeepKey(child.board);
			if (child.terminal_reason() === "" && !this.entry(project, key, layer)) {
				let res = await eng.analyse(this.position_command(child), r.fast_nodes, timeout(r.fast_nodes));
				this.store(project, child, layer, r.fast_nodes, r.sf_fast, res);
			}
			consider(child, item.reach, item.level);
		}
		return added;
	},

	// The chance of a move the engine added: Maia's at the opponent's turns; at
	// yours 1, or the player model's for your likely slip. Moves of the PGN count
	// as 1, so chances are measured from where a line leaves the PGN.
	step_chance: function(node, child, entry, r) {
		if (!entry || !child.deep_added) return 1;		// The PGN's own moves: you are asking "given this line".
		let d = entry.moves[child.move];
		if (!d) return 1;
		if (entry.turn === "opp") return typeof d.p === "number" ? d.p : 1;
		let main = (r && this.floor_move(entry, r)) || (entry.pick ? entry.pick.m : null);
		if (child.deep_added && main && main !== child.move && typeof d.own === "number") return d.own;
		return 1;
	},

	// Practical values backed up from the deepest positions (my point of view,
	// Q from -1 to 1). At the opponent's turns: Maia-weighted over the replies,
	// using the deeper value where the reply was explored. At yours: the best
	// move inside your prep; after it, mixed with your likely moves by the
	// style's ease weight. Returns Map node -> {v, first}.
	backup: function(project, root, r, layer) {
		let values = new Map();
		let ease = DeepStyleEase(r);
		let visit = (node) => {
			let entry = this.entry(project, DeepKey(node.board), layer);
			for (let c of node.children) visit(c);
			if (!entry) return null;
			let first = entry.turn === "opp" ? (entry.pick ? entry.pick.us : null) : DeepQ(entry.moves[entry.pick ? entry.pick.m : ""]);
			let child_v = new Map();
			for (let c of node.children) {
				let cv = values.get(c);
				if (cv && typeof cv.v === "number") child_v.set(c.move, cv.v);
			}
			let v = first;
			if (child_v.size) {
				let val = (m, d) => child_v.has(m) ? child_v.get(m) : DeepQ(d);
				if (entry.turn === "opp") {
					let sum = 0, w = 0;
					for (let [m, d] of Object.entries(entry.moves)) {
						let x = val(m, d);
						if (typeof x !== "number" || typeof d.p !== "number") continue;
						sum += d.p * x;
						w += d.p;
					}
					if (w > 0) v = sum / w;
				} else {
					let best = -2, sum = 0, w = 0;
					for (let [m, d] of Object.entries(entry.moves)) {
						let x = val(m, d);
						if (typeof x !== "number") continue;
						if (x > best) best = x;
						if (typeof d.own === "number") { sum += d.own * x; w += d.own; }
					}
					let in_prep = r.prep_moves > 0 && node.board.fullmove <= r.prep_moves;
					v = best;
					if (!in_prep && w > 0) v = (1 - ease) * best + ease * (sum / w);
				}
			}
			values.set(node, {v, first, deepened: child_v.size > 0});
			return v;
		};
		visit(root);
		return values;
	},

	// The positions behind every item of the report, plus the position before
	// each of them (so a mistake's cause is looked at too).
	hot_spots: function(project, root, r, layer) {
		let rep = this.report(project, root, r, layer);
		let nodes = new Map();
		let add = (node) => {
			if (!node || node.terminal_reason() !== "") return;
			nodes.set(DeepKey(node.board), node);
		};
		for (let list of Object.values(rep.lists)) {
			for (let item of list) {
				add(item.node.parent);
				if (item.node.parent) add(item.node.parent.parent);
			}
		}
		if (this.looks_like_prep(root)) {
			let prep = this.prep_summary(project, root, r, layer);
			for (let x of prep.wrong.concat(prep.traps)) {
				add(x.node);
				add(x.node.parent);
			}
			for (let x of prep.gaps) {
				add(x.node);
				if (x.child) add(x.child);
			}
			if (r.ideas !== "Off") for (let x of this.ideas(project, root, r, layer).slice(0, r.top_n)) {
				add(x.node);
				if (x.child) add(x.child);
			}
		}
		return Array.from(nodes.entries()).map(([key, node]) => ({key, node}));
	},

	// --------------------------------------------------------------------------------------------
	// The report

	// What one played move means, from the entry of the position before it.
	judge: function(node, entry, r) {
		let board = node.parent.board;
		let played = node.move;
		let moves = entry.moves;
		let good_q = r.good_points / 50;
		let list = Object.entries(moves).map(([m, d]) => ({m, d, q: DeepQ(d)}));
		let j = {node, played, san: DeepSan(board, played), label: DeepMoveLabel(board, DeepSan(board, played)),
			fullmove: board.fullmove, mover: entry.turn, legal: list.length};
		let pd = moves[played];
		if (!pd) return null;

		let sfs = list.filter(x => typeof x.d.sf === "number");
		let sf_best = sfs.length ? sfs.reduce((a, b) => (b.d.sf > a.d.sf ? b : a)) : null;
		j.sf_best = sf_best ? sf_best.m : null;
		j.sf_best_cp = sf_best ? sf_best.d.sf : null;
		j.sf_played = typeof pd.sf === "number" ? pd.sf : null;

		if (entry.turn === "me") {
			// The winning floor: above it, every move staying above it is good enough.
			let floor = r.win_floor > 0 ? r.win_floor : null;
			j.floor = floor;
			j.above = floor !== null && j.sf_best_cp !== null && j.sf_best_cp >= floor;
			let safe = x => j.above && typeof x.d.sf === "number" && x.d.sf >= floor;
			j.mate_best = DeepMateIn(j.sf_best_cp);
			j.mate_played = DeepMateIn(j.sf_played);
			j.missed_mate = j.mate_best !== null && j.mate_best > 0 && j.mate_best <= 10 && !(j.mate_played > 0);
			j.floor_drop = j.above && j.sf_played !== null && j.sf_played < floor;
			j.allows_mate = j.mate_played !== null && j.mate_played < 0 && !(j.mate_best !== null && j.mate_best < 0);
			j.in_prep = r.prep_moves > 0 && board.fullmove <= r.prep_moves;
			let qs = list.filter(x => typeof x.q === "number");
			let q_max = qs.length ? Math.max(...qs.map(x => x.q)) : null;
			j.q_played = DeepQ(pd);
			j.after_q = j.q_played;						// my POV
			j.after_sf = j.sf_played;
			// Good moves and the chance that I find one.
			let good = list.filter(x => (typeof x.q === "number" && q_max - x.q <= good_q && !(j.above && typeof x.d.sf === "number" && x.d.sf < floor)) || safe(x));
			j.q_max = q_max;
			j.good = good.map(x => x.m);
			j.good_chance = good.reduce((a, x) => a + (x.d.own || 0), 0);
			j.played_good = j.good.includes(played);
			j.hard = q_max !== null && j.good_chance * 100 < r.hard_share;
			let likely = list.filter(x => typeof x.d.own === "number").sort((a, b) => b.d.own - a.d.own)[0];
			if (likely) {
				j.likely = likely.m;
				j.likely_p = likely.d.own;
				j.likely_loss_cp = sf_best && typeof likely.d.sf === "number" ? sf_best.d.sf - likely.d.sf : null;
				j.likely_loss_win = sf_best && typeof likely.d.sf === "number" ? DeepWinLoss(sf_best.d.sf, likely.d.sf) : null;
				j.likely_good = j.good.includes(likely.m);
			}
			// The best practical move among the sound ones.
			let sound = qs.filter(x => !sf_best || typeof x.d.sf !== "number" ||
				(j.above ? x.d.sf >= floor : DeepWinLoss(sf_best.d.sf, x.d.sf) <= r.flag_win));
			let best = sound.length ? sound.reduce((a, b) => (b.q > a.q ? b : a)) : null;
			if (best && typeof j.q_played === "number") {
				j.best = best.m;
				j.best_q = best.q;
				j.gain = (best.q - j.q_played) * 50;
				j.best_d = best.d;
			}
			// The strongest trap among the sound moves.
			let traps = sound.filter(x => typeof x.d.err === "number");
			let trap = traps.length ? traps.reduce((a, b) => (b.d.err > a.d.err ? b : a)) : null;
			if (trap) {
				j.trap = trap.m;
				j.trap_err = trap.d.err;
				j.trap_d = trap.d;
				j.played_err = typeof pd.err === "number" ? pd.err : 0;
			}
			j.pd = pd;
		} else {
			// The opponent's move: p is Maia's chance, loss in Q against the opponent's best.
			j.p = pd.p;
			j.loss = typeof pd.loss === "number" ? pd.loss : null;
			j.after_q = DeepQ(pd);						// player's side
			j.after_sf = j.sf_played;
			let good = list.filter(x => typeof x.d.loss === "number" && x.d.loss <= good_q);
			j.good = good.map(x => x.m);
			j.good_chance = good.reduce((a, x) => a + (x.d.p || 0), 0);
			j.hard = j.good_chance * 100 < r.hard_share;
			j.mistake = j.loss !== null && j.loss > good_q;
			let best = list.filter(x => typeof x.d.loss === "number").sort((a, b) => a.d.loss - b.d.loss)[0];
			j.best = best ? best.m : null;
			j.err = entry.pick ? entry.pick.err : null;
			j.pd = pd;
		}
		return j;
	},

	report: function(project, root, r, layer) {

		layer = layer || this.layer_key(r, r.opp_rating_used);
		let lists = {my_errors: [], improve: [], traps: [], must_know: [], hard_me: [], opp_errors: [], opp_hard: [], deepened: []};
		let counts = {me: {moves: 0, hard: 0, solved: 0, errors: 0}, opp: {moves: 0, hard: 0, solved: 0, errors: 0}};
		let curve = [];
		let missing = 0;
		let analysed = 0;
		let compare_layers = (r.compare || []).map(rt => ({rating: rt, layer: this.layer_key(r, rt)}));

		let values = this.backup(project, root, r, layer);
		let visit = (node, reach) => {
			let entry = this.entry(project, DeepKey(node.board), layer);
			for (let child of node.children) {
				let child_reach = reach * this.step_chance(node, child, entry, r);
				let j = entry ? this.judge(child, entry, r) : null;
				if (!entry && !child.deep_added) missing++;
				if (j) {
					analysed++;
					let main = child.is_main_line();
					j.main = main;
					j.added = !!child.deep_added;
					j.reach = child_reach;
					j.reach_before = reach;
					if (j.added && !node.deep_added) {
						let v = values.get(child), vp = values.get(node);
						j.value = v ? v.v : null;
						j.value_first = v ? v.first : null;
						j.parent_first = vp ? vp.first : null;
						j.line = this.likely_line(child, project, layer, 8);
						j.deep_text = this.text_deepened(j, r);
						lists.deepened.push(j);
					}
					if (main) curve.push({ply: curve.length + 1, label: j.label, mover: j.mover, q: j.after_q, sf: j.after_sf, node: child.id, fullmove: j.fullmove,
						good_chance: j.good_chance, ok: j.mover === "me" ? j.played_good : !j.mistake, legal: j.legal, good_n: (j.good || []).length});
					this.classify(j, lists, counts, r);
					// The same position for other opponent ratings.
					j.compare = [];
					for (let c of compare_layers) {
						let e2 = this.entry(project, DeepKey(node.board), c.layer);
						let j2 = e2 ? this.judge(child, e2, r) : null;
						if (!j2) continue;
						// The same moves' numbers at that rating: the trap move's mistake chance, or the opponent's good-move chance.
						let err = j2.mover === "me" ? (e2.moves[j.trap || j.best] || {}).err : j2.err;
						j.compare.push({rating: c.rating, err: typeof err === "number" ? err : null,
							played_err: j2.played_err, good_chance: j2.good_chance, p: j2.p});
					}
				}
				visit(child, child_reach);
			}
		};
		visit(root, 1);

		let top = r.top_n;
		lists.my_errors.sort((a, b) => b.lost - a.lost);
		lists.improve.sort((a, b) => (b.missed_mate ? 1 : 0) - (a.missed_mate ? 1 : 0) || b.gain - a.gain);
		lists.traps.sort((a, b) => (b.trap_err - b.played_err) - (a.trap_err - a.played_err));
		// One must-know item per position (your best move and your slip lead to the same lesson).
		let seen = new Set();
		lists.must_know = lists.must_know.filter(j => {
			let k = DeepKey(j.node.parent.board);
			if (seen.has(k)) return false;
			seen.add(k);
			return true;
		});
		let weight = j => j.added ? j.reach : 1;
		lists.must_know.sort((a, b) => (b.likely_loss_win || 0) * weight(b) - (a.likely_loss_win || 0) * weight(a));
		lists.deepened.sort((a, b) => b.reach - a.reach);
		lists.hard_me.sort((a, b) => a.good_chance - b.good_chance);
		lists.opp_errors.sort((a, b) => b.loss * weight(b) - a.loss * weight(a));
		lists.opp_hard.sort((a, b) => a.good_chance - b.good_chance);
		for (let k of Object.keys(lists)) lists[k] = lists[k].slice(0, top);

		let rv = values.get(root);
		let added = (project.added || []).length;
		return {layer, lists, counts, curve, missing, analysed, settings: r, compare: compare_layers.map(c => c.rating),
			root_value: rv ? rv.v : null, root_first: rv ? rv.first : null, added};
	},

	classify: function(j, lists, counts, r) {
		if (j.added) {
			// Engine lines: your moves there are the engine's or your likely slips,
			// so only what to prep and the opponent's likely mistakes count.
			if (j.mover === "me" && j.likely && j.likely_loss_win !== null && j.likely_loss_win > r.flag_win && !j.likely_good) {
				j.must_text = this.text_must_know(j, r) + ` This position is reached in ${DeepPct(j.reach_before)} of games on the likely lines.`;
				lists.must_know.push(j);
			}
			if (j.mover === "opp" && j.mistake && j.reach * 100 >= r.stop_below) {
				j.text = this.text_opp_error(j, r).replace(" loses ", " (likely line) loses ") + ` This line is reached in ${DeepPct(j.reach)} of games.`;
				lists.opp_errors.push(j);
			}
			return;
		}
		let side = counts[j.mover];
		side.moves++;
		if (j.hard) {
			side.hard++;
			if (j.mover === "me" ? j.played_good : !j.mistake) side.solved++;
		}
		if (j.mover === "me") {
			// Your mistakes: the move played lost more than a good move may, or broke the winning floor.
			let lost = typeof j.q_max === "number" && typeof j.q_played === "number" ? (j.q_max - j.q_played) * 50 : null;
			let floor_error = j.floor_drop || j.allows_mate || (j.missed_mate && !j.above);
			if (floor_error || (!j.played_good && typeof j.gain === "number" && j.gain >= r.good_points)) side.errors++;
			if (floor_error || (!j.played_good && lost !== null && lost > r.good_points)) {
				j.lost = Math.max(lost || 0, j.floor_drop || j.missed_mate ? DeepWinLoss(j.sf_best_cp, j.sf_played) || 0 : 0);
				j.blunder = j.allows_mate || (lost !== null && lost > 2 * r.good_points);
				j.err_text = this.text_my_error(j, r);
				lists.my_errors.push(j);
			} else if (j.missed_mate) {
				// Still winning above the floor: a missed chance, but always shown.
				j.gain = Math.max(j.gain || 0, 0);
				j.text = this.text_missed_mate(j, r);
				lists.improve.push(j);
			} else if (typeof j.gain === "number" && j.gain >= r.flag_points && j.best !== j.played && !j.above) {
				j.text = this.text_improve(j, r);
				lists.improve.push(j);
			}
			if (j.trap && j.trap !== j.played && (j.trap_err - j.played_err) * 100 >= r.trap_points) {
				j.trap_text = this.text_trap(j, r);
				lists.traps.push(j);
			}
			// What to prep: my likely move is not good, Stockfish knows better.
			if (j.likely && j.likely_loss_win !== null && j.likely_loss_win > r.flag_win && !j.likely_good) {
				j.must_text = this.text_must_know(j, r);
				lists.must_know.push(j);
			}
			if (j.hard && !j.in_prep) {
				j.hard_text = this.text_hard_me(j, r);
				lists.hard_me.push(j);
			}
		} else {
			if (j.mistake) {
				side.errors++;
				j.text = this.text_opp_error(j, r);
				lists.opp_errors.push(j);
			}
			if (j.hard && !j.mistake) {
				j.hard_text = this.text_opp_hard(j, r);
				lists.opp_hard.push(j);
			}
		}
	},

	// Numbers about the analysis itself: how big and how deep the tree is.
	overview: function(project, root, layer) {
		let o = {positions: 0, nodes: 0, max_depth: 0, deepest: 0, branch_sum: 0, branch_n: 0, added: (project.added || []).length,
			seconds: (project.runs || []).reduce((a, x) => a + (x.seconds || 0), 0), runs: (project.runs || []).length};
		let seen = new Set();
		let main_len = 0;
		for (let n = root; n.children.length && !n.children[0].deep_added; n = n.children[0]) main_len++;
		let visit = (node, depth, off) => {
			let key = DeepKey(node.board);
			let e = this.entry(project, key, layer);
			if (e && !seen.has(key)) {
				seen.add(key);
				o.positions++;
				o.nodes += e.n || 0;
			}
			if (node.children.length) {
				o.branch_sum += node.children.length;
				o.branch_n++;
			}
			o.max_depth = Math.max(o.max_depth, depth);
			if (node.deep_added) o.deepest = Math.max(o.deepest, off);
			for (let c of node.children) visit(c, depth + 1, c.deep_added ? off + 1 : 0);
		};
		visit(root, 0, 0);
		o.main_len = main_len;
		o.branching = o.branch_n ? o.branch_sum / o.branch_n : 0;
		return o;
	},

	// --------------------------------------------------------------------------------------------
	// Details and "what if" lines

	// The engine's likely continuation after a move: the move, then (at your turn) the
	// opponent's likely replies with your answers from its look-ahead, or (at the
	// opponent's turn) your best answer. Legal moves only.
	line_for: function(entry, board, move, plies = 8) {
		let line = [];
		let b = board;
		let push = (m) => {
			if (!b || !m || line.length >= plies) return false;
			let mm = b.c960_castling_converter(m);
			if (b.illegal(mm)) return false;
			line.push(mm);
			b = b.move(mm);
			return true;
		};
		if (!push(move)) return line;
		let d = entry && entry.moves[move];
		if (!d) return line;
		if (entry.turn === "me" && d.deep && Array.isArray(d.deep.main)) {
			for (let st of d.deep.main) {
				if (!push(st.m)) break;
				if (!push(st.me)) break;
			}
		} else if (typeof d.ans === "string") {
			push(d.ans);
		}
		return line;
	},

	// Adds moves below a node as an engine line (saved in the project). Returns the first new node.
	add_line: function(project, node, moves) {
		let first = null;
		let cur = node;
		for (let m of moves) {
			if (cur.board.illegal(m)) break;
			let existed = cur.children.some(c => c.move === m);
			cur = cur.make_move(m);
			if (!existed) cur.deep_added = true;
			if (!first) first = cur;
		}
		if (cur !== node) {
			project.added = project.added || [];
			project.added.push(cur.history());
		}
		return first;
	},

	// How reliable a position's numbers are, from the search behind them.
	reliability: function(entry) {
		if (!entry) return "not analysed";
		if (entry.n >= 3000 && (entry.sfd || 0) >= 16) return "high";
		if (entry.n >= 800 && (entry.sfd || 0) >= 12) return "medium";
		return "low";
	},

	// --------------------------------------------------------------------------------------------
	// Prep files (step 3): several games merged into one tree, and the prep summary.

	// Merges PGN records (PreParsePGN objects) into one tree: shared moves once,
	// differences as variations. Games from another start position are skipped.
	merge_games: function(records, source) {
		let root = null, merged = 0, skipped = 0;
		let graft = (src, dst) => {
			for (let c of src.children) {
				if (dst.board.illegal(c.move)) continue;
				graft(c, dst.make_move(c.move));
			}
		};
		for (let rec of records) {
			let r2;
			try {
				r2 = LoadPGNRecord(rec);
			} catch (err) {
				skipped++;
				continue;
			}
			if (!root) {
				root = r2;
			} else if (r2.board.fen(true) !== root.board.fen(true)) {
				skipped++;
				continue;
			} else {
				graft(r2, root);
			}
			merged++;
		}
		if (!root) throw new Error("No game in the file could be read.");
		let name = String(source || "prep file").replace(/\.pgn$/i, "");
		root.tags = Object.create(null);
		root.tags.Event = SafeStringHTML(`Prep: ${name} (${merged} games)`);
		root.tags.White = "Prep";
		root.tags.Black = SafeStringHTML(name);
		root.tags.Date = DateString(new Date());
		root.tags.Result = "*";
		return {root, merged, skipped};
	},

	file_children: function(node) {			// Your file's moves, and the ideas you added to your prep.
		return node.children.filter(c => !c.deep_added || c.deep_adopted);
	},

	is_file: function(node) {
		return !node.deep_added || !!node.deep_adopted;
	},

	// A prep file: several games merged, or a game with at least 3 lines.
	looks_like_prep: function(root) {
		if (root.tags && /^Prep:/.test(UnsafeStringHTML(root.tags.Event || ""))) return true;
		let leaves = 0;
		let visit = (node) => {
			let kids = this.file_children(node);
			if (!kids.length) leaves++;
			for (let c of kids) visit(c);
		};
		visit(root);
		return leaves >= 3;
	},

	// One position's turn, from its entry alone: the chance of a good move, the
	// best move, the likely mistake.
	turn_stats: function(entry, r) {
		let good_q = r.good_points / 50;
		let list = Object.entries(entry.moves).map(([m, d]) => ({m, d, q: DeepQ(d)}));
		if (entry.turn === "me") {
			let qs = list.filter(x => typeof x.q === "number");
			if (!qs.length) return null;
			let q_max = Math.max(...qs.map(x => x.q));
			let good = qs.filter(x => q_max - x.q <= good_q);
			let good_set = new Set(good.map(x => x.m));
			let best = entry.pick && entry.moves[entry.pick.m] ? entry.pick.m : good.reduce((a, b) => (b.q > a.q ? b : a)).m;
			let mine = list.filter(x => typeof x.d.own === "number").sort((a, b) => b.d.own - a.d.own);
			let bad = mine.find(x => !good_set.has(x.m));
			return {turn: "me", best, q: q_max, good_chance: good.reduce((a, x) => a + (x.d.own || 0), 0),
				likely: mine.length ? mine[0].m : null, likely_good: mine.length ? good_set.has(mine[0].m) : true,
				wrong: bad ? bad.m : null, wrong_p: bad ? bad.d.own : 0,
				wrong_loss: bad && typeof bad.q === "number" ? (q_max - bad.q) * 50 : null};
		}
		let rated = list.filter(x => typeof x.d.loss === "number");
		if (!rated.length) return null;
		let good = rated.filter(x => x.d.loss <= good_q);
		let good_chance = good.reduce((a, x) => a + (x.d.p || 0), 0);
		let bad = rated.filter(x => x.d.loss > good_q && typeof x.d.p === "number").sort((a, b) => b.d.p - a.d.p)[0];
		let best = rated.reduce((a, b) => (b.d.loss < a.d.loss ? b : a));
		let err = entry.pick && typeof entry.pick.err === "number" ? entry.pick.err : 1 - good_chance;
		return {turn: "opp", best: best.m, good_chance, err,
			wrong: bad ? bad.m : null, wrong_p: bad ? bad.d.p : 0, wrong_loss: bad ? bad.d.loss * 50 : null};
	},

	// The prep summary (workflow C). Reach is counted as in the game review:
	// the file's moves are given, the engine's added lines by their chance.
	prep_summary: function(project, root, r, layer) {
		layer = layer || this.layer_key(r, r.opp_rating_used);
		let values = this.backup(project, root, r, layer);
		let in_prep = (board) => r.prep_moves > 0 && board.fullmove <= r.prep_moves;
		let stat = (node) => {
			let e = this.entry(project, DeepKey(node.board), layer);
			return e ? this.turn_stats(e, r) : null;
		};
		let wrong = [], traps = [], gaps = [], lines = [];

		let visit = (node, reach) => {
			let entry = this.entry(project, DeepKey(node.board), layer);
			let st = entry && node.terminal_reason() === "" ? this.turn_stats(entry, r) : null;
			let kids = this.file_children(node);
			if (st && reach * 100 >= r.stop_below) {
				if (st.turn === "me") {
					// Inside your prep, a position your file answers is prepared: not a risk.
					let covered = this.is_file(node) && kids.length > 0 && in_prep(node.board);
					if (!covered && st.wrong) wrong.push({node, reach, st, score: reach * (1 - st.good_chance)});
				} else {
					if (st.wrong) traps.push({node, reach, st, score: reach * st.err});
					if (this.is_file(node) && in_prep(node.board)) {
						for (let [m, d] of Object.entries(entry.moves)) {
							if (typeof d.p !== "number" || d.p * 100 < r.reply_min) continue;
							if (kids.some(c => c.move === m)) continue;
							let child = node.children.find(c => c.move === m) || null;
							let cs = child ? stat(child) : null;
							let ease = cs ? cs.good_chance : (typeof d.ease === "number" ? d.ease : null);
							if (ease === null) continue;
							gaps.push({node, child, move: m, p: d.p, reach, ease, cs,
								best: cs ? cs.best : (typeof d.ans === "string" ? node.board.move(m).c960_castling_converter(d.ans) : null),
								score: reach * d.p * (1 - ease)});
						}
					}
				}
			}
			for (let c of node.children) visit(c, reach * this.step_chance(node, c, entry, r));
		};
		visit(root, 1);

		// Lines: every end of the file, with the likely continuation after it.
		let leaves = [];
		let walk = (node, path) => {
			let kids = this.file_children(node);
			if (!kids.length && node !== root) leaves.push(path);
			for (let c of kids) walk(c, path.concat([c]));
		};
		walk(root, []);
		for (let path of leaves) {
			let leaf = path[path.length - 1];
			let more = this.likely_line(leaf, project, layer, 8);
			let me_ok = 1, opp_ok = 1, must = 0, me_turns = 0, opp_turns = 0, missing = 0;
			for (let n of path.concat(more)) {
				let e = this.entry(project, DeepKey(n.parent.board), layer);
				let st = e ? this.turn_stats(e, r) : null;
				if (!st) { missing++; continue; }
				if (st.turn === "opp") {
					opp_turns++;
					opp_ok *= st.good_chance;
				} else {
					me_turns++;
					if (in_prep(n.parent.board) && !n.deep_added) {
						if (!st.likely_good) must++;
					} else {
						me_ok *= st.good_chance;
					}
				}
			}
			// The name: from where the line leaves its neighbours.
			let start = path.length - 1;
			while (start > 0 && this.file_children(path[start - 1].parent).length < 2) start--;
			let shown = path.slice(start, start + 4);
			let name = this.line_text(shown) + (path.length > start + 4 ? ` ... ${DeepMoveLabel(leaf.parent.board, DeepSan(leaf.parent.board, leaf.move))}` : "");
			// Who chooses this line where it splits off, and how often the opponent goes there.
			let split = path[start];
			let se = this.entry(project, DeepKey(split.parent.board), layer);
			let split_p = se && se.turn === "opp" && se.moves[split.move] && typeof se.moves[split.move].p === "number" ? se.moves[split.move].p : null;
			let v = values.get(leaf);
			lines.push({node: leaf, path, more, name, split, split_turn: se ? se.turn : null, split_p, me_ok, opp_ok, must,
				me_turns, opp_turns, missing, value: v ? v.v : null, key: path.map(n => n.move).join(" ")});
		}

		let top = r.top_n;
		wrong.sort((a, b) => b.score - a.score);
		traps.sort((a, b) => b.score - a.score);
		gaps.sort((a, b) => b.score - a.score);
		for (let x of wrong) x.text = this.text_prep_wrong(x, r);
		for (let x of traps) x.text = this.text_prep_trap(x, r);
		for (let x of gaps) x.text = this.text_prep_gap(x, r);
		return {layer, wrong: wrong.slice(0, top), traps: traps.slice(0, top), gaps: gaps.slice(0, top), lines,
			all_traps: traps, settings: r};
	},

	// New ideas (workflow B): at your turns in the prep zone (inside your prep, or
	// up to 2 of your moves past where a line leaves your file), sound moves your
	// file does not have that give more practical score than its move (Stockfish's
	// best where it has none), or a better trap. Ranked by expected gain: how often
	// the position comes times the points gained (a trap's extra mistake chance
	// counts a quarter). Where the idea was checked against the likely replies, its
	// value is backed up from there and "holds" says whether the gain survived.
	ideas: function(project, root, r, layer) {
		layer = layer || this.layer_key(r, r.opp_rating_used);
		let values = this.backup(project, root, r, layer);
		let floor = r.win_floor > 0 ? r.win_floor : null;
		let out = [];
		// How often a position comes: here the opponent's moves count by Maia's
		// chance on your file too (the review counts the file's moves as given).
		let chance = (node, c, entry) => {
			if (entry && entry.turn === "opp" && entry.moves[c.move] && typeof entry.moves[c.move].p === "number") return entry.moves[c.move].p;
			return this.step_chance(node, c, entry, r);
		};
		let visit = (node, reach, past) => {
			let entry = this.entry(project, DeepKey(node.board), layer);
			let file = this.is_file(node);
			let zone = file ? (r.prep_moves <= 0 || node.board.fullmove <= r.prep_moves + 2) : past < 2;
			if (entry && entry.turn === "me" && zone && node.terminal_reason() === "" && reach > 0) {
				let x = this.idea_at(node, entry, r, floor, values);
				if (x) { x.reach = reach; x.score = reach * (Math.max(0, x.checked ? x.held : x.gain) + 0.25 * Math.max(0, x.trap_gain)); out.push(x); }	// Checked: what survived the replies.
			}
			for (let c of node.children) {
				let np = this.is_file(c) && file ? 0 : past + (entry && entry.turn === "me" ? 1 : 0);
				visit(c, reach * chance(node, c, entry), np);
			}
		};
		visit(root, 1, 0);
		out.sort((a, b) => b.score - a.score);
		for (let x of out) x.text = this.text_idea(x, r);
		return out;
	},

	idea_at: function(node, entry, r, floor, values) {
		let list = Object.entries(entry.moves).map(([m, d]) => ({m, d, q: DeepQ(d)}));
		let sfs = list.filter(x => typeof x.d.sf === "number");
		if (!sfs.length) return null;
		let sf_best = sfs.reduce((a, b) => (b.d.sf > a.d.sf ? b : a));
		let file_kids = this.file_children(node);
		let ref = file_kids.length ? file_kids[0].move : sf_best.m;
		let rd = entry.moves[ref];
		let q_ref = DeepQ(rd);
		if (typeof q_ref !== "number") return null;
		let above = floor !== null && sf_best.d.sf >= floor;
		let have = new Set(file_kids.map(c => c.move));
		let err_ref = rd && typeof rd.err === "number" ? rd.err : null;		// Unknown: no trap comparison.
		let best = null;
		for (let x of list) {
			if (have.has(x.m) || x.m === ref || typeof x.q !== "number" || typeof x.d.sf !== "number") continue;
			let sound = above ? x.d.sf >= floor : DeepWinLoss(sf_best.d.sf, x.d.sf) <= r.idea_win;
			if (!sound) continue;
			let gain = (x.q - q_ref) * 50;
			let trap_gain = typeof x.d.err === "number" && err_ref !== null ? (x.d.err - err_ref) * 100 : 0;
			if (gain < r.idea_points && (trap_gain < r.idea_trap || gain < 0)) continue;		// A trap must not cost practical score.
			let sc = Math.max(0, gain) + 0.25 * Math.max(0, trap_gain);
			if (!best || sc > best.sc) best = {m: x.m, d: x.d, gain, trap_gain, sc};
		}
		if (!best) return null;
		let x = {node, move: best.m, d: best.d, ref, ref_d: rd, ref_in_file: file_kids.length > 0, gain: best.gain, trap_gain: best.trap_gain,
			q: DeepQ(best.d), q_ref, err: best.d.err, err_ref, sf_best: sf_best.d.sf, cost: DeepWinLoss(sf_best.d.sf, best.d.sf),
			label: DeepMoveLabel(node.board, DeepSan(node.board, best.m))};
		// Checked: the idea's position has replies explored below it.
		let child = node.children.find(c => c.move === best.m) || null;
		x.child = child;
		x.adopted = !!(child && child.deep_adopted);
		if (child && child.children.length && values) {
			let v = values.get(child);
			let refc = node.children.find(c => c.move === ref);
			let rv = refc ? values.get(refc) : null;
			let vr = rv && typeof rv.v === "number" ? rv.v : q_ref;
			if (v && typeof v.v === "number") {
				x.checked = true;
				x.held = (v.v - vr) * 50;
				x.holds = x.held >= Math.min(r.idea_points, x.gain) / 2 || (x.gain < r.idea_points && x.held >= 0);
				x.replies = child.children.length;
				let below = 0, deep = 0;
				let cnt = (n, d) => { for (let c of n.children) { below++; deep = Math.max(deep, d + 1); cnt(c, d + 1); } };
				cnt(child, 0);
				x.below = below;
				x.depth = deep;
			}
		}
		return x;
	},

	text_idea: function(x, r) {
		let ref = DeepSan(x.node.board, x.ref);
		let s = `Instead of ${ref}${x.ref_in_file ? " (your file)" : " (Stockfish's best; your file has no move here)"}: practical chances ${Math.round(DeepPoints(x.q))}% against ${Math.round(DeepPoints(x.q_ref))}%`;
		s += x.gain >= 0 ? ` (+${Math.round(x.gain)} points)` : ` (${Math.round(x.gain)} points)`;
		if (typeof x.err === "number" && x.err_ref !== null && x.trap_gain >= 1) s += `; the opponent goes wrong ${DeepPct(x.err)} of the time (${DeepPct(x.err_ref)} after ${ref})`;
		s += ".";
		let slip = this.slip(x.node.board.move(x.node.board.c960_castling_converter(x.move)), x.d);
		if (slip) s += ` Likeliest slip: ${slip}.`;
		s += x.cost < 0.5 ? ` It is Stockfish's best too (${DeepEval(x.d.sf)}).` : ` Stockfish: ${DeepEval(x.d.sf)}, ${Math.round(x.cost)} point${Math.round(x.cost) === 1 ? "" : "s"} of winning chance below its best.`;
		if (x.checked) {
			s += x.holds ? ` Checked against ${x.replies} likely repl${x.replies === 1 ? "y" : "ies"} (${x.depth} half-moves deep): it holds, ${x.held >= 0 ? "+" : ""}${Math.round(x.held)} points.`
				: ` Checked against ${x.replies} likely repl${x.replies === 1 ? "y" : "ies"} (${x.depth} half-moves deep): it does not hold (${x.held >= 0 ? "+" : ""}${Math.round(x.held)} points), the opponent has a good answer.`;
		} else {
			s += " Not checked yet against the replies (run again to check it).";
		}
		s += ` The position comes in about ${x.reach >= 0.1 ? DeepPct(x.reach) : (x.reach * 100).toFixed(1) + "%"} of games (the opponent's moves by the model's chances).`;
		return s;
	},

	// The prep summary with the extra opponent ratings side by side.
	prep_report: function(project, root, r) {
		let main = this.prep_summary(project, root, r);
		main.compare = [];
		for (let rating of r.compare || []) {
			let other = this.prep_summary(project, root, r, this.layer_key(r, rating));
			main.compare.push(rating);
			let traps = new Map(other.all_traps.map(x => [x.node, x]));
			for (let x of main.traps) {
				x.compare = x.compare || [];
				let o = traps.get(x.node);
				x.compare.push({rating, err: o ? o.st.err : null});
			}
			let lines = new Map(other.lines.map(x => [x.key, x]));
			for (let x of main.lines) {
				x.compare = x.compare || [];
				let o = lines.get(x.key);
				x.compare.push({rating, opp_ok: o && o.opp_turns ? o.opp_ok : null, split_p: o ? o.split_p : null});
			}
		}
		for (let x of main.traps) x.compare_text = this.text_compare_trap(x, r);
		main.ideas = r.ideas === "Off" ? [] : this.ideas(project, root, r, main.layer).slice(0, r.top_n);
		for (let rating of r.compare || []) {
			let other = this.layer_key(r, rating);
			for (let x of main.ideas) {
				let e = this.entry(project, DeepKey(x.node.board), other);
				let d = e ? e.moves[x.move] : null, rd = e ? e.moves[x.ref] : null;
				x.compare = x.compare || [];
				x.compare.push({rating, gain: d && rd && typeof DeepQ(d) === "number" && typeof DeepQ(rd) === "number" ? (DeepQ(d) - DeepQ(rd)) * 50 : null});
			}
		}
		for (let x of main.ideas) {
			if (!x.compare || !x.compare.length) continue;
			let parts = [`${Math.round(r.opp_rating_used)}: ${x.gain >= 0 ? "+" : ""}${Math.round(x.gain)}`].concat(x.compare.map(c => `${c.rating}: ${c.gain === null ? "?" : (c.gain >= 0 ? "+" : "") + Math.round(c.gain)}`));
			let enough = Math.max(1, Math.min(r.idea_points, x.gain / 2));
			let works = [r.opp_rating_used].concat(x.compare.filter(c => c.gain !== null && c.gain >= enough).map(c => c.rating));
			let fails = x.compare.filter(c => c.gain !== null && c.gain < enough).map(c => c.rating);
			x.compare_text = `Points gained by opponent rating: ${parts.join(" · ")}.` + (fails.length ? ` Works at ${works.map(Math.round).join(", ")}, not at ${fails.join(", ")}.` : "");
		}
		let rep = this.report(project, root, r, main.layer);
		main.must_know = rep.lists.must_know;
		main.added = rep.added;
		main.missing = rep.missing;
		return main;
	},

	position_label: function(node) {			// "after 12.Bg5", or "at the start"
		if (!node.parent) return "At the start";
		return "After " + DeepMoveLabel(node.parent.board, DeepSan(node.parent.board, node.move));
	},

	// Where a position sits: on the file, at its end, or on a likely line (with its reach).
	position_where: function(node, reach) {
		if (node.deep_added) return ` (likely line, reached in ${DeepPct(reach)} of games from where it leaves your file)`;
		if (!this.file_children(node).length) return " (your file ends here)";
		return " (in your file)";
	},

	text_prep_wrong: function(x, r) {
		let b = x.node.board, st = x.st;
		let s = `${this.position_label(x.node)}${this.position_where(x.node, x.reach)}: ` +
			`you find a good move ${DeepPct(st.good_chance)} of the time.`;
		if (st.wrong) s += ` Likely mistake: ${DeepSan(b, st.wrong)} (${DeepPct(st.wrong_p)})` +
			(typeof st.wrong_loss === "number" ? `, losing ${Math.round(st.wrong_loss)} points` : "") + ".";
		if (st.best) s += ` Best: ${DeepSan(b, st.best)}.`;
		return s;
	},

	text_prep_trap: function(x, r) {
		let b = x.node.board, st = x.st;
		let s = `${this.position_label(x.node)}${this.position_where(x.node, x.reach)}: ` +
			`the opponent goes wrong ${DeepPct(st.err)} of the time.`;
		if (st.wrong) s += ` Most likely ${DeepSan(b, st.wrong)} (${DeepPct(st.wrong_p)})` +
			(typeof st.wrong_loss === "number" ? `, losing ${Math.round(st.wrong_loss)} points` : "") + ".";
		if (st.best) s += ` The right reply: ${DeepSan(b, st.best)}.`;
		return s;
	},

	text_prep_gap: function(x, r) {
		let b = x.node.board;
		let s = `${this.position_label(x.node)}, the opponent plays ${DeepMoveLabel(b, DeepSan(b, x.move))} in ${DeepPct(x.p)} of games ` +
			`and your file has no answer. You find a good move ${DeepPct(x.ease)} of the time`;
		if (x.best) {
			let after = x.child ? x.child.board : x.node.board.move(x.move);
			s += `; best is ${DeepSan(after, x.best)}`;
		}
		return s + ".";
	},

	text_compare_trap: function(x, r) {
		let known = (x.compare || []).filter(c => typeof c.err === "number");
		if (!known.length) return "";
		let parts = [`${Math.round(r.opp_rating_used)}: ${DeepPct(x.st.err)}`].concat(known.map(c => `${c.rating}: ${DeepPct(c.err)}`));
		let s = `Goes wrong at ${parts.join(" · ")}.`;
		if (known.length) {
			let lo = known.reduce((a, b) => (b.err < a.err ? b : a));
			if ((x.st.err - lo.err) * 100 >= r.trap_points) s += ` The trap works at ${Math.round(r.opp_rating_used)} but much less at ${lo.rating}.`;
			let hi = known.reduce((a, b) => (b.err > a.err ? b : a));
			if ((hi.err - x.st.err) * 100 >= r.trap_points) s += ` It works better at ${hi.rating}.`;
		}
		return s;
	},

	// --------------------------------------------------------------------------------------------
	// Sentences from the numbers

	likely_line: function(node, project, layer, plies) {		// Following the likeliest explored child.
		let out = [];
		let cur = node;
		for (let i = 0; i < plies && cur.children.length; i++) {
			let entry = this.entry(project, DeepKey(cur.board), layer);
			let best = null, bc = -1;
			for (let c of cur.children) {
				let ch = entry ? this.step_chance(cur, c, entry) : 0;
				if (entry && entry.turn === "me" && entry.pick && c.move === entry.pick.m) ch = 2;	// your best answer first
				if (ch > bc) { bc = ch; best = c; }
			}
			if (!best) break;
			out.push(best);
			cur = best;
		}
		return out;
	},

	line_text: function(nodes) {
		let parts = [];
		nodes.forEach((n, i) => {
			let b = n.parent.board;
			parts.push((b.active === "w" ? `${b.fullmove}.` : (i === 0 ? `${b.fullmove}...` : "")) + DeepSan(b, n.move));
		});
		return parts.join(" ");
	},

	text_deepened: function(j, r) {
		let who = j.mover === "opp" ? "If the opponent plays" : "If you play";
		let s = `${who} ${j.san} (reached in ${DeepPct(j.reach)} of games):`;
		if (typeof j.value === "number") {
			s += ` your practical chances ${Math.round(DeepPoints(j.value))}%`;
			if (typeof j.value_first === "number" && Math.abs(j.value - j.value_first) * 50 >= 1) {
				s += ` after deepening (first look ${Math.round(DeepPoints(j.value_first))}%)`;
			}
			s += ".";
		}
		if (j.line && j.line.length) s += ` Likely continuation: ${this.line_text(j.line)}.`;
		return s;
	},

	san_at: function(j, move) {
		return DeepSan(j.node.parent.board, move);
	},

	text_my_error: function(j, r) {
		let best = j.best ? this.san_at(j, j.best) : null;
		let s;
		if (j.allows_mate) {
			s = `Blunder: ${j.san} allows a forced mate (${DeepEval(j.sf_played)}).`;
		} else if (j.missed_mate) {
			s = `Missed mate in ${j.mate_best}: ${this.san_at(j, j.sf_best)} mates; ${j.san} leaves ${DeepEval(j.sf_played)}.`;
		} else if (j.floor_drop) {
			s = `${j.blunder ? "Blunder" : "Mistake"}: ${j.san} drops below the winning floor (${DeepEval(j.floor)}): Stockfish ${DeepEval(j.sf_best_cp)} → ${DeepEval(j.sf_played)}.`;
		} else {
			s = `${j.blunder ? "Blunder" : "Mistake"}: ${j.san} lost ${Math.round(j.lost)} points (your practical chances ${Math.round(DeepPoints(j.q_max))}% → ${Math.round(DeepPoints(j.q_played))}%).`;
		}
		if (best && !j.missed_mate) s += ` Better was ${best}.`;
		if (!j.allows_mate && !j.missed_mate && !j.floor_drop && typeof j.sf_best_cp === "number" && typeof j.sf_played === "number") {
			let sf_loss = DeepWinLoss(j.sf_best_cp, j.sf_played);
			s += ` Stockfish: ${DeepEval(j.sf_best_cp)} → ${DeepEval(j.sf_played)}` +
				(sf_loss < 1 ? ` (no loss by Stockfish: the loss is practical, the position becomes harder for you to play).` : `.`);
		}
		if (j.above && !j.floor_drop) s += ` You were above the winning floor (${DeepEval(j.floor)}).`;

		s += ` ${j.good.length} of ${j.legal} moves kept the value; a ${Math.round(r.my_rating)} player finds one ${DeepPct(j.good_chance)} of the time.`;
		if (j.in_prep) s += ` This is inside your prep (move ${j.fullmove} of ${r.prep_moves}).`;
		return s;
	},

	text_missed_mate: function(j, r) {
		return `Missed mate in ${j.mate_best}: ${this.san_at(j, j.sf_best)} mates by force. ${j.san} still keeps ${DeepEval(j.sf_played)}, above the winning floor (${DeepEval(j.floor)}), so it is a missed chance, not a mistake.`;
	},

	text_improve: function(j, r) {
		let best = this.san_at(j, j.best);
		let s = `${j.san} kept ${Math.round(DeepPoints(j.q_played))}% practical chances; ${best} keeps ${Math.round(DeepPoints(j.best_q))}% (+${Math.round(j.gain)} points)`;
		if (typeof j.sf_best_cp === "number" && j.best_d && typeof j.best_d.sf === "number") {
			let diff = j.sf_best_cp - j.best_d.sf;
			s += diff > 0 ? `, only ${(diff / 100).toFixed(2)} pawns below Stockfish's best.` : `, and it is Stockfish's best too.`;
		} else {
			s += ".";
		}
		if (j.best_d && typeof j.best_d.err === "number" && j.best_d.err >= 0.1) {
			s += ` After it, the opponent goes wrong ${DeepPct(j.best_d.err)} of the time.`;
		}
		if (j.best_d && typeof j.best_d.ease === "number" && j.pd && typeof j.pd.ease === "number" && j.best_d.ease - j.pd.ease >= 0.1) {
			s += ` Good follow-ups are also easier to find (${DeepPct(j.best_d.ease)} instead of ${DeepPct(j.pd.ease)}).`;
		}
		return s;
	},

	slip: function(board, d) {			// The likeliest reply that loses, from a move's "rep" list.
		if (!d || !Array.isArray(d.rep)) return null;
		let bad = d.rep.filter(x => typeof x.loss === "number" && x.loss > 0.2);
		if (!bad.length) return null;
		let x = bad[0];
		return `${DeepSan(board, x.m)} (${DeepPct(x.p)}, losing ${Math.round(x.loss * 50)} points)`;
	},

	text_trap: function(j, r) {
		let san = this.san_at(j, j.trap);
		let after = j.node.parent.board.move(j.node.parent.board.c960_castling_converter(j.trap));
		let s = `${san} sets a trap: ${DeepPct(j.trap_err)} of ${Math.round(r.opp_rating_used)}-rated opponents go wrong (after ${j.san}: ${DeepPct(j.played_err)}).`;
		let slip = this.slip(after, j.trap_d);
		if (slip) s += ` Likeliest slip: ${slip}.`;
		if (typeof j.sf_best_cp === "number" && typeof j.trap_d.sf === "number" && j.sf_best_cp - j.trap_d.sf > 0) {
			s += ` It costs ${((j.sf_best_cp - j.trap_d.sf) / 100).toFixed(2)} pawns by Stockfish.`;
		}
		return s;
	},

	text_must_know: function(j, r) {
		// The move to learn: Stockfish's best, or the move played when it is as good (within 10 cp).
		let learn_move = j.sf_best;
		if (j.played !== j.sf_best && typeof j.sf_played === "number" && j.sf_best_cp - j.sf_played <= 10) learn_move = j.played;
		let learn = this.san_at(j, learn_move);
		let likely = this.san_at(j, j.likely);
		let s = `Learn ${learn}${learn_move === j.played ? " (as played)" : ""}. A ${Math.round(r.my_rating)} player most likely plays ${likely} (${DeepPct(j.likely_p)}), which loses ${(j.likely_loss_cp / 100).toFixed(2)} pawns by Stockfish (${Math.round(j.likely_loss_win)} points of winning chance).`;
		s += ` Good moves here are found ${DeepPct(j.good_chance)} of the time.`;
		if (j.in_prep) s += ` This is inside your prep (move ${j.fullmove} of ${r.prep_moves}).`;
		return s;
	},

	text_hard_me: function(j, r) {
		let s = `Hard decision: ${j.good.length} of ${j.legal} moves keep the value, and a ${Math.round(r.my_rating)} player finds one ${DeepPct(j.good_chance)} of the time.`;
		if (j.played_good) {
			s += ` You found ${j.san}.`;
		} else if (typeof j.gain === "number") {
			s += ` ${j.san} lost ${Math.round(j.gain)} points.`;
		}
		return s;
	},

	text_opp_error: function(j, r) {
		let s = `${j.san} loses ${Math.round(j.loss * 50)} points. Maia expected it ${DeepPct(j.p)} of the time at ${Math.round(r.opp_rating_used)}; the good moves together were ${DeepPct(j.good_chance)} likely.`;
		if (j.best) s += ` Best was ${this.san_at(j, j.best)}.`;
		return s;
	},

	text_opp_hard: function(j, r) {
		return `The opponent faced a hard decision (good moves only ${DeepPct(j.good_chance)} likely at ${Math.round(r.opp_rating_used)}) and found ${j.san}.`;
	},

	// --------------------------------------------------------------------------------------------
	// Annotated PGN

	export_pgn: function(project, root, r, layer, kind = "game") {

		let rep = this.report(project, root, r, layer);
		let notes = new Map();				// node -> {nag, comments[], variations[[moves]]}
		let note = (node) => {
			if (!notes.has(node)) notes.set(node, {nag: "", comments: [], variations: []});
			return notes.get(node);
		};
		for (let j of rep.lists.my_errors) {
			let n = note(j.node);
			n.nag = j.blunder ? "??" : "?";
			n.comments.push(j.err_text);
			if (j.best) n.variations.push(this.variation(j.best, j.best_d));
		}
		for (let j of rep.lists.improve) {
			let n = note(j.node);
			if (!n.nag) n.nag = j.gain >= 2 * r.good_points ? "?" : j.gain >= r.good_points ? "?!" : "";
			n.comments.push(j.text);
			n.variations.push(this.variation(j.best, j.best_d));
		}
		for (let j of rep.lists.traps) {
			note(j.node).comments.push(j.trap_text);
			if (j.trap !== j.best || !rep.lists.improve.includes(j)) note(j.node).variations.push(this.variation(j.trap, j.trap_d));
		}
		for (let j of rep.lists.must_know) {
			let n = note(j.node);
			n.comments.push("Must know: " + j.must_text);
		}
		for (let j of rep.lists.hard_me) {
			let n = note(j.node);
			if (j.played_good && !n.nag) n.nag = "!";
			n.comments.push(j.hard_text);
		}
		for (let j of rep.lists.opp_errors) {
			let n = note(j.node);
			n.nag = j.loss >= 0.6 ? "??" : "?";
			n.comments.push(j.text);
		}
		for (let j of rep.lists.opp_hard) {
			note(j.node).comments.push(j.hard_text);
		}

		// The prep summary: its positions get their comments in place, the lines go in the header.
		let summary = [];
		if (kind === "prep") {
			let prep = this.prep_report(project, root, r);
			let at = (node, text) => {
				if (node.parent) note(node).comments.push(text);
				else summary.push(text);
			};
			for (let x of prep.wrong) at(x.node, "Prep risk: " + x.text);
			for (let x of prep.traps) at(x.node, "Prep trap: " + x.text + (x.compare_text ? " " + x.compare_text : ""));
			for (let x of prep.gaps) at(x.node, "Prep gap: " + x.text);
			// New ideas: on the idea's own move where the tree has it, else beside your file's move.
			for (let x of prep.ideas || []) {
				let child = x.node.children.find(c => c.move === x.move);
				let refc = x.node.children.find(c => c.move === x.ref);
				let text = "New idea " + x.label + "!?" + (x.adopted ? " (in your prep)" : "") + ": " + x.text + (x.compare_text ? " " + x.compare_text : "");
				if (child) {
					let n = note(child);
					if (!n.nag) n.nag = "!?";
					n.comments.push(text);
				} else if (refc) {
					let n = note(refc);
					n.comments.push(text);
					n.variations.push(this.variation(x.move, x.d));
				} else {
					at(x.node, text);
				}
			}
			let lines = prep.lines.map((l, i) => `${i + 1}) ${l.name}: must-know ${l.must}, you ${l.me_turns ? DeepPct(l.me_ok) : "-"}, ` +
				`opponent ${l.opp_turns ? DeepPct(l.opp_ok) : "-"} without a mistake, chances ${typeof l.value === "number" ? Math.round(DeepPoints(l.value)) + "%" : "?"}.`);
			summary.unshift(`Prep summary. Lines: ${lines.join(" ")}`);
		}

		let t = root.tags || {};
		let tags = [];
		for (let k of ["Event", "Site", "Date", "Round", "White", "Black", "Result", "WhiteElo", "BlackElo", "ECO"]) {
			if (t[k]) tags.push(`[${k} "${SafeStringPGN(UnsafeStringHTML(t[k]))}"]`);
		}
		tags.push(`[Annotator "Human Chess GUI deep analysis"]`);
		let start = root.board.fen(true);
		if (start !== "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") {
			tags.push(`[FEN "${start}"]`, `[SetUp "1"]`);
		}
		let header = `I play ${r.side}; opponent model ${Math.round(r.opp_rating_used)} (${r.opp_rating_note}), me ${Math.round(r.my_rating)}; prep to move ${r.prep_moves}; style ${r.style}. Practical chances are expected results in % against that opponent.`;
		let tokens = [`{${this.pgn_comment(header)}}`];
		for (let x of summary) tokens.push(`{${this.pgn_comment(x)}}`);
		this.movetext(root, notes, tokens);
		tokens.push(t.Result || "*");
		return tags.join("\n") + "\n\n" + this.wrap(tokens) + "\n";
	},

	variation: function(move, d) {		// The move, then the likely line from its look-ahead.
		let line = [move];
		if (d && d.deep && Array.isArray(d.deep.main)) {
			for (let step of d.deep.main.slice(0, 3)) {
				if (!step.m) break;
				line.push(step.m);
				if (!step.me) break;
				line.push(step.me);
			}
		}
		return line;
	},

	pgn_comment: function(s) {
		return String(s).replace(/[{}]/g, "");
	},

	movetext: function(node, notes, tokens) {
		// Main line move, then its siblings as variations, like Nibbler's writer.
		let children = node.children;
		if (!children.length) return;
		let main = children[0];
		this.write_move(main, true, notes, tokens);
		for (let side of children.slice(1)) {
			tokens.push("(");
			this.write_move(side, true, notes, tokens);
			this.movetext(side, notes, tokens);
			tokens.push(")");
		}
		let after_variations = children.length > 1 || (notes.get(main) && notes.get(main).variations.length);
		this.movetext_continue(main, notes, tokens, after_variations);
	},

	movetext_continue: function(node, notes, tokens, force_number) {
		let children = node.children;
		if (!children.length) return;
		let main = children[0];
		this.write_move(main, force_number, notes, tokens);
		for (let side of children.slice(1)) {
			tokens.push("(");
			this.write_move(side, true, notes, tokens);
			this.movetext_continue(side, notes, tokens, false);
			tokens.push(")");
		}
		let after = children.length > 1 || (notes.get(main) && notes.get(main).variations.length > 0);
		this.movetext_continue(main, notes, tokens, after);
	},

	write_move: function(node, force_number, notes, tokens) {
		let board = node.parent.board;
		let san = DeepSan(board, node.move);
		let n = notes.get(node);
		let num = board.active === "w" ? `${board.fullmove}.` : (force_number ? `${board.fullmove}...` : "");
		tokens.push(num + san + (n && n.nag ? n.nag : ""));
		if (!n) return;
		for (let c of n.comments) tokens.push(`{${this.pgn_comment(c)}}`);
		for (let v of n.variations) {
			let b = board;
			let parts = [];
			for (let i = 0; i < v.length; i++) {
				let m = b.c960_castling_converter(v[i]);
				if (b.illegal(m)) break;
				let s = b.nice_string(m);
				parts.push((b.active === "w" ? `${b.fullmove}.` : (i === 0 ? `${b.fullmove}...` : "")) + s);
				b = b.move(m);
			}
			if (parts.length) tokens.push("(", ...parts, ")");
		}
	},

	wrap: function(tokens) {
		let lines = [];
		let line = "";
		for (let token of tokens) {
			// Comments can be long; split them into words for wrapping.
			let words = token.startsWith("{") ? token.split(" ") : [token];
			for (let w of words) {
				if (line.length + w.length + 1 > 79 && line !== "") {
					lines.push(line);
					line = w;
				} else {
					if (line.length > 0 && !line.endsWith("(") && w !== ")") line += " ";
					line += w;
				}
			}
		}
		if (line) lines.push(line);
		return lines.join("\n");
	},
};

// ------------------------------------------------------------------------------------------------
// The view: dialog, progress and report in the human view panel.

function NewDeepView() {

	let dv = Object.create(deep_view_props);
	dv.mode = null;					// null (closed), "dialog", "running", "report", "error"
	dv.values = null;				// dialog values
	dv.show_more = false;
	dv.project = null;
	dv.project_path = null;
	dv.report_cache = null;
	dv.progress = null;
	dv.stop_requested = false;
	dv.open_details = new Set();	// report items whose details box is open
	dv.collapsed = new Set(["Likely lines (deepened)", "Opponent survived a hard decision"]);	// report sections folded away (these two start folded)
	dv.current_item = null;
	if (typeof window !== "undefined") {
		window.addEventListener("keydown", (event) => {
			if (dv.mode !== "report" || event.ctrlKey || event.metaKey || event.altKey) return;
			let ae = document.activeElement;
			if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable)) return;
			if (event.key === "n" || event.key === "N") { dv.step_item(1); event.preventDefault(); }
			else if (event.key === "p" || event.key === "P") { dv.step_item(-1); event.preventDefault(); }
		});
	}
	dv.message = "";
	dv.last_html = null;
	return dv;
}

let deep_view_props = {

	is_open: function() {
		return this.mode !== null;
	},

	panel: function() {
		return document.getElementById("hcepanel");
	},

	folder: function() {
		return path.join(require("os").homedir(), "Documents", "Human Chess Analyses");
	},

	close: function() {
		if (this.mode === "running") return;
		this.mode = null;
		this.last_html = null;
		human_view.last_draw_key = null;
	},

	// ---- Dialog

	open_dialog: function() {
		if (this.mode === "running") {
			this.draw(true);
			return;
		}
		if (!hub.engine.ever_received_uciok) {
			hub.set_special_message("The engine has not started yet.", "blue");
			return;
		}
		let saved = config.deep_settings || {};
		let v = Object.assign({}, DEEP_DEFAULTS, saved);
		// Ratings and style from the engine settings, unless chosen here before.
		if (saved.opp_rating === undefined) v.opp_rating = Math.round(parseFloat(human_view.current_option("OpponentModelRating"))) || DEEP_DEFAULTS.opp_rating;
		if (saved.my_rating === undefined) v.my_rating = Math.round(parseFloat(human_view.current_option("OpponentModelOwnRating"))) || DEEP_DEFAULTS.my_rating;
		if (saved.style === undefined) v.style = human_view.current_option("Style") || DEEP_DEFAULTS.style;
		let lock = config.hce_player_side;
		if (lock === "White" || lock === "Black") v.side = lock;
		this.values = v;
		this.mode = "dialog";
		this.draw(true);
	},

	dialog_html: function() {
		let v = this.values;
		let root = hub.tree.root;
		let r = DeepCore.resolve_settings(v, root);
		let t = root.tags || {};
		let html = [];
		html.push(`<div class="hce_header"><span class="hce_title">Deep analysis</span><span><span class="hce_button" data-hce="deep_close">Close</span></span></div>`);
		html.push(`<div class="hce_caption">Analyses every position of this game, from the end of each line back to the start, and saves the result so you can reopen it later. Live analysis pauses meanwhile.</div>`);
		html.push(this.recent_html());
		html.push(`<div class="deep_game"><b>${DeepEscape(UnsafeStringHTML(t.White || "White"))} – ${DeepEscape(UnsafeStringHTML(t.Black || "Black"))}</b> ${DeepEscape(UnsafeStringHTML(t.Date || ""))} · ${DeepCore.collect(root).length} positions</div>`);
		// A PGN with several games: offer to analyse them together as a prep file.
		let games = hub.pgndata ? hub.pgndata.count() : 0;
		let is_prep = DeepCore.looks_like_prep(root);
		if (this.merge_note) html.push(`<div class="hce_note">${DeepEscape(this.merge_note)}</div>`);
		if (games > 1 && !/^Prep:/.test(UnsafeStringHTML(t.Event || ""))) {
			html.push(`<div class="deep_resolved">The loaded file has ${games} games. To analyse them together as one prep file, ` +
				`<span class="hce_button" data-hce="deep_merge">Merge all ${games} games</span></div>`);
		}
		html.push(`<div class="hce_caption">The report will be the ${is_prep ? "<b>prep summary</b> (this looks like a prep file: several lines)" : "<b>game review</b>"}; you can switch to the other one afterwards.</div>`);
		html.push(`<div class="deep_recipes"><span class="hce_dim">I want to:</span>`);
		for (let rc of DEEP_RECIPES) {
			html.push(`<span class="hce_button deep_recipe" data-hce="deep_recipe" data-recipe="${rc.id}" title="${DeepEscape(rc.text)}">${DeepEscape(rc.label)}</span>`);
		}
		html.push(`</div>`);
		if (this.recipe_note) html.push(`<div class="hce_note">${DeepEscape(this.recipe_note)}</div>`);
		html.push(`<div class="hce_settings">`);
		for (let s of DEEP_SETTINGS) {
			if (s.group === "more" && !this.show_more) continue;
			if (s.group === "deepen" && v.deepen === "Off") continue;
			html.push(this.setting_html(s, v));
			if (s.key === "opp_rating_source") {
				html.push(`<div class="deep_resolved">Opponent model for this game: <b>${r.opp_rating_used}</b> (${DeepEscape(r.opp_rating_note)})</div>`);
			}
		}
		html.push(`<div><span class="hce_link" data-hce="deep_more">${this.show_more ? "Fewer settings" : "More settings (thresholds, nodes, depths)"}</span></div>`);
		html.push(`<div class="deep_resolved">${this.estimate_text(r, root)}</div>`);
		html.push(`<div class="deep_resolved">This run: ${r.fast_nodes} nodes per position (second look ${Math.round(r.fast_nodes * r.deep_mult)}), Stockfish depth ${r.sf_fast} / ${r.sf_deep}, at most ${r.minutes} minutes${r.compare.length ? `, extra opponent ratings ${r.compare.join(", ")}` : ""}.</div>`);
		html.push(`<div class="hce_settings_buttons"><span class="hce_button hce_button_primary" data-hce="deep_start">Start analysis</span>`);
		html.push(`<span class="hce_button" data-hce="deep_close">Cancel</span></div>`);
		html.push(`</div>`);
		return html.join("");
	},

	// A time estimate from the speed of your last runs (seconds per position per 1000 nodes).
	estimate_text: function(r, root) {
		let n = DeepCore.collect(root).length;
		let spk = config.deep_speed && config.deep_speed.spk;
		if (!spk) return `Time: this file has ${n} positions. An estimate appears after your first run (the engine's speed on this computer is not known yet); the run stops after ${r.minutes} minutes at most.`;
		let first = n * r.fast_nodes / 1000 * spk;
		let second = Math.min(n, 30) * r.fast_nodes * r.deep_mult / 1000 * spk;
		let compare = r.compare.length * Math.min(n, 30) * r.fast_nodes / 1000 * spk;
		let fixed = (first + second + compare) / 60;
		let deepen = r.deepen !== "Off";
		let total = Math.min(r.minutes, fixed);
		let txt = `Estimated time: about ${total < 1 ? "1" : Math.round(total)} minute${Math.round(total) === 1 ? "" : "s"} for the first and second look at ${n} positions${r.compare.length ? " and the extra ratings" : ""}`;
		if (fixed > r.minutes) txt += `, which is more than the ${r.minutes}-minute budget, so the run will stop early (run it again to continue)`;
		else if (deepen) txt += `, then deepening until the lines become unlikely or the ${r.minutes}-minute budget is used`;
		return txt + ". (From your last runs' speed.)";
	},

	setting_html: function(s, v) {
		let val = v[s.key] === undefined || v[s.key] === null ? "" : String(v[s.key]);
		let attr = `data-deep="${s.key}"`;
		let html = [`<label class="hce_setting"><span class="hce_setting_label">${DeepEscape(s.label)}</span>`];
		if (s.kind === "choice") {
			html.push(`<select ${attr}>`);
			for (let ch of s.choices) html.push(`<option value="${DeepEscape(ch)}"${ch === val ? " selected" : ""}>${DeepEscape(ch)}</option>`);
			html.push(`</select>`);
		} else if (s.kind === "rating") {
			html.push(`<input type="number" min="600" max="2900" step="50" ${attr} value="${DeepEscape(val)}">`);
		} else if (s.kind === "number") {
			html.push(`<input type="number" min="${s.min}" max="${s.max}" step="${s.step}" ${attr} value="${DeepEscape(val)}"${s.placeholder ? ` placeholder="${DeepEscape(s.placeholder)}"` : ""}>`);
		} else {
			html.push(`<input type="text" class="hce_text" ${attr} value="${DeepEscape(val)}"${s.placeholder ? ` placeholder="${DeepEscape(s.placeholder)}"` : ""}>`);
		}
		let extra = s.key === "budget" && DEEP_BUDGETS[val] ? " " + DEEP_BUDGETS[val].help : "";
		let n = parseFloat(val);
		if (s.equiv === "cp" && Number.isFinite(n)) extra += n > 0 ? ` Now: ${DeepPawns(n)} = about ${Math.round(DeepWin(n))}% winning chance.` : " Now: off.";
		if (s.equiv === "win" && Number.isFinite(n)) extra += ` Now: ${n} points = about ${(DeepCpForPoints(n) / 100).toFixed(2)} pawns near equality, ${(DeepCpForPoints(n, 300) / 100).toFixed(2)} pawns from +3.00.`;
		html.push(`<span class="hce_help">${DeepEscape(s.help + extra)}</span></label>`);
		return html.join("");
	},

	apply_recipe: function(id) {
		let rc = DEEP_RECIPES.find(x => x.id === id);
		if (!rc) return;
		Object.assign(this.values, rc.values);
		this.recipe_note = `${rc.label}: ${rc.text}`;
		this.draw(true);
	},

	change: function(target) {
		if (target.dataset && target.dataset.noteKey && this.project) {
			let notes = this.project.notes = this.project.notes || {};
			let n = notes[target.dataset.noteKey] = notes[target.dataset.noteKey] || {};
			if (target.dataset.noteField === "reviewed") n.reviewed = target.checked;
			else n.note = target.value;
			n.at = new Date().toISOString();
			if (!n.reviewed && !n.note) delete notes[target.dataset.noteKey];
			try { if (this.project_path) DeepCore.save(this.project, this.project_path); } catch (err) {}
			this.draw(true);
			return;
		}
		if (this.mode !== "dialog" || !target.dataset || !target.dataset.deep) return;
		this.values[target.dataset.deep] = target.value;
		this.draw(true);
	},

	// ---- Running

	// mode: "full" (from the dialog), "here" (deepen below the board position)
	// or "level" (one more half-move under every position of the tree).
	// mode "deeper": "here" below node, with a much deeper look at node itself first.
	start: async function(mode = "full", node = null) {
		if (this.mode === "running") return;
		let boost = mode === "deeper";
		if (boost) mode = "here";
		let root = hub.tree.root;
		if (!this.values) this.values = Object.assign({}, DEEP_DEFAULTS, config.deep_settings || {});
		let r = DeepCore.resolve_settings(this.values, root);
		config.deep_settings = {};
		for (let s of DEEP_SETTINGS) config.deep_settings[s.key] = this.values[s.key];
		hub.save_config();

		// Reuse the project of this game (same start and main line) when it is open or saved under the usual name.
		let game = DeepMainLine(root);
		let project = this.project && DeepCore.game_id(this.project) === game ? this.project : null;
		let filepath = project ? this.project_path : path.join(this.folder(), DeepCore.default_filename(root));
		if (!project && fs.existsSync(filepath)) {
			try {
				let p = DeepCore.load(filepath);
				if (DeepCore.game_id(p) === game) project = p;
				else filepath = UniqueFilepath(filepath);
			} catch (err) {
				filepath = UniqueFilepath(filepath);
			}
		}
		if (!project) project = DeepCore.new_project(root, r);
		DeepCore.add_lines(root, project);			// The engine's earlier lines, if the board does not have them.
		project.source_pgn = DeepCore.file_pgn(root);	// Your own moves and variations, as they are now.
		project.tags = Object.assign({}, root.tags || {});
		project.game_id = game;
		let from = mode === "here" ? (node || hub.tree.node) : null;
		this.project = project;
		this.project_path = filepath;
		this.report_cache = null;
		this.stop_requested = false;
		this.mode = "running";
		this.progress = {phase: "starting the engine", i: 0, total: 0, elapsed: 0};
		this.settings = r;
		this.redraw_tree();

		let resume = config.behaviour;
		if (resume !== "halt") hub.set_behaviour("halt");
		this.draw(true);

		let filepath_engine = hub.engine.filepath;
		let ec = engineconfig[filepath_engine] || {};
		let saved_options = Object.assign({}, ec.options || {});
		for (let k of ["MultiPV", "ExplainMoves", "PlayerSide", "OpponentModelRating", "OpponentModelOwnRating", "Style",
			"PrepMoves", "PrepPlayerEase", "SoundnessDepth", "SoundnessTimeMs", "ExplainGoodLoss", "ExplainHardShare"]) delete saved_options[k];

		let last_save = Date.now();
		try {
			let run = await DeepCore.run({
				project,
				root,
				settings: r,
				mode,
				from,
				boost,
				make_engine: async (options) => {
					let eng = DeepEngine(filepath_engine, ec.args || [], path.dirname(filepath_engine));
					this.engine = eng;
					await eng.start(Object.assign({}, saved_options, options));
					return eng;
				},
				on_progress: (p) => {
					this.progress = p;
					if (Date.now() - last_save > 60000) {
						try { DeepCore.save(project, filepath); } catch (err) {}
						last_save = Date.now();
					}
				},
				should_stop: () => this.stop_requested || root.destroyed,
			});
			DeepCore.save(project, filepath);
			// Remember this computer's speed for the next estimate.
			if (run.done >= 5 && run.seconds > 0) {
				let knodes = run.done * r.fast_nodes / 1000;
				let spk = run.seconds / Math.max(1, knodes);
				let old = config.deep_speed && config.deep_speed.spk;
				config.deep_speed = {spk: old ? (old + spk) / 2 : spk, at: new Date().toISOString()};
				hub.save_config();
			}
			this.message = `Saved to ${filepath}.` + (run.added ? ` Added ${run.added} positions along the likely lines; they are variations in the move list.` : "") +
				(run.stopped ? ` Stopped early (${run.stopped}); run it again to continue.` : "");
			this.mode = "report";
		} catch (err) {
			try { DeepCore.save(project, filepath); } catch (e) {}
			this.message = `The analysis stopped with an error: ${err.message || err}. What was done is saved in ${filepath}.`;
			this.mode = "report";
		}
		this.engine = null;
		this.report_cache = null;
		this.redraw_tree();
		this.draw(true);
		if (resume && resume !== "halt") hub.set_behaviour(resume);
	},

	redraw_tree: function() {
		if (hub.tree.root.destroyed) return;
		hub.tree.tree_version++;
		hub.tree.dom_from_scratch();
	},

	stop: function() {
		this.stop_requested = true;
		if (this.engine) this.engine.stop();
	},

	progress_html: function() {
		let p = this.progress || {};
		let html = [];
		html.push(`<div class="hce_header"><span class="hce_title">Deep analysis running</span><span><span class="hce_button" data-hce="deep_stop">Stop and save</span></span></div>`);
		let frac = p.total ? p.i / p.total : 0;
		html.push(`<div class="deep_phase">${DeepEscape(p.phase || "")}: position ${Math.min(p.i + 1, p.total || 0)} of ${p.total || "?"}</div>`);
		html.push(`<svg class="deep_progress" viewBox="0 0 100 4" preserveAspectRatio="none"><rect x="0" y="0" width="100" height="4" class="deep_track"></rect><rect x="0" y="0" width="${(frac * 100).toFixed(1)}" height="4" class="deep_fill"></rect></svg>`);
		let mins = Math.floor((p.elapsed || 0) / 60000), secs = Math.floor(((p.elapsed || 0) % 60000) / 1000);
		html.push(`<div class="hce_dim">Elapsed ${mins}:${String(secs).padStart(2, "0")} of at most ${this.settings ? this.settings.minutes : "?"} minutes. Steps: first look at every position (end of each line first), second look at the critical ones${this.settings && this.settings.compare.length ? ", then the extra opponent ratings" : ""}.</div>`);
		html.push(`<div class="hce_dim">Saving to ${DeepEscape(this.project_path || "")}</div>`);
		return html.join("");
	},

	// ---- Report

	report: function() {
		if (!this.project) return null;
		if (!this.report_cache) {
			let r = this.settings || DeepCore.resolve_settings(this.project.settings || {}, hub.tree.root);
			this.settings = r;
			this.report_cache = DeepCore.report(this.project, hub.tree.root, r);
		}
		return this.report_cache;
	},

	// Which report to show: the one you chose, else the prep summary for a prep file.
	kind: function() {
		if (this.report_kind) return this.report_kind;
		return DeepCore.looks_like_prep(hub.tree.root) ? "prep" : "game";
	},

	prep_report: function() {
		let rep = this.report();
		if (!rep) return null;
		if (!rep.prep) rep.prep = DeepCore.prep_report(this.project, hub.tree.root, rep.settings);
		return rep.prep;
	},

	prep_html: function() {
		let prep = this.prep_report();
		let r = prep.settings;
		let html = [];
		let rating = Math.round(r.opp_rating_used);
		html.push(`<div class="hce_status">You play <b>${DeepEscape(r.side)}</b> · opponent model ${rating} · you ${Math.round(r.my_rating)} · prep to move ${r.prep_moves} · style ${DeepEscape(r.style)}`);
		if (prep.missing) html.push(` · <span class="hce_warn">${prep.missing} moves not analysed yet</span>`);
		html.push(`</div>`);
		if (prep.added) html.push(`<div class="deep_resolved">${prep.added} lines added by deepening (the opponent's likely deviations and your answers).</div>`);
		html.push(this.about_html());

		// 1. The lines.
		html.push(`<div class="deep_section"><div class="deep_section_title">Your lines <span class="hce_dim">(${prep.lines.length})</span> ` + HceHelp(`Each end of your file is one line, named from where it splits off. Must-know: your moves inside your prep that a ${Math.round(r.my_rating)} player would likely miss. You / Opponent: the chance to get through the line and its likely continuation without a mistake (for you only after your prep). Chances: your practical chances at the end of the line, backed up from the deepened lines.`) + `</div>`);
		let cmp = prep.compare || [];
		html.push(`<table class="deep_lines"><tr><th>Line</th><th>Split</th><th>Must-know</th><th>You</th><th>Opponent</th>`);
		for (let c of cmp) html.push(`<th>Opp. ${c}</th>`);
		html.push(`<th>Chances</th></tr>`);
		for (let l of prep.lines) {
			let split = l.split_turn === "opp" ? `opp. ${DeepPct(l.split_p)}` : l.split_turn === "me" ? "your choice" : "";
			let you = l.me_turns ? DeepPct(l.me_ok) : "–";
			html.push(`<tr class="deep_item" data-hce="deep_goto_pos" data-node="${l.node.id}">`);
			html.push(`<td data-hce="deep_goto_pos" data-node="${l.node.id}">${DeepEscape(l.name)}</td><td>${split}</td><td>${l.must}</td><td>${you}</td><td>${l.opp_turns ? DeepPct(l.opp_ok) : "–"}</td>`);
			for (let c of l.compare || []) html.push(`<td>${typeof c.opp_ok === "number" ? DeepPct(c.opp_ok) : "?"}</td>`);
			html.push(`<td>${typeof l.value === "number" ? Math.round(DeepPoints(l.value)) + "%" : "?"}</td></tr>`);
		}
		html.push(`</table></div>`);
		if (r.ideas !== "Off") html.push(this.ideas_html(prep));

		let section = (title, caption, list, extra) => {
			html.push(this.section_head(title, list.length, caption));
			if (this.collapsed.has(title)) { html.push(`</div>`); return; }
			if (!list.length) html.push(`<div class="hce_dim">None.</div>`);
			for (let x of list) {
				let id = `${title}|${x.node.id}|${x.move || ""}`;
				let open = this.open_details.has(id);
				html.push(`<div class="deep_item${open ? " deep_item_open" : ""}" data-hce="deep_item" data-pos="1" data-node="${x.node.id}" data-id="${DeepEscape(id)}">`);
				html.push(`<span class="deep_toggle">${open ? "▾" : "▸"}</span> ${this.note_badge(x.move && x.child ? x.child : x.node, null)}<span class="deep_text">${DeepEscape(x.text || "")}</span>`);
				if (extra) html.push(extra(x));
				html.push(`</div>`);
				if (open) html.push(x.move && x.child ? this.details_html(x.child, null, null) : this.details_html(x.node, null, x.st ? x.st.best : null));
			}
			html.push(`</div>`);
		};
		section("Where you are likeliest to go wrong", `Your turns that your file does not answer inside your prep (where it ends, after your prep, or after the opponent deviates), ranked by how likely the position is times your chance of a mistake.`, prep.wrong);
		section("Traps for the opponent", `The opponent's turns on your lines, ranked by how likely the position is times the opponent's chance of a mistake (losing more than ${r.good_points} points).`, prep.traps,
			x => x.compare_text ? `<div class="deep_compare">${DeepEscape(x.compare_text)}</div>` : "");
		section("Gaps to fill", `Opponent moves over ${r.reply_min}% inside your prep that your file does not cover, ranked by how often they come times how hard your answer is.`, prep.gaps);

		// What to prep: the must-know list, as in the game review.
		html.push(`<div class="deep_section"><div class="deep_section_title">What to prep <span class="hce_dim">(${prep.must_know.length})</span> ` + HceHelp(`Positions where your likely move at your rating is worse than Stockfish's best by more than ${r.flag_win} points of winning chance: the moves to memorise.`) + `</div>`);
		if (!prep.must_know.length) html.push(`<div class="hce_dim">None.</div>`);
		for (let j of prep.must_know) {
			let id = `must|${j.node.id}`;
			let open = this.open_details.has(id);
			html.push(`<div class="deep_item${open ? " deep_item_open" : ""}" data-hce="deep_item" data-node="${j.node.id}" data-id="${DeepEscape(id)}"><span class="deep_toggle">${open ? "▾" : "▸"}</span> <span class="deep_move">${DeepEscape(j.label)}</span> `);
			html.push(`<span class="deep_text">${DeepEscape(j.must_text || "")}</span></div>`);
			if (open) html.push(this.details_html(j.node.parent, j.node.move, j.sf_best || null));
		}
		html.push(`</div>`);
		html.push(`<div class="hce_dim">N / P: next / previous item. Click a line or a position to go there on the board.</div>`);
		return html.join("");
	},

	// New ideas: cards for the best few, then the list with details and "Add to my prep".
	ideas_html: function(prep) {
		let r = prep.settings;
		let list = prep.ideas || [];
		let title = "New ideas";
		let html = [this.section_head(title, list.length, `Sound moves your file does not have (at most ${r.idea_win} points of winning chance below Stockfish's best) that give at least ${r.idea_points} more points of practical score than your file's move, or make the opponent go wrong at least ${r.idea_trap} points more often. Where the opponent leaves your file, they are compared with Stockfish's best answer. Ranked by expected gain: how often the position comes (the opponent's moves by the model's chances) times the points gained (after the check, the points that survived it). Each idea is checked against the opponent's likely replies for ${r.idea_plies} half-moves.`)];
		if (this.collapsed.has(title)) { html.push(`</div>`); return html.join(""); }
		if (!list.length) {
			html.push(`<div class="hce_dim">None found${prep.missing ? " yet (some positions are not analysed)" : ""}. Lower the idea thresholds under More settings to see smaller ideas.</div></div>`);
			return html.join("");
		}
		// Cards for the top ideas.
		let flip = r.side === "Black";
		html.push(`<div class="deep_cards">`);
		for (let x of list.slice(0, 6)) {
			let kind = x.checked ? (x.holds ? "good" : "bad") : "chance";
			let status = x.adopted ? "in your prep" : x.checked ? (x.holds ? "holds against the replies" : "does not hold") : "not checked yet";
			html.push(`<div class="deep_card deep_card_${kind}" data-hce="deep_card" data-node="${x.node.id}" data-pos="1" data-id="${DeepEscape(title + "|" + x.node.id + "|" + x.move)}" data-sec="${title}" title="${DeepEscape(x.text)}">` +
				this.mini_board(x.node.board, x.move, flip) +
				`<div class="deep_card_kind">New idea · ${DeepEscape(status)}</div><div class="deep_card_move">${DeepEscape(x.label)}!?</div>` +
				`<div class="deep_card_text">${x.gain >= 0 ? "+" : ""}${Math.round(x.gain)} points instead of ${DeepEscape(DeepSan(x.node.board, x.ref))}` +
				`${x.trap_gain >= 1 ? `, opponent goes wrong ${DeepPct(x.err)}` : ""}</div>` +
				`<div class="deep_card_info">comes in ${x.reach >= 0.1 ? DeepPct(x.reach) : (x.reach * 100).toFixed(1) + "%"} of games · Stockfish ${DeepEscape(DeepEval(x.d.sf))}</div></div>`);
		}
		html.push(`</div>`);
		for (let x of list) {
			let id = `${title}|${x.node.id}|${x.move}`;
			let open = this.open_details.has(id);
			html.push(`<div class="deep_item${open ? " deep_item_open" : ""}" data-hce="deep_item" data-pos="1" data-node="${x.node.id}" data-id="${DeepEscape(id)}">`);
			html.push(`<span class="deep_toggle">${open ? "▾" : "▸"}</span> <span class="deep_move">${DeepEscape(x.label)}!?</span> ${x.adopted ? `<span class="deep_tag_good">in your prep</span> ` : ""}${this.note_badge(x.node, x.move)}`);
			html.push(`<span class="deep_text">${DeepEscape(x.text)}</span>`);
			if (x.compare_text) html.push(`<div class="deep_compare">${DeepEscape(x.compare_text)}</div>`);
			html.push(`</div>`);
			if (open) {
				html.push(`<div class="deep_details_extra">` + (x.adopted ? `<span class="hce_dim">This idea and its likely replies are in your prep.</span>`
					: `<span class="hce_button hce_button_primary" data-hce="deep_adopt" data-node="${x.node.id}" data-move="${DeepEscape(x.move)}" title="Adds the idea and the opponent's likely replies (${r.idea_plies} half-moves) to your prep: it counts as your file from now on, and goes into the exported PGN.">Add to my prep</span>`) + `</div>`);
				html.push(this.details_html(x.node, x.ref_in_file ? x.ref : null, x.move));
			}
		}
		html.push(`</div>`);
		return html.join("");
	},

	adopt_idea: function(node_id, move) {
		let node = this.find_node(node_id);
		if (!node || !this.project) return;
		let rep = this.report();
		let child = node.children.find(c => c.move === move);
		if (!child) {
			if (node.board.illegal(move)) return;
			child = node.make_move(move);
			child.deep_added = true;
			this.project.added = this.project.added || [];
			this.project.added.push(child.history());
		}
		let r = this.settings || DeepCore.resolve_settings(this.project.settings || {}, hub.tree.root);
		let line = DeepCore.adopt(this.project, hub.tree.root, child, rep ? rep.layer : DeepCore.layer_key(r, r.opp_rating_used), r.idea_plies);
		try { if (this.project_path) DeepCore.save(this.project, this.project_path); } catch (err) {}
		this.report_cache = null;
		this.message = `Added to your prep: ${DeepCore.line_text(line)}. It now counts as your file; export the annotated PGN to take it with you.`;
		this.redraw_tree();
		if (hub.tree.set_node(child)) hub.position_changed(false, true);
		this.draw(true);
	},

	report_html: function() {
		let rep = this.report();
		let html = [];
		let kind = rep ? this.kind() : "game";
		html.push(`<div class="hce_header"><span class="hce_title">${kind === "prep" ? "Prep summary" : "Game review"}</span><span>`);
		html.push(`<span class="hce_button" data-hce="deep_export">Export annotated PGN</span>`);
		html.push(`<span class="hce_button" data-hce="deep_again">Run again / settings</span>`);
		html.push(`<span class="hce_button" data-hce="deep_close">Close</span></span></div>`);
		html.push(`<div class="deep_actions">`);
		if (rep) html.push(`<span class="hce_button" data-hce="deep_kind" title="Switch between the summary of your prep file and the move-by-move review.">${kind === "prep" ? "Show game review" : "Show prep summary"}</span> `);
		html.push(`Deepen: `);
		html.push(`<span class="hce_button" data-hce="deep_here" title="Deepen the likely lines below the position on the board, with the dialog's settings.">Go deeper from this position</span>`);
		html.push(`<span class="hce_button" data-hce="deep_level" title="Add one more half-move under every position of the tree: the likely replies, or your best answer.">Whole tree one level</span></div>`);
		if (this.message) html.push(`<div class="hce_note">${DeepEscape(this.message)}</div>`);
		if (!rep) {
			html.push(`<div class="hce_empty">No analysis loaded.</div>`);
			return html.join("");
		}
		if (kind === "prep") {
			html.push(this.prep_html());
			return html.join("");
		}
		let r = rep.settings;
		html.push(`<div class="hce_status">You play <b>${DeepEscape(r.side)}</b> · opponent model ${Math.round(r.opp_rating_used)} · you ${Math.round(r.my_rating)} · prep to move ${r.prep_moves} · style ${DeepEscape(r.style)}`);
		if (rep.missing) html.push(` · <span class="hce_warn">${rep.missing} moves not analysed yet</span>`);
		html.push(`</div>`);

		html.push(this.curve_svg(rep));
		html.push(this.key_cards_html(rep));
		html.push(this.about_html());

		let c = rep.counts;
		html.push(`<table class="deep_counts"><tr><th>${HceHelp(`Hard decision: good moves were less than ${r.hard_share}% likely for a player of that rating. Solved: a good move was found anyway. Mistake: lost more than ${r.good_points} points of practical score. Your hard decisions inside your prep are listed as must-know moves instead.`)}</th><th>Moves</th><th>Hard decisions</th><th>Solved</th><th>Mistakes</th></tr>`);
		html.push(`<tr><td>You</td><td>${c.me.moves}</td><td>${c.me.hard}</td><td>${c.me.solved}</td><td>${c.me.errors}</td></tr>`);
		html.push(`<tr><td>Opponent</td><td>${c.opp.moves}</td><td>${c.opp.hard}</td><td>${c.opp.solved}</td><td>${c.opp.errors}</td></tr></table>`);

		let section = (title, caption, list, text_key, extra) => {
			html.push(this.section_head(title, list.length, caption));
			if (this.collapsed.has(title)) { html.push(`</div>`); return; }
			if (!list.length) html.push(`<div class="hce_dim">None.</div>`);
			for (let j of list) {
				let id = `${title}|${j.node.id}`;
				let open = this.open_details.has(id);
				html.push(`<div class="deep_item${open ? " deep_item_open" : ""}" data-hce="deep_item" data-node="${j.node.id}" data-id="${DeepEscape(id)}">`);
				html.push(`<span class="deep_toggle">${open ? "▾" : "▸"}</span> `);
				html.push(`<span class="deep_move">${DeepEscape(j.label)}</span>${j.main ? "" : ` <span class="hce_dim">(variation)</span>`} ${this.note_badge(j.node.parent, j.node.move)}`);
				html.push(`<span class="deep_text">${DeepEscape(j[text_key] || "")}</span>`);
				if (extra) html.push(extra(j));
				html.push(`</div>`);
				if (open) html.push(this.details_html(j.node.parent, j.node.move, j.best || j.trap || null));
			}
			html.push(`</div>`);
		};
		let compare = (j, key) => {
			if (!j.compare || !j.compare.length) return "";
			let parts = j.compare.map(x => `${x.rating}: ${DeepPct(key === "err" ? x.err : x.good_chance)}`);
			return `<div class="deep_compare">Other opponent ratings: ${parts.join(" · ")}</div>`;
		};
		if (rep.added) {
			let v = typeof rep.root_value === "number" ? Math.round(DeepPoints(rep.root_value)) : null;
			let f = typeof rep.root_first === "number" ? Math.round(DeepPoints(rep.root_first)) : null;
			html.push(`<div class="deep_resolved">${rep.added} lines added by deepening.${v !== null && f !== null ? ` Practical chances at the start: ${v}% after deepening (first look ${f}%).` : ""}</div>`);
		}
		section("Your mistakes", `Your moves that lost more than ${r.good_points} points of practical chances against the best move (over ${2 * r.good_points} = blunder). Red on the graph.`, rep.lists.my_errors, "err_text");
		section("Likely lines (deepened)", `Where the game could have gone: the opponent's likely replies (over ${r.reply_min}%) and your answers, followed until a line is less than ${r.stop_below}% likely. Chances are counted from where the line leaves the PGN; values are backed up from the deepest positions.`, rep.lists.deepened, "deep_text");
		section("Your missed chances", `Moves that were not mistakes, but where another sound move (costing at most ${r.flag_win} points of winning chance by Stockfish) gave at least ${r.flag_points} more points of practical chances. Missed mates are always listed. ${r.win_floor > 0 ? `Above the winning floor (${DeepEval(r.win_floor)}) other moves are not listed: every move staying above it is good enough.` : ""}`, rep.lists.improve, "text");
		section("Traps you could have set", `Sound moves after which the opponent goes wrong at least ${r.trap_points} points more often than after the move played.`, rep.lists.traps, "trap_text", j => compare(j, "err"));
		section("Must-know moves (what to prep)", `Positions where your likely move at your rating is worse than Stockfish's best by more than ${r.flag_win} points of winning chance. Inside your prep, these are the moves to memorise.`, rep.lists.must_know, "must_text");
		section("Your hard decisions (after your prep)", `Turns where good moves were hard to find for you.`, rep.lists.hard_me, "hard_text");
		section("Opponent's mistakes", `Moves that lost more than ${r.good_points} points, with how likely the model thought they were.`, rep.lists.opp_errors, "text", j => compare(j, "good"));
		section("Opponent survived a hard decision", `Turns where the opponent found a good move although good moves were unlikely.`, rep.lists.opp_hard, "hard_text", j => compare(j, "good"));
		html.push(`<div class="hce_dim">N / P: next / previous item. Click a moment to go there on the board. Numbers come from the engine's search and are only as reliable as its depth; the second look uses more nodes for the moments listed here.</div>`);
		return html.join("");
	},

	// Size, search tree map and run history, behind one button to keep the report short.
	about_html: function() {
		let open = this.show_about;
		let html = [`<div class="deep_about"><span class="hce_button" data-hce="deep_about">${open ? "Hide" : "Show"} details of this analysis</span> ` +
			`<span class="hce_dim">size, move tree, runs</span></div>`];
		if (open) {
			html.push(this.overview_html());
			html.push(this.tree_html());
			html.push(this.runs_html());
		}
		return html.join("");
	},

	overview_html: function() {
		let rep = this.report();
		if (!rep) return "";
		let o = DeepCore.overview(this.project, hub.tree.root, rep.layer);
		let mins = Math.round(o.seconds / 60);
		let cell = (label, value, help) => `<div class="deep_stat"><div class="deep_stat_v">${value}</div><div class="deep_stat_l">${label} ${help ? HceHelp(help) : ""}</div></div>`;
		return `<div class="deep_stats">` +
			cell("positions analysed", o.positions, "Different positions the engine analysed for these settings and ratings.") +
			cell("engine lines added", o.added, "Lines the deepening added past the PGN: the opponent's likely replies and your answers.") +
			cell("deepest engine line", `${o.deepest} half-moves`, "How far the longest added line goes past the point where it leaves the PGN.") +
			cell("branching", o.branching.toFixed(2), "Average number of moves explored per position that has any. 1.00 is a single line; higher means the tree spreads into more alternatives.") +
			cell("nodes searched", o.nodes >= 1e6 ? (o.nodes / 1e6).toFixed(1) + "M" : o.nodes >= 1e3 ? Math.round(o.nodes / 1e3) + "k" : o.nodes, "The engine's total search for these positions. More nodes = more reliable numbers.") +
			cell("time", `${mins} min in ${o.runs} run${o.runs === 1 ? "" : "s"}`, "") +
			`</div>`;
	},

	// The move tree, as an opening explorer shows it: one row per stretch of moves
	// without a branch, indented under the position where the lines split. Each
	// row: how likely its first move was, your practical chances and Stockfish's
	// score after its last move, and how deeply that position was searched.
	// The game's own moves start open, the engine's added lines closed.
	tree_html: function() {
		let rep = this.report();
		if (!rep) return "";
		let project = this.project, root = hub.tree.root, layer = rep.layer, r = rep.settings;
		let values = DeepCore.backup(project, root, r, layer);
		let size = new Map();
		let count = (node) => {
			let n = 1;
			for (let c of node.children) n += count(c);
			size.set(node, n);
			return n;
		};
		count(root);
		this.tree_toggled = this.tree_toggled || new Set();
		let rows = [], limit = 300, more = 0, branches = 0;
		let entry_of = n => DeepCore.entry(project, DeepKey(n.board), layer);
		let prob_of = (node, c) => {
			let e = entry_of(node);
			let d = e ? e.moves[c.move] : null;
			return d ? (e.turn === "opp" ? d.p : d.own) : null;
		};
		// At a split: the line goes on with the game's move (else the likeliest);
		// the other moves are alternatives, listed indented when opened.
		let split = node => {
			let kids = node.children.slice().sort((a, b) => (a.deep_added ? 1 : 0) - (b.deep_added ? 1 : 0) || (prob_of(node, b) || 0) - (prob_of(node, a) || 0));
			return {next: kids[0], alts: kids.slice(1)};
		};
		// One line from first: a row per stretch up to each split, alternatives under it.
		let line = (first, indent) => {
			let cur = first;
			while (cur) {
				let chain = [cur];
				while (chain[chain.length - 1].children.length === 1) chain.push(chain[chain.length - 1].children[0]);
				let last = chain[chain.length - 1];
				if (rows.length >= limit) { more++; return; }
				let ld = entry_of(last.parent);
				let md = ld ? ld.moves[last.move] : null;
				let v = values.get(last);
				let sp = last.children.length > 1 ? split(last) : null;
				let open = sp && this.tree_toggled.has(last.id);
				if (sp) branches++;
				rows.push({chain, last, indent, likely: prob_of(cur.parent, cur), sf: md && typeof md.sf === "number" ? md.sf : null,
					v: v ? v.v : null, here: entry_of(last), alts: sp ? sp.alts.length : 0, open, added: cur.deep_added});
				if (open) for (let a of sp.alts) line(a, indent + 1);
				cur = sp ? sp.next : null;
			}
		};
		line(root.children.length ? root.children[0] : null, 0);
		for (let c of root.children.slice(1)) line(c, 1);
		let fmt_n = n => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);
		let title = "Move tree";
		let html = [`<div class="deep_section"><div class="deep_section_title"><span class="hce_link" data-hce="deep_treemap">${this.show_tree_map ? "▾" : "▸"} ${title}</span> <span class="hce_dim">(${size.get(root) - 1} positions, ${branches} branch points)</span> ` +
			HceHelp("Every line of the analysis, like an opening explorer. The game runs down the left edge, a row per stretch of moves up to the next point where other moves were analysed; ▸ +N shows those N other moves, indented, each with its own line. Likely: how often that first move is played (the opponent model for the opponent's moves, the player model at your rating for yours). Your chances: your practical score after the row's last move, backed up from the deepest positions. Stockfish: its score there for you, with the winning chance. Searched: the engine's nodes and Stockfish's depth for the position after the row. Grey rows are lines the engine added. Click a row to go there.") + `</div>`];
		if (this.show_tree_map) {
			html.push(`<table class="deep_tree"><tr><th>Moves</th><th>Likely</th><th>Your chances</th><th>Stockfish</th><th>Searched</th></tr>`);
			for (let x of rows) {
				let tog = x.alts ? `<span class="deep_tree_tog" data-hce="deep_tree_toggle" data-node="${x.last.id}" title="${x.open ? "Hide" : "Show"} the ${x.alts} other move${x.alts === 1 ? "" : "s"} analysed after this row">${x.open ? "▾" : "▸"} +${x.alts}</span>` : `<span class="deep_tree_tog deep_tree_leaf"></span>`;
				let moves = DeepCore.line_text(x.chain);
				if (moves.length > 70) {
					let tail = DeepCore.line_text(x.chain.slice(-2));
					moves = DeepCore.line_text(x.chain.slice(0, 3)) + ` … (${x.chain.length} half-moves) … ` + tail;
				}
				let ch = typeof x.v === "number" ? Math.round(DeepPoints(x.v)) : null;
				let chcls = ch === null ? "" : ch >= 60 ? "deep_good" : ch <= 40 ? "deep_bad" : "";
				let searched = x.here ? `${fmt_n(x.here.n || 0)} · SF ${x.here.sfd || "?"}` : (x.last.terminal_reason() ? x.last.terminal_reason() : "not yet");
				html.push(`<tr class="deep_tree_row${x.added ? " deep_tree_added" : ""}">` +
					`<td class="deep_ind${Math.min(x.indent, 8)}">${tog}<span class="hce_link" data-hce="deep_goto_pos" data-node="${x.last.id}">${DeepEscape(moves)}</span></td>` +
					`<td>${typeof x.likely === "number" ? DeepPct(x.likely) : ""}</td><td class="${chcls}">${ch === null ? "?" : ch + "%"}</td>` +
					`<td>${x.sf === null ? "?" : DeepEscape(DeepEval(x.sf))}</td><td class="hce_dim">${DeepEscape(searched)}</td></tr>`);
			}
			html.push(`</table>`);
			if (more) html.push(`<div class="hce_dim">${more} more rows not shown: close some branches.</div>`);
		}
		html.push(`</div>`);
		return html.join("");
	},

	// Key moments: small boards of the few positions that decided most, each with
	// the one-line lesson. Click one to open its item in the report.
	key_cards_html: function(rep) {
		let picks = [];
		let take = (list, sec, kind, label, n, text_key, filter) => {
			for (let j of list.filter(filter || (() => true)).slice(0, n)) picks.push({j, sec, kind, label: typeof label === "function" ? label(j) : label, text: j[text_key] || ""});
		};
		let L = rep.lists;
		take(L.my_errors, "Your mistakes", "bad", j => j.allows_mate || j.blunder ? "Your blunder" : j.missed_mate ? "Missed mate" : "Your mistake", 3, "err_text");
		take(L.improve, "Your missed chances", "chance", "Missed mate", 2, "text", j => j.missed_mate);
		take(L.opp_errors, "Opponent's mistakes", "good", "Opponent's mistake", 2, "text", j => j.main);
		take(L.traps, "Traps you could have set", "chance", "Trap you could set", 1, "trap_text", j => j.main);
		take(L.improve, "Your missed chances", "chance", "Missed chance", 1, "text", j => !j.missed_mate);
		take(L.must_know, "Must-know moves (what to prep)", "prep", "Must-know move", 1, "must_text", j => j.main);
		let seen = new Set();
		picks = picks.filter(x => { if (seen.has(x.j.node.id)) return false; seen.add(x.j.node.id); return true; }).slice(0, 8);
		if (!picks.length) return "";
		picks.sort((a, b) => a.j.node.depth - b.j.node.depth || 0);
		let flip = rep.settings.side === "Black";
		let html = [`<div class="deep_cards">`];
		for (let x of picks) {
			let j = x.j;
			let pos = j.node.parent;
			let e = DeepCore.entry(this.project, DeepKey(pos.board), rep.layer);
			let first = x.text.split(/(?<=[.!?])\s+/)[0];
			let below = 0;
			let cnt = n => { for (let c of n.children) { below++; cnt(c); } };
			cnt(pos);
			let info = e ? `${below} positions explored below · ${e.n >= 1000 ? Math.round(e.n / 1000) + "k" : e.n} nodes · SF depth ${e.sfd || "?"}` : "";
			html.push(`<div class="deep_card deep_card_${x.kind}" data-hce="deep_card" data-node="${j.node.id}" data-id="${DeepEscape(x.sec + "|" + j.node.id)}" data-sec="${DeepEscape(x.sec)}" title="${DeepEscape(x.text)}">` +
				this.mini_board(pos.board, j.played, flip) +
				`<div class="deep_card_kind">${DeepEscape(x.label)}</div><div class="deep_card_move">${DeepEscape(j.label)}</div>` +
				`<div class="deep_card_text">${DeepEscape(first)}</div><div class="deep_card_info">${DeepEscape(info)}</div></div>`);
		}
		html.push(`</div>`);
		return html.join("");
	},

	// A small board, from your side, with the move's squares marked.
	mini_board: function(board, move, flip) {
		let from = move ? move.slice(0, 2) : "", to = move ? move.slice(2, 4) : "";
		let cells = [];
		for (let row = 0; row < 8; row++) {
			for (let col = 0; col < 8; col++) {
				let x = flip ? 7 - col : col, y = flip ? 7 - row : row;
				let sq = "abcdefgh"[x] + (8 - y);
				let piece = board.state[x][y];
				let light = (x + y) % 2 === 0;
				let mark = sq === from || sq === to ? " deep_mb_mark" : "";
				let bg = piece ? ` data-piece="${piece}"` : "";		// Drawn after the HTML is in (inline styles are blocked).
				cells.push(`<div class="deep_mb_sq ${light ? "deep_mb_light" : "deep_mb_dark"}${mark}"${bg}></div>`);
			}
		}
		return `<div class="deep_mb">${cells.join("")}</div>`;
	},

	// The recent analysis files in the analyses folder, newest first (read once per change).
	recent: function() {
		let dir = this.folder();
		let files = [];
		try {
			files = fs.readdirSync(dir).filter(f => /\.hca$/i.test(f)).map(f => {
				let full = path.join(dir, f);
				return {file: f, full, mtime: fs.statSync(full).mtimeMs};
			});
		} catch (err) {
			return [];
		}
		files.sort((a, b) => b.mtime - a.mtime);
		this.recent_cache = this.recent_cache || new Map();
		return files.slice(0, 8).map(f => {
			let c = this.recent_cache.get(f.full);
			if (!c || c.mtime !== f.mtime) {
				let info = {positions: 0, ratings: [], lines: 0, side: "", kind: ""};
				try {
					let p = DeepCore.load(f.full);
					info.positions = Object.keys(p.positions || {}).length;
					info.lines = (p.added || []).length;
					info.side = (p.settings || {}).side || "";
					let ratings = new Set();
					for (let pos of Object.values(p.positions || {})) {
						for (let l of Object.keys(pos.layers || {})) { let m = / opp (\d+) /.exec(l); if (m) ratings.add(m[1]); }
						if (ratings.size > 5) break;
					}
					info.ratings = Array.from(ratings);
					info.kind = /^Prep:/.test(String((p.tags || {}).Event || "")) || /\[Event "Prep:/.test(p.source_pgn || "") ? "prep" : "game";
				} catch (err) {
					info.error = true;
				}
				c = Object.assign({mtime: f.mtime}, info);
				this.recent_cache.set(f.full, c);
			}
			return Object.assign({}, f, c);
		});
	},

	recent_html: function() {
		let list = this.recent();
		this.recent_list = list;
		if (!list.length) return "";
		let html = [`<div class="deep_section"><div class="deep_section_title">Recent analyses</div>`];
		html.push(HceCaption("Open one to see its report again, or to continue it with more depth or other ratings."));
		html.push(`<table class="deep_recent">`);
		list.forEach((f, i) => {
			let when = new Date(f.mtime);
			let date = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")} ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
			let detail = f.error ? "could not be read" : `${f.kind === "prep" ? "prep file" : "game"} · ${f.side} · ${f.positions} positions · ${f.lines} engine lines · opponent ${f.ratings.join(", ")}`;
			html.push(`<tr><td><span class="hce_button" data-hce="deep_open" data-index="${i}">Open</span></td><td><b>${DeepEscape(f.file.replace(/\.hca$/i, ""))}</b><div class="hce_dim">${date} · ${DeepEscape(detail)}</div></td></tr>`);
		});
		html.push(`</table></div>`);
		return html.join("");
	},

	section_head: function(title, count, caption) {
		let closed = this.collapsed.has(title);
		return `<div class="deep_section"><div class="deep_section_title"><span class="hce_link deep_collapse" data-hce="deep_collapse" data-sec="${DeepEscape(title)}">${closed ? "▸" : "▾"} ${title}</span> <span class="hce_dim">(${count})</span>${caption ? " " + HceHelp(caption) : ""}</div>`;
	},

	note_key: function(pos, move) {
		return `${DeepKey(pos.board)}|${move || ""}`;
	},

	note_badge: function(pos, move) {
		if (!this.project || !pos) return "";
		let n = (this.project.notes || {})[this.note_key(pos, move)];
		if (!n) return "";
		let out = "";
		if (n.reviewed) out += `<span class="deep_tag_good">reviewed</span> `;
		if (n.note) out += `<span class="deep_tag_played" title="${DeepEscape(n.note)}">note</span> `;
		return out;
	},

	notes_html: function(pos, move) {
		let key = this.note_key(pos, move);
		let n = (this.project.notes || {})[key] || {};
		return `<div class="deep_notes"><label><input type="checkbox" data-note-key="${DeepEscape(key)}" data-note-field="reviewed"${n.reviewed ? " checked" : ""}> Reviewed</label>` +
			`<textarea rows="2" placeholder="Your note on this moment (saved in the analysis file)" data-note-key="${DeepEscape(key)}" data-note-field="note">${DeepEscape(n.note || "")}</textarea></div>`;
	},

	runs_html: function() {
		let runs = (this.project && this.project.runs) || [];
		let title = "Runs";
		let html = [this.section_head(title, runs.length)];
		if (!this.collapsed.has(title) && runs.length) {
			html.push(HceCaption("Every run on this file: when, with which settings and ratings, and what it did. Ratings and styles are kept as separate layers, so an older run's numbers are not lost."));
			html.push(`<table class="deep_runs"><tr><th>Started</th><th>Settings</th><th>Positions</th><th>Lines added</th><th>Time</th><th></th></tr>`);
			for (let run of runs.slice().reverse()) {
				let st = run.settings || {};
				let when = String(run.started || "").replace("T", " ").slice(0, 16);
				let set = `${st.side || "?"} · opp. ${Math.round(st.opp_rating_used || st.opp_rating || 0)}${(st.compare || []).length ? " + " + st.compare.join(", ") : ""} · me ${Math.round(st.my_rating || 0)} · ${st.style || "?"} · prep ${st.prep_moves} · ${st.budget || ""} (${st.fast_nodes} nodes, SF ${st.sf_fast}/${st.sf_deep})`;
				html.push(`<tr><td>${DeepEscape(when)}</td><td>${DeepEscape(set)}</td><td>${run.done || 0}</td><td>${run.added || 0}</td><td>${Math.round((run.seconds || 0) / 60)} min</td><td>${run.stopped ? DeepEscape("stopped: " + run.stopped) : ""}</td></tr>`);
			}
			html.push(`</table>`);
		}
		html.push(`</div>`);
		return html.join("");
	},

	// N / P: the next or previous item of the report, with its details open.
	step_item: function(dir) {
		let panel = this.panel();
		if (!panel) return;
		let items = Array.from(panel.querySelectorAll(".deep_item[data-hce=deep_item]"));
		if (!items.length) return;
		let i = items.findIndex(el => el.dataset.id === this.current_item);
		i = i < 0 ? (dir > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + dir));
		let el = items[i];
		this.current_item = el.dataset.id;
		this.open_details = new Set([el.dataset.id]);
		this.goto_node(parseInt(el.dataset.node, 10), el.dataset.pos === "1");
		this.draw(true);
		let again = Array.from(panel.querySelectorAll(".deep_item[data-hce=deep_item]")).find(x => x.dataset.id === this.current_item);
		if (again) again.scrollIntoView({block: "nearest"});
	},

	// The details box under a report item: every move of the position with its numbers,
	// how deeply it was searched, and buttons to explore it.
	details_html: function(pos, played, best) {
		if (!pos) return "";
		let rep = this.report();
		let r = rep.settings;
		let entry = DeepCore.entry(this.project, DeepKey(pos.board), rep.layer);
		let html = [`<div class="deep_details">`];
		if (!entry) {
			html.push(`<div class="hce_dim">This position has not been analysed yet. "Search deeper here" analyses it.</div>`);
		} else {
			let good_q = r.good_points / 50;
			let list = Object.entries(entry.moves).map(([m, d]) => ({m, d, q: DeepQ(d)}));
			let me = entry.turn === "me";
			let st = DeepCore.turn_stats(entry, r);
			let q_max = Math.max(...list.filter(x => typeof x.q === "number").map(x => x.q));
			let is_good = x => me ? (typeof x.q === "number" && q_max - x.q <= good_q) : (typeof x.d.loss === "number" && x.d.loss <= good_q);
			let chance = x => me ? x.d.own : x.d.p;
			list.sort((a, b) => (is_good(b) - is_good(a)) || ((chance(b) || 0) - (chance(a) || 0)));
			let goods = list.filter(is_good);
			html.push(`<div class="deep_details_head">${me ? "Your turn" : "Opponent's turn"}: ${goods.length} of ${list.length} moves keep the value ` +
				`(lose at most ${r.good_points} points); a ${me ? Math.round(r.my_rating) : Math.round(r.opp_rating_used)} player finds one ${DeepPct(st ? st.good_chance : null)} of the time.</div>`);
			html.push(`<table class="deep_moves"><tr><th>Move</th><th>${me ? "You play it" : "Opponent plays it"}</th><th>Your chances</th><th>Stockfish</th><th>Nodes</th><th></th></tr>`);
			let shown = list.slice(0, 12);
			for (let x of [played, best]) {
				if (x && !shown.some(y => y.m === x)) { let y = list.find(z => z.m === x); if (y) shown.push(y); }
			}
			for (let x of shown) {
				let tags = [];
				if (is_good(x)) tags.push(`<span class="deep_tag_good">good</span>`);
				if (x.m === played) tags.push(`<span class="deep_tag_played">played</span>`);
				if (x.m === best) tags.push(`<span class="deep_tag_best">suggested</span>`);
				if (entry.pick && x.m === entry.pick.m && x.m !== best) tags.push(`<span class="deep_tag_best">engine pick</span>`);
				let sf = typeof x.d.sf === "number" ? DeepEval(x.d.sf) : "?";
				html.push(`<tr class="${is_good(x) ? "deep_row_good" : ""}"><td>${DeepEscape(DeepSan(pos.board, x.m))}</td><td>${DeepPct(chance(x))}</td>` +
					`<td>${typeof x.q === "number" ? Math.round(DeepPoints(x.q)) + "%" : "?"}</td><td>${sf}</td><td>${typeof x.d.n === "number" && x.d.n > 0 ? x.d.n : "–"}</td><td>${tags.join(" ")}</td></tr>`);
			}
			html.push(`</table>`);
			if (list.length > shown.length) html.push(`<div class="hce_dim">${list.length - shown.length} more moves, all unlikely.</div>`);
			let look = 0;
			for (let x of list) if (x.d.deep && typeof x.d.deep.seen === "number") look = Math.max(look, x.d.deep.seen);
			html.push(`<div class="deep_details_search">Search: ${entry.n} nodes · Stockfish depth ${entry.sfd || "?"} · looked ${look} opponent moves ahead · ` +
				`reliability <b>${DeepCore.reliability(entry)}</b> ${HceHelp("Low: a quick first look, numbers can move a few points with more search. Medium: the second look. High: Normal or Overnight budget, or 'Search deeper here'.")}</div>`);
		}
		html.push(`<div class="deep_details_buttons">`);
		if (best && entry && entry.moves[best]) html.push(`<span class="hce_button" data-hce="deep_line" data-node="${pos.id}" data-move="${best}">Show the better line (${DeepEscape(DeepSan(pos.board, best))})</span>`);
		if (played && entry && entry.moves[played]) html.push(`<span class="hce_button" data-hce="deep_line" data-node="${pos.id}" data-move="${played}">Show what was played</span>`);
		html.push(`<span class="hce_button" data-hce="deep_deeper" data-node="${pos.id}" title="Analyse this position with 4 times the nodes and a deeper Stockfish, then deepen the likely lines below it.">Search deeper here</span>`);
		html.push(`</div>`);
		html.push(this.notes_html(pos, played));
		html.push(`</div>`);
		return html.join("");
	},

	find_node: function(id) {
		let target = null;
		let find = (node) => {
			if (node.id === id) { target = node; return; }
			for (let c of node.children) { if (!target) find(c); }
		};
		find(hub.tree.root);
		return target;
	},

	// "Show the better line": the engine's likely continuation as a variation, then the board follows it.
	show_line: function(id, move) {
		let pos = this.find_node(id);
		if (!pos || !this.project) return;
		let rep = this.report();
		let entry = DeepCore.entry(this.project, DeepKey(pos.board), rep.layer);
		let line = DeepCore.line_for(entry, pos.board, move, 8);
		if (!line.length) return;
		let existing = pos.children.find(c => c.move === line[0]);
		DeepCore.add_line(this.project, pos, line);
		try { DeepCore.save(this.project, this.project_path); } catch (err) {}
		this.redraw_tree();
		let first = existing || pos.children.find(c => c.move === line[0]);
		if (first && hub.tree.set_node(first)) hub.position_changed(false, true);
		this.message = `The line ${DeepCore.line_text(this.line_nodes(first, line.length))} is now in the move list${existing ? "" : " as a variation"}. Use the arrow keys to step through it.`;
		this.draw(true);
	},

	line_nodes: function(first, n) {
		let out = [];
		let cur = first;
		while (cur && out.length < n) {
			out.push(cur);
			cur = cur.children.find(c => c.deep_added) || cur.children[0];
		}
		return out;
	},

	// The game's curve: your practical chances (green) and Stockfish's evaluation as a
	// winning chance (blue), your side on top. Hover a move for its numbers, click to go there.
	curve_svg: function(rep) {
		let pts = rep.curve.filter(x => typeof x.q === "number");
		if (pts.length < 2) return "";
		let L = 30, R = 336, T = 8, B = 98, w = R - L, h = B - T, n = rep.curve.length;
		let X = i => (L + i / Math.max(1, n - 1) * w).toFixed(1);
		let Yp = pct => (B - pct / 100 * h).toFixed(1);
		let Yq = q => Yp(DeepPoints(q));
		let Ysf = cp => Yp(DeepPoints(QfromPawns(cp / 100)));
		let q_line = rep.curve.map((x, i) => typeof x.q === "number" ? `${X(i)},${Yq(x.q)}` : null).filter(Boolean).join(" ");
		let sf_line = rep.curve.map((x, i) => typeof x.sf === "number" ? `${X(i)},${Ysf(x.sf)}` : null).filter(Boolean).join(" ");
		let g = [];
		// Axes: 0, 25, 50, 75, 100 % and move numbers.
		for (let pct of [0, 25, 50, 75, 100]) {
			g.push(`<line x1="${L}" y1="${Yp(pct)}" x2="${R}" y2="${Yp(pct)}" class="${pct === 50 ? "deep_mid" : "deep_grid"}"></line>`);
			g.push(`<text x="${L - 3}" y="${(parseFloat(Yp(pct)) + 2.5).toFixed(1)}" class="deep_axis" text-anchor="end">${pct}%</text>`);
		}
		g.push(`<text x="${L + 3}" y="${T + 7}" class="deep_axis deep_axis_me">you better</text>`);
		g.push(`<text x="${L + 3}" y="${B - 3}" class="deep_axis deep_axis_opp">opponent better</text>`);
		let last_move = null;
		let step = Math.max(1, Math.ceil((rep.curve[n - 1].fullmove - rep.curve[0].fullmove) / 8 / 5) * 5);
		rep.curve.forEach((x, i) => {
			if (x.fullmove === last_move || x.fullmove % step !== 0 && i !== 0) return;
			last_move = x.fullmove;
			g.push(`<line x1="${X(i)}" y1="${B}" x2="${X(i)}" y2="${B + 2}" class="deep_grid"></line>`);
			g.push(`<text x="${X(i)}" y="${B + 8}" class="deep_axis" text-anchor="middle">${x.fullmove}</text>`);
		});
		g.push(`<polyline points="${sf_line}" class="deep_sf"></polyline>`, `<polyline points="${q_line}" class="deep_q"></polyline>`);
		let mark_cls = new Map([[rep.lists.my_errors, "deep_mark_err"], [rep.lists.improve, "deep_mark_me"], [rep.lists.opp_errors, "deep_mark_opp"]]);
		for (let list of [rep.lists.improve, rep.lists.opp_errors, rep.lists.my_errors]) {
			for (let j of list) {
				let i = rep.curve.findIndex(x => x.label === j.label);
				if (i >= 0 && j.main && typeof rep.curve[i].q === "number") {
					g.push(`<circle cx="${X(i)}" cy="${Yq(rep.curve[i].q)}" r="${list === rep.lists.my_errors ? 3 : 2.6}" class="${mark_cls.get(list)}"></circle>`);
				}
			}
		}
		// The difficulty strip: one cell per move, in your row or the opponent's, coloured by how
		// likely a player of that rating finds a good move (green easy, amber, red hard); a white
		// frame marks a move that lost value.
		let SY = {me: 114, opp: 122};
		g.push(`<text x="${L - 3}" y="${SY.me + 4.5}" class="deep_axis" text-anchor="end">you</text>`);
		g.push(`<text x="${L - 3}" y="${SY.opp + 4.5}" class="deep_axis" text-anchor="end">opp.</text>`);
		let cw = w / Math.max(1, n);
		rep.curve.forEach((x, i) => {
			if (typeof x.good_chance !== "number") return;
			let cls = x.good_chance >= 0.6 ? "deep_easy" : x.good_chance >= 0.4 ? "deep_medium" : "deep_hard";
			let tip = `${x.label}: ${x.mover === "me" ? "you" : "the opponent"} had ${x.good_n} good move${x.good_n === 1 ? "" : "s"} of ${x.legal}, found ${DeepPct(x.good_chance)} of the time` +
				(x.ok ? "" : " · this move lost value");
			let cx = L + (i / Math.max(1, n - 1)) * w - cw / 2;
			g.push(`<rect x="${Math.max(L, cx).toFixed(1)}" y="${SY[x.mover]}" width="${Math.max(0.6, cw - 0.4).toFixed(1)}" height="6" class="${cls}${x.ok ? "" : " deep_lost"}" data-hce="deep_goto_pos" data-node="${x.node}" data-tip="${DeepEscape(tip)}"></rect>`);
		});

		// Hover and click areas, one per move.
		let half = w / Math.max(1, n - 1) / 2;
		rep.curve.forEach((x, i) => {
			let tip = `${x.label} (${x.mover === "me" ? "your move" : "opponent"})`;
			if (typeof x.q === "number") tip += ` · your practical chances ${Math.round(DeepPoints(x.q))}%`;
			if (typeof x.sf === "number") tip += ` · Stockfish ${DeepEval(x.sf)} (${x.sf >= 0 ? "you" : "opponent"} better)`;
			let x0 = Math.max(L, parseFloat(X(i)) - half);
			g.push(`<rect x="${x0.toFixed(1)}" y="${T}" width="${(Math.min(R, parseFloat(X(i)) + half) - x0).toFixed(1)}" height="${h}" class="deep_hover" data-hce="deep_goto_pos" data-node="${x.node}" data-tip="${DeepEscape(tip)}"></rect>`);
		});
		return `<div class="deep_curve"><svg viewBox="0 0 340 132" class="deep_curve_svg">${g.join("")}</svg>` +
			`<div id="deep_readout" class="deep_readout">Hover the graph to see each move's numbers.</div>` +
			`<div class="hce_caption"><span class="deep_key_q">━</span> your chances · <span class="deep_key_sf">━</span> Stockfish · <span class="deep_dot_err">●</span> your mistakes · <span class="deep_dot_me">●</span> missed chances · <span class="deep_dot_opp">●</span> opponent's mistakes ` +
			HceHelp("Green line: your practical chances against this opponent (expected result in %). Blue line: Stockfish's evaluation turned into a winning chance. Where the lines part, the position was harder for one side than the evaluation says. Strip below the graph: how hard each move was for you (top row) and the opponent (bottom row): green easy, amber, red hard; a white frame means the move lost value. Hover a move for its numbers; click to go there.") + `</div></div>`;
	},

	goto_node: function(id, exact = false) {		// exact: the position itself, else the one before the move
		let target = null;
		let find = (node) => {
			if (node.id === id) { target = node; return; }
			for (let c of node.children) { if (!target) find(c); }
		};
		find(hub.tree.root);
		if (target && hub.tree.set_node(exact ? target : (target.parent || target))) {
			hub.position_changed(false, true);
		}
	},

	export_pgn: function() {
		if (!this.project) {
			hub.set_special_message("Run or open a deep analysis first.", "blue");
			return;
		}
		let r = this.settings || DeepCore.resolve_settings(this.project.settings || {}, hub.tree.root);
		let text = DeepCore.export_pgn(this.project, hub.tree.root, r, undefined, this.kind());
		let out = (this.project_path || path.join(this.folder(), DeepCore.default_filename(hub.tree.root))).replace(/\.hca$/i, "") + " (annotated).pgn";
		try {
			fs.mkdirSync(path.dirname(out), {recursive: true});
			fs.writeFileSync(out, text);
			clipboard_write(text);
			this.message = `Annotated PGN saved to ${out} and copied to the clipboard.`;
			try { require("electron").shell.showItemInFolder(out); } catch (err) {}
		} catch (err) {
			this.message = `Could not save the PGN: ${err}`;
		}
		this.draw(true);
	},

	open_project: function(filepath) {
		let project;
		try {
			project = DeepCore.load(filepath);
		} catch (err) {
			alert(`Could not open ${filepath}: ${err.message || err}`);
			return;
		}
		if (this.mode === "running") {
			alert("A deep analysis is running. Stop it first.");
			return;
		}
		this.project = project;
		this.project_path = filepath;
		this.settings = null;
		this.report_cache = null;
		this.message = `Opened ${filepath}.` + ((project.added || []).length ? ` The engine's lines are variations in the move list.` : "");
		let root;
		try {
			root = DeepCore.build_tree(project);
		} catch (err) {
			alert(`Could not read the game in ${filepath}: ${err}`);
			return;
		}
		hub.tree.replace_tree(root);
		hub.position_changed(true, true);
		this.mode = "report";
		this.draw(true);
	},

	// ---- Events and drawing

	click: function(target) {
		let action = target.dataset.hce;
		if (action === "deep_close") this.close();
		else if (action === "deep_more") { this.show_more = !this.show_more; this.draw(true); }
		else if (action === "deep_recipe") this.apply_recipe(target.dataset.recipe);
		else if (action === "deep_start") this.start();
		else if (action === "deep_stop") this.stop();
		else if (action === "deep_export") this.export_pgn();
		else if (action === "deep_again") this.open_dialog();
		else if (action === "deep_goto") this.goto_node(parseInt(target.dataset.node, 10));
		else if (action === "deep_goto_pos") this.goto_node(parseInt(target.dataset.node, 10), true);
		else if (action === "deep_item") {
			let id = target.dataset.id;
			this.current_item = id;
			if (this.open_details.has(id)) this.open_details.delete(id);
			else this.open_details.add(id);
			this.goto_node(parseInt(target.dataset.node, 10), target.dataset.pos === "1");
			this.draw(true);
		}
		else if (action === "deep_collapse") {
			let sec = target.dataset.sec;
			if (this.collapsed.has(sec)) this.collapsed.delete(sec); else this.collapsed.add(sec);
			this.draw(true);
		}
		else if (action === "deep_about") { this.show_about = !this.show_about; this.show_tree_map = this.show_tree_map || this.show_about; this.draw(true); }
		else if (action === "deep_treemap") { this.show_tree_map = !this.show_tree_map; this.draw(true); }
		else if (action === "deep_tree_toggle") {
			let id = parseInt(target.dataset.node, 10);
			this.tree_toggled = this.tree_toggled || new Set();
			if (this.tree_toggled.has(id)) this.tree_toggled.delete(id); else this.tree_toggled.add(id);
			this.draw(true);
		}
		else if (action === "deep_adopt") this.adopt_idea(parseInt(target.dataset.node, 10), target.dataset.move);
		else if (action === "deep_card") {
			// Open the moment's item in its section, go there, and scroll to it.
			let id = target.dataset.id;
			this.collapsed.delete(target.dataset.sec);
			this.open_details.add(id);
			this.current_item = id;
			this.goto_node(parseInt(target.dataset.node, 10), target.dataset.pos === "1");
			this.draw(true);
			let el = Array.from(this.panel().querySelectorAll(".deep_item")).find(x => x.dataset.id === id);
			if (el) el.scrollIntoView({block: "start"});
		}
		else if (action === "deep_open") {
			let f = (this.recent_list || [])[parseInt(target.dataset.index, 10)];
			if (f) this.open_project(f.full);
		}
		else if (action === "deep_line") this.show_line(parseInt(target.dataset.node, 10), target.dataset.move);
		else if (action === "deep_deeper") {
			let node = this.find_node(parseInt(target.dataset.node, 10));
			if (node) this.start("deeper", node);
		}
		else if (action === "deep_kind") { this.report_kind = this.kind() === "prep" ? "game" : "prep"; this.draw(true); }
		else if (action === "deep_merge") hub.merge_pgn_games();
		else if (action === "deep_here") this.start("here");
		else if (action === "deep_level") this.start("level");
	},

	draw: function(force) {
		let panel = this.panel();
		if (!panel || !this.mode) return;
		let html;
		if (this.mode === "dialog") {
			if (!force && this.last_html) return;
			html = this.dialog_html();
		} else if (this.mode === "running") {
			html = this.progress_html();
		} else {
			if (!force && this.last_html && this.last_tree === hub.tree.root) return;
			this.last_tree = hub.tree.root;
			if (this.report_cache && this.report_cache.root !== hub.tree.root) this.report_cache = null;
			html = this.report_html();
			if (this.report_cache) this.report_cache.root = hub.tree.root;
		}
		if (html === this.last_html) return;
		this.last_html = html;
		if (!this.hover_bound) {
			// The graph's readout: the numbers of the move under the mouse.
			panel.addEventListener("mouseover", (event) => {
				let t = event.target;
				if (!t || !t.dataset || !t.dataset.tip) return;
				let out = document.getElementById("deep_readout");
				if (out) out.textContent = t.dataset.tip;
			});
			this.hover_bound = true;
		}
		let scroll = panel.scrollTop;
		panel.innerHTML = html;
		// The small boards' pieces (the page's security policy blocks inline style attributes).
		if (typeof images !== "undefined") {
			for (let sq of panel.querySelectorAll("[data-piece]")) {
				let im = images[sq.dataset.piece];
				if (im) sq.style["background-image"] = im.string_for_bg_style;
			}
		}
		panel.scrollTop = scroll;
	},
};

const deep_view = typeof document !== "undefined" && document.getElementById("hcepanel") ? NewDeepView() : null;
