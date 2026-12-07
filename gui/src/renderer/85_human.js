"use strict";

// Human Chess GUI: the "human view" panel.
//
// The human-centred engine (ExplainMoves) sends, about once a second, one
// "info string HCE move {json}" line per root move and then one
// "info string HCE pick {json}" line. This module stores them on the node's
// table, draws the panel on the right (pick, why, table, replies, settings),
// marks Stockfish's and the Lc0 network's choices on the board, and shows the
// numbers when the mouse is over a target square.
//
// Engine values are from the side to move: q, v and qb from -1 (loss) to 1
// (win); probabilities from 0 to 1; sf in centipawns.

const hce_panel = document.getElementById("hcepanel");
const hce_tooltip = document.getElementById("hcetooltip");

const HCE_OBJECTIVES = {
	stockfish: {label: "Stockfish's best", cls: "hce_obj_sf",
		text: "The engine plays Stockfish's best move: nothing else did better for practical chances."},
	trap: {label: "Trap", cls: "hce_obj_trap",
		text: "Chosen because the opponent is more likely to go wrong."},
	ease: {label: "Ease", cls: "hce_obj_ease",
		text: "Chosen because good moves stay easier to find for you."},
	natural: {label: "Natural move", cls: "hce_obj_natural",
		text: "Chosen because a human finds it more easily."},
	expected: {label: "Expected score", cls: "hce_obj_expected",
		text: "Chosen for the best expected result against the modelled opponent."},
};

// The settings page. Each page lists engine options; kind and range come from
// the engine's own "option" lines unless given here. Every other option the
// engine knows is on the last page.

const HCE_SETTING_PAGES = [
	{title: "Style & ratings",
	intro: "What the engine aims for, and how strong it assumes you and your opponent are.",
	settings: [
		{name: "Style", label: "Style", kind: "choice", choices: ["Trap", "Practical", "Coach", "Sound", "Custom"],
			help: "Trap: maximise the opponent's chances to go wrong. Practical: balanced. Coach: positions where natural moves keep the advantage. Sound: stay close to Stockfish. Custom: use your own soundness floor and ease weight."},
		{name: "OpponentModelOwnRating", label: "Your rating", kind: "rating",
			help: "Lichess-style rating the engine assumes for you (FIDE 1800 to 2400 is about Lichess 2000 to 2500)."},
		{name: "OpponentModelRating", label: "Opponent rating", kind: "rating",
			help: "Rating of the opponent the engine plays against."},
		{name: "SoundnessMaxLoss", label: "Soundness floor (cp)", min: 0, max: 10000, step: 10, custom_only: true,
			help: "Most centipawns a move may lose against Stockfish's best. Only used with Style Custom; the presets set it themselves."},
		{name: "PlayerEase", label: "Ease weight (0 to 1)", kind: "number", min: 0, max: 1, step: 0.05, custom_only: true,
			help: "How much the engine assumes you play like a human of your rating, so it prefers positions where good moves are easy to find. Only used with Style Custom."},
		{name: "PrepMoves", label: "My prep goes to move", kind: "number", min: 0, max: 300, step: 1,
			help: "Up to this move you are assumed to know your moves, so the engine may choose lines that need a series of hard moves from you; after it, your normal ease weight applies again. 0 = off. Needs the engine from December 2026 or later."},
		{name: "PrepPlayerEase", label: "Ease weight inside my prep", kind: "number", min: 0, max: 1, step: 0.05,
			help: "The ease weight used up to that move. 0 = you play your prepared moves perfectly."},
		{name: "WinningFloor", label: "Winning floor (cp)", kind: "number", min: 0, max: 10000, step: 50, equiv: "cp",
			help: "When Stockfish's best move is at least this good for you, a win is a win: every move that stays at or above it counts as good enough, moves below it are never played, and the engine picks the move that keeps you above it most easily instead of a sharp line only perfect play holds. 300 = +3.00. 0 = off. Not used when you are worse. Needs the engine from December 2026 or later."},
		{name: "WinningFloorEase", label: "Ease weight above the floor", kind: "number", min: 0, max: 1, step: 0.05,
			help: "How much, above the winning floor, the engine counts on the moves you would likely play yourself rather than the best ones (like the ease weight, which it replaces when higher). 1 = fully."},
	]},
	{title: "Stockfish",
	intro: "Before each search, Stockfish scores every legal move. Those scores fill the SF column and decide which moves are too unsound to play.",
	settings: [
		{name: "SoundnessDepth", label: "Stockfish depth", step: 1,
			help: "How deep Stockfish searches when it scores the moves. Deeper is more reliable but takes longer before the analysis starts. 14 takes 1 to 3 seconds; 20 can take 10 seconds or more."},
		{name: "SoundnessTimeMs", label: "Stockfish time limit (ms)", step: 500,
			help: "Stockfish stops at this time even if it has not reached the depth. 2000 = 2 seconds. For deep checks raise both the depth and this limit."},
		{name: "SoundnessMinEval", label: "Never play moves below (cp)", step: 10,
			help: "Moves Stockfish scores below this many centipawns for you are never played (unless every move is that bad). -10000 = no limit. Example: 0 means never choose a move that Stockfish thinks is worse than equal."},
		{name: "OpponentStockfishPath", label: "Stockfish program", kind: "text",
			help: "Where stockfish.exe is. The installer sets it; change it only to use a different Stockfish."},
		{name: "OpponentDeepTactics", label: "Closer look strength", kind: "number", step: 0.5,
			help: "During the search, Stockfish also double-checks the opponent's moves in important positions, so the engine does not count on the opponent missing an obvious tactic. 0 = off, 2 = default, higher = assume the opponent spots tactics more often."},
		{name: "OpponentDeepTacticsDepth", label: "Closer look depth", step: 1,
			help: "Stockfish's depth for that double-check."},
		{name: "OpponentDeepTacticsVisits", label: "Closer look after (visits)", step: 100,
			help: "How much the engine must have searched a position before Stockfish double-checks it. Lower = more checks, slower."},
		{name: "OpponentDeepTacticsThreads", label: "Closer look Stockfish copies", step: 1,
			help: "How many Stockfish copies run those double-checks at once (each uses one CPU thread)."},
	]},
	{title: "Look-ahead stats",
	intro: "How the trap statistics (survival, hard decisions, trap line) are counted. They only change what is shown, not which move the engine picks.",
	settings: [
		{name: "ExplainHorizon", label: "Look ahead (opponent moves)", step: 1,
			help: "How many of the opponent's moves ahead the survival chance, the likely line and the trap line look. The engine only knows as far as it searched, usually 3 to 6 moves on a GPU; the panel says when a line is shorter."},
		{name: "ExplainGoodLoss", label: "Good reply loses at most (points)", step: 1,
			help: "A reply counts as good when it gives up at most this many points of winning chances compared with the best reply. Lichess calls 10 an inaccuracy, 20 a mistake, 30 a blunder."},
		{name: "ExplainLooseLoss", label: "Looser limit (points)", step: 1,
			help: "Used for the second survival chance: how often the opponent gets through without ever losing more than this."},
		{name: "ExplainHardShare", label: "Hard decision below (%)", step: 5,
			help: "A turn is a hard decision when the good replies together are less likely than this, by Maia at the player's rating."},
	]},
	{title: "Human model",
	intro: "The Maia networks that predict how humans play, and how the engine uses them.",
	settings: [
		{name: "OpponentModelWeights", label: "Maia network (opponent)", kind: "net",
			help: "The human model for the opponent. Bigger Maia-3 networks predict better but are slower: 5m fast, 23m default, 79m most accurate."},
		{name: "PlayerModelWeights", label: "Maia network (you)", kind: "net", allow_empty: "Same as the opponent's",
			help: "The human model for your own moves (You find it, Ease). Empty = the opponent's Maia-3 network with the ratings swapped."},
		{name: "OpponentModelTemperature", label: "Opponent unpredictability", kind: "number", step: 0.05,
			help: "1 = as Maia predicts. Above 1 the opponent plays more varied (less predictable) moves, below 1 sticks more to the most likely move."},
		{name: "OpponentTactics", label: "Opponent sees quick tactics", kind: "number", step: 0.05,
			help: "How much the modelled opponent notices one-move tactics (captures, hanging pieces). 0 = pure Maia, 0.25 = default, 1 = always sees them."},
		{name: "OpponentEngineMix", label: "Make the opponent stronger", kind: "number", step: 0.05,
			help: "Mixes the Lc0 network's moves into the opponent's: 0 = pure human model, 1 = plays like the engine. Useful to prepare against a stronger, better-prepared opponent."},
		{name: "OpponentMinProbability", label: "Ignore replies below", kind: "number", step: 0.001,
			help: "Opponent moves Maia gives less than this probability are treated as never played (0.002 = 0.2%). Higher = faster search, but rare refutations may be missed."},
		{name: "OpponentCaution", label: "Caution", kind: "number", step: 0.05,
			help: "How much the engine fears a plausible refutation even when Maia thinks it is unlikely. 0 = trusts the model fully; higher = safer, fewer speculative traps."},
		{name: "OpponentHorizon", label: "Human model depth (half-moves)", step: 1,
			help: "How many half-moves ahead the opponent is modelled as a human. Beyond that, the opponent is assumed to play like the engine."},
		{name: "OpponentDiscount", label: "Prefer quick wins", kind: "number", step: 0.001,
			help: "A result counts this factor less for every half-move until the game ends, so quick wins are preferred. 1 = off."},
	]},
	{title: "Performance",
	intro: "Speed and memory. The defaults suit an RTX 3060 Ti; restart the GUI after changing the network or backend.",
	settings: [
		{name: "WeightsFile", label: "Lc0 network (main)", kind: "net", net_filter: "lc0",
			help: "The main Lc0 network (a .pb.gz file, e.g. BT4). Not the Maia network."},
		{name: "Threads", label: "Search threads", step: 1,
			help: "CPU threads feeding the GPU. 2 to 4 is usually best."},
		{name: "MinibatchSize", label: "GPU batch size", step: 16,
			help: "Positions sent to the GPU at once. 0 = automatic."},
		{name: "NNCacheSize", label: "Position cache", step: 100000,
			help: "How many network results are remembered. More uses more RAM."},
		{name: "RamLimitMb", label: "RAM limit (MB)", step: 256,
			help: "Stop growing the search tree at this much memory. 0 = no limit."},
		{name: "Backend", label: "GPU backend", kind: "combo",
			help: "How Lc0 talks to the GPU. Leave it as the installer set it unless told otherwise."},
	]},
	{title: "Advanced", advanced: true,
	intro: "Every other option the engine has, with the engine's own (technical) description. Change only if you know what it does.",
	settings: []},
];

// Options the GUI sets itself, or that make no sense to change here.
const HCE_HIDDEN_OPTIONS = ["ExplainMoves", "MultiPV", "VerboseMoveStats", "LogLiveStats", "UCI_ShowWDL", "UCI_Chess960",
	"UCI_ShowMovesLeft", "ScoreType", "SmartPruningFactor", "MoveOverheadMs", "ConfigFile", "Ponder", "UCI_Opponent",
	"UCI_RatingAdv", "TreeExportFile", "TreeExportDepth", "TreeExportWidth", "TreeExportMinShare", "PerPVCounters",
	"ContemptMode", "Contempt", "WDLCalibrationElo", "WDLEvalObjectivity", "ClearTree"];

const STYLE_PRESET_VALUES = {
	Trap: {PlayerEase: 0, SoundnessMaxLoss: 150},
	Practical: {PlayerEase: 0.35, SoundnessMaxLoss: 100},
	Coach: {PlayerEase: 0.7, SoundnessMaxLoss: 60},
	Sound: {PlayerEase: 0.5, SoundnessMaxLoss: 20},
};

function HceEscape(s) {
	return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function HcePct(x, digits = 0) {
	if (typeof x !== "number" || !Number.isFinite(x)) return "";
	return (x * 100).toFixed(digits);
}

function HceScore(q) {			// q from -1 to 1 -> expected score in %
	if (typeof q !== "number" || !Number.isFinite(q)) return "";
	return ((q + 1) * 50).toFixed(0);
}

function HceQPawns(q) {			// Lc0's usual conversion of Q to centipawns, for the hover text
	let x = Math.max(-0.999, Math.min(0.999, q));
	return HcePawns(Math.round(90 * Math.tan(1.5637541897 * x)));
}

function HceScoreCell(q) {
	if (typeof q !== "number" || !Number.isFinite(q)) return `<span class="hce_na">–</span>`;
	return `<span title="Expected score ${HceScore(q)}% for the side to move: about ${HceQPawns(q)} pawns">${HceScore(q)}%</span>`;
}

function HceHelp(text) {
	return `<span class="hce_q" title="${HceEscape(text)}">?</span>`;
}

function HceCaption(text) {
	return `<div class="hce_caption">${text}</div>`;
}

function HcePawns(cp) {
	if (typeof cp !== "number" || !Number.isFinite(cp)) return "";
	if (Math.abs(cp) >= 9900) {		// Stockfish's mates: +-(10000 - N), N moves (older engines: exactly 10000).
		let n = 10000 - Math.abs(cp);
		return (cp > 0 ? "+M" : "-M") + (n > 0 && n < 100 ? n : "");
	}
	let s = (cp / 100).toFixed(2);
	return cp > 0 ? "+" + s : s;
}

function HcePrefix(d) {			// The moves before a row's look-ahead line: on the opponent's turn, their move and your answer.
	return d.turn === "opp" && d.ans ? [d.m, d.ans] : [d.m];
}

function HceSameValue(a, b) {	// "2.000000" and "2" are the same setting.
	if (a === b) return true;
	let x = Number(a), y = Number(b);
	return a !== "" && b !== "" && !Number.isNaN(x) && !Number.isNaN(y) && x === y;
}

function HceCount(n) {			// 1234567 -> "1.2M"
	if (typeof n !== "number" || !Number.isFinite(n)) return "";
	if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
	if (n >= 1e4) return Math.round(n / 1e3) + "k";
	if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
	return String(Math.round(n));
}

function HceBar(x, cls) {
	if (typeof x !== "number" || !Number.isFinite(x)) return `<span class="hce_na">–</span>`;
	let w = Math.max(0, Math.min(100, x * 100));
	return `<span class="hce_bar ${cls}"><span style="width:${w.toFixed(0)}%"></span></span><span class="hce_barnum">${HcePct(x)}</span>`;
}

function NewHumanView() {

	let hv = Object.create(human_view_props);

	hv.hover_move = null;			// Move under the mouse in the table
	hv.selected_move = null;		// Move clicked in the table (details shown)
	hv.show_all = false;
	hv.settings_open = false;
	hv.help_open = false;
	hv.settings_values = null;		// While the settings form is open
	hv.last_draw_key = null;
	hv.last_tooltip_key = null;
	hv.last_message = "";
	hv.ever_received = false;

	hce_panel.addEventListener("mouseover", (event) => hv.panel_mouseover(event));
	hce_panel.addEventListener("mouseleave", () => { hv.hover_move = null; });
	hce_panel.addEventListener("click", (event) => hv.panel_click(event));
	hce_panel.addEventListener("dblclick", (event) => hv.panel_dblclick(event));
	hce_panel.addEventListener("change", (event) => hv.panel_change(event));

	return hv;
}

let human_view_props = {

	// ------------------------------------------------------------------------------------------
	// Receiving

	receive: function(node, s) {

		// s is "info string HCE move {...}" or "info string HCE pick {...}"

		let rest = s.slice("info string HCE ".length);
		let space = rest.indexOf(" ");
		if (space === -1) return;
		let kind = rest.slice(0, space);
		let o;
		try {
			o = JSON.parse(rest.slice(space + 1));
		} catch (err) {
			return;
		}

		let table = node.table;

		if (kind === "status") {
			this.status(node, o);
			return;
		}

		if (kind === "move") {
			if (!table.hce_pending || table.hce_pending_done) {
				table.hce_pending = {moves: Object.create(null), pick: null};
				table.hce_pending_done = false;
			}
			if (typeof o.m === "string") {
				o.m = node.board.c960_castling_converter(o.m);
				if (node.board.illegal(o.m)) return;
				table.hce_pending.moves[o.m] = o;
			}
		} else if (kind === "pick") {
			if (!table.hce_pending) return;
			for (let key of ["m", "sf", "lc0"]) {
				if (typeof o[key] === "string") {
					o[key] = node.board.c960_castling_converter(o[key]);
				}
			}
			table.hce_pending.pick = o;
			table.hce_pending_done = true;
			table.hce = table.hce_pending;
			table.hce_version = (table.hce_version || 0) + 1;
			this.ever_received = true;
		}
	},

	// Progress reports ("HCE status"): what the engine is doing before its first
	// report and while it searches. Kept for the node being searched.

	status: function(node, o) {
		let pr = this.progress;
		if (o.stage === "start" || !pr || pr.node_id !== node.id) {
			pr = this.progress = {node_id: node.id, began: performance.now(), start: null, sf: null, search: null, error: null};
		}
		pr.updated = performance.now();
		if (o.stage === "start") {
			pr.start = o;
		} else if (o.stage === "stockfish") {
			if (o.state === "error") {
				pr.sf = Object.assign({}, pr.sf || {}, o);
			} else {
				pr.sf = o;
			}
		} else if (o.stage === "search") {
			pr.search = o;
		} else if (o.stage === "error") {
			pr.error = o.text || "Unknown error";
		}
		this.progress_version = (this.progress_version || 0) + 1;
	},

	progress_for: function(node) {
		let pr = this.progress;
		return pr && node && pr.node_id === node.id ? pr : null;
	},

	// The step list shown until the first report arrives.

	progress_html: function(node) {
		let eng = hub.engine;
		let pr = this.progress_for(node);
		let steps = [];
		let step = (state, text, sub, fraction) => steps.push({state, text, sub, fraction});
		let secs = (ms) => (ms / 1000).toFixed(1) + " s";

		// 1. Engine

		if (!eng.filepath) {
			step("bad", "No engine loaded.", "Choose the human-centred lc0.exe in the Engine menu (Engine → Choose engine...). It is in C:\\chess\\engine\\engine.");
			return this.steps_html(steps);
		}
		if (!eng.ever_received_uciok || !eng.ever_received_readyok) {
			step("run", `Starting the engine (${HceEscape(path.basename(eng.filepath))})...`, "Loading the networks can take 10 to 30 seconds the first time.");
			return this.steps_html(steps);
		}
		step("ok", `Engine running: ${HceEscape(eng.filepath)}`);

		// 2. Does it know ExplainMoves?

		if (!eng.known("ExplainMoves")) {
			step("bad", "This engine cannot send the human-centred details.",
				"It is an older build (or plain Lc0). Run <b>Install-or-Update-Engine.bat</b> and choose <b>1</b> (Install or update everything), then restart this program. Option 5 updates only this program, not the engine.");
			return this.steps_html(steps);
		}
		step("ok", "The engine supports the human-centred details.");

		// 3. Analysis running?

		if (!eng.search_running.node) {
			if (config.behaviour === "halt") {
				step("wait", "Analysis is stopped.", "Press <b>Go</b> (Ctrl+G, or Analysis → Go) to start it.");
			} else {
				step("run", "Starting the analysis...");
			}
			return this.steps_html(steps);
		}

		if (!pr) {
			step("run", "Waiting for the engine's first progress message...",
				"If this stays for more than a few seconds, the engine is busy loading or stuck: check the messages at the bottom of the window (or Dev → Show logs).");
			return this.steps_html(steps);
		}

		// 4. Models

		if (pr.start) {
			if (pr.start.opp) {
				step("ok", "Maia opponent model loaded.");
			} else {
				step("bad", "No Maia opponent model: the engine is running like plain Lc0, so there is nothing human to report.",
					"Pick a Maia network in Engine settings, or run option 1 in Install-or-Update-Engine.bat so lc0.config gets written.");
			}
			if (pr.start.opp && !pr.start.player) {
				step("warn", "No player model: \"You find it\" and \"Ease\" will stay empty.");
			}
		}

		// 5. Stockfish

		let sf = pr.sf;
		if (pr.start && !pr.start.sf) {
			step("warn", "No Stockfish set, so the SF column and the soundness floor are off.", "Set OpponentStockfishPath in Engine settings → Soundness & Stockfish.");
		} else if (sf) {
			if (sf.state === "error") {
				step("bad", "Stockfish problem: " + HceEscape(sf.text || "unknown"), "The engine goes on without Stockfish's scores.");
			} else if (sf.state === "done") {
				step("ok", `Stockfish checked all ${sf.moves} moves in ${secs(sf.ms)} (best ${HcePawns(sf.best)}).`);
			} else {
				let d = sf.depth || 0;
				let elapsed = sf.ms + (performance.now() - pr.updated);
				let text = d > 0
					? `Stockfish is checking all ${sf.moves} moves: depth ${d} of ${sf.of}, ${secs(elapsed)}`
					: `Starting Stockfish to check all ${sf.moves} moves... ${secs(elapsed)}`;
				step("run", text, `It stops at depth ${sf.of} or after ${secs(sf.max_ms)} of thinking, whichever comes first. Change both in Engine settings → Soundness & Stockfish.`, d / Math.max(1, sf.of));
			}
		} else if (pr.start && pr.start.opp && pr.start.sf) {
			step("run", "Waiting for Stockfish to start...");
		}

		// 6. Search

		let se = pr.search;
		if (se) {
			let text = se.nodes > 0
				? `Searching: depth ${se.depth} (deepest line ${se.seldepth}), ${HceCount(se.nodes)} positions, ${HceCount(se.nps)} per second`
				: "Search starting: waiting for the first network results...";
			step(se.reports > 0 ? "ok" : "run", text, se.reports > 0 ? "" : "The first report appears after about a second of searching, then every second.");
		}

		// 7. Errors

		if (pr.error) {
			step("bad", HceEscape(pr.error), "Please send a screenshot of this to Claude.");
		}

		return this.steps_html(steps);
	},

	steps_html: function(steps) {
		let icons = {ok: "✓", run: "⟳", wait: "•", warn: "!", bad: "✗"};
		let html = [`<div class="hce_steps">`];
		for (let s of steps) {
			html.push(`<div class="hce_step hce_step_${s.state}"><span class="hce_step_icon">${icons[s.state]}</span><div><div>${s.text}</div>`);
			if (typeof s.fraction === "number") {
				html.push(`<div class="hce_stepbar"><div style="width: ${Math.round(Math.min(1, s.fraction) * 100)}%"></div></div>`);
			}
			if (s.sub) html.push(`<div class="hce_step_sub">${s.sub}</div>`);
			html.push(`</div></div>`);
		}
		html.push(`</div>`);
		return html.join("");
	},

	// One line during analysis, above the table.

	progress_line: function(node) {
		let pr = this.progress_for(node);
		if (!pr) return "";
		let parts = [];
		if (pr.search && pr.search.nodes > 0) {
			parts.push(`Searching: depth ${pr.search.depth}, ${HceCount(pr.search.nodes)} positions, ${HceCount(pr.search.nps)}/s`);
		}
		if (pr.sf && pr.sf.state === "done") {
			parts.push(`Stockfish checked ${pr.sf.moves} moves in ${(pr.sf.ms / 1000).toFixed(1)} s`);
		} else if (pr.sf && pr.sf.state !== "error") {
			parts.push(`Stockfish checking: depth ${pr.sf.depth || 0} of ${pr.sf.of}`);
		}
		let html = parts.length ? `<div class="hce_progress">${parts.join(" · ")}</div>` : "";
		if (pr.sf && pr.sf.state === "error") {
			html += `<div class="hce_error">Stockfish problem: ${HceEscape(pr.sf.text || "")}</div>`;
		}
		if (pr.error) {
			html += `<div class="hce_error">${HceEscape(pr.error)}</div>`;
		}
		return html;
	},

	note: function(node, s) {			// Other info strings worth showing, e.g. the soundness floor.
		node.table.hce_note = s.slice("info string ".length);
	},

	// ------------------------------------------------------------------------------------------
	// Helpers

	san: function(board, move) {
		if (!move) return "";
		try {
			return board.nice_string(move);
		} catch (err) {
			return move;
		}
	},

	rows: function(node) {
		let hce = node.table.hce;
		if (!hce) return [];
		let rows = Object.values(hce.moves);
		let pick = hce.pick ? hce.pick.m : null;
		let sfbest = hce.pick ? hce.pick.sf : null;
		rows.sort((a, b) => {
			if (a.m === pick) return -1;
			if (b.m === pick) return 1;
			if (a.n !== b.n) return b.n - a.n;
			let sa = typeof a.sf === "number" ? a.sf : -99999;
			let sb = typeof b.sf === "number" ? b.sf : -99999;
			if (sa !== sb) return sb - sa;
			return (b.p || 0) - (a.p || 0);
		});
		if (!this.show_all) {
			let kept = [];
			for (let r of rows) {
				if (r.n > 0 || r.m === sfbest || kept.length < 3) kept.push(r);
			}
			rows = kept;
		}
		return rows;
	},

	// ------------------------------------------------------------------------------------------
	// Side lock: which side is the player's (PlayerSide).

	player_side: function() {		// "Side to move", "White" or "Black", as sent to the engine.
		if (config.hce_follow_flip) return config.flip ? "Black" : "White";
		return ["White", "Black"].includes(config.hce_player_side) ? config.hce_player_side : "Side to move";
	},

	send_player_side: function() {	// At engine start; the engine forgets it on restart.
		if (hub.engine.known("PlayerSide")) {
			this.last_sent_side = this.player_side();
			hub.engine.setoption("PlayerSide", this.last_sent_side);
		}
	},

	side_changed: function() {
		let side = this.player_side();
		if (side === this.last_sent_side) return;
		if (!hub.engine.ever_received_readyok || !hub.engine.known("PlayerSide")) return;
		this.last_sent_side = side;
		let resume = config.behaviour;
		hub.set_uci_option("PlayerSide", side, false, false);
		// The old reports were made for the other side.
		CleanTree(hub.tree.root);
		hub.tree.node.table.autopopulate(hub.tree.node);
		if (resume && resume !== "halt") hub.set_behaviour(resume);
		this.last_draw_key = null;
	},

	side_html: function(node) {
		if (!hub.engine.known("PlayerSide")) return "";
		let side = config.hce_follow_flip ? "Board" : (["White", "Black"].includes(config.hce_player_side) ? config.hce_player_side : "Side to move");
		let html = [`<div class="hce_side">I play: `];
		for (let [value, label] of [["Side to move", "Side to move"], ["White", "White"], ["Black", "Black"], ["Board", "Side at the bottom"]]) {
			html.push(`<span class="hce_sidebtn${side === value ? " hce_sidebtn_on" : ""}" data-hce="side" data-side="${value}">${label}</span>`);
		}
		html.push(HceHelp("Which side you prepare for. White or Black: the engine always plays for that side. When it is your opponent's turn, the panel shows what they are likely to play, how often they go wrong, and your best answer. Side at the bottom: follows the board, so flipping the board (Ctrl+F) switches sides. Side to move: the engine plays for whoever is to move, as before."));
		let effective = this.player_side();
		if (node && effective !== "Side to move") {
			let to_move = node.board.active === "w" ? "White" : "Black";
			html.push(`<span class="hce_dim"> · ${to_move === effective ? "your move" : "opponent's move"}</span>`);
		}
		html.push(`</div>`);
		return html.join("");
	},

	// The opponent is to move: their likely moves, and your answers.

	draw_opponent_turn: function(node, html) {
		let hce = node.table.hce;
		let pick = hce.pick;
		let board = node.board;
		let any = Object.values(hce.moves)[0];
		let lim = any && any.lim ? any.lim : {good: 10, loose: 20, hard: 40};
		let horizon = 0;
		for (let r of Object.values(hce.moves)) {
			if (r.deep) horizon = r.deep.x;
		}

		html.push(`<div class="hce_status">Style <b>${HceEscape(pick.style)}</b> · ${pick.nodes} nodes</div>`);
		html.push(this.progress_line(node));

		let rows = Object.values(hce.moves);
		rows.sort((a, b) => (b.p || 0) - (a.p || 0) || b.n - a.n);
		if (!this.show_all) {
			rows = rows.filter((r, i) => i < 3 || r.n > 0 || (r.p || 0) >= 0.01 || r.m === pick.sf);
		}

		let likely = hce.moves[pick.likely];
		html.push(`<div class="hce_pick">`);
		html.push(HceCaption(`It is your opponent's turn. These are the moves they are likely to play, according to Maia at their rating, and what each means for you.`));
		html.push(`<div class="hce_pickline">`);
		if (likely) html.push(`<span class="hce_chip hce_chip_pick">Most likely: ${HceEscape(this.san(board, likely.m))} (${HcePct(likely.p)}%)</span>`);
		if (pick.sf) html.push(`<span class="hce_chip hce_chip_sf">Their best (Stockfish): ${HceEscape(this.san(board, pick.sf))}</span>`);
		html.push(`</div>`);
		let facts = [];
		if (typeof pick.err === "number") facts.push(`Chance they go wrong right now (lose more than ${lim.good} points): <b>${HcePct(pick.err)}%</b>`);
		if (typeof pick.us === "number") facts.push(`Your expected score against this opponent: <b>${HceScoreCell(pick.us)}</b>`);
		html.push(`<div class="hce_why">${facts.join("<br>")}</div>`);
		html.push(`</div>`);

		html.push(HceCaption(`Click a row to see the position after it on the board (double-click plays it). Hover a column name for what it means.`));
		html.push(`<table class="hce_table"><thead><tr>`);
		html.push(`<th title="The opponent's move. SF = their best move by Stockfish.">Move</th>`);
		html.push(`<th title="How likely a human of the OPPONENT's rating plays this move here, according to Maia.">They play<span class="hce_q">?</span></th>`);
		html.push(`<th title="How many points of winning chances the move gives away compared with their best move (search, or Stockfish where the search did not look). Red = more than ${lim.good} points: a mistake.">Gives<span class="hce_q">?</span></th>`);
		html.push(`<th title="Stockfish's evaluation after the move, from YOUR side, in pawns.">SF<span class="hce_q">?</span></th>`);
		html.push(`<th title="Your expected score after the move, against the modelled opponent: 50% = even.">Your score<span class="hce_q">?</span></th>`);
		html.push(`<th title="The answer the engine likes most for you after this move.">Answer<span class="hce_q">?</span></th>`);
		html.push(`<th title="After the move: how likely you are to find a good answer (Maia at your rating). HIGH = easy to play for you.">Ease<span class="hce_q">?</span></th>`);
		html.push(`<th title="After the move and your answer, looking ${horizon || "several"} more opponent moves ahead: how often the opponent gets through without a single mistake. LOW is good for you: they will probably go wrong.">Survives<span class="hce_q">?</span></th>`);
		html.push(`<th title="On the most likely line after your answer: how many of the opponent's next moves are hard decisions (good moves together less than ${lim.hard}% likely).">Hard<span class="hce_q">?</span></th>`);

		html.push(`</tr></thead><tbody>`);
		for (let r of rows) {
			let classes = ["hce_row"];
			if (r.m === this.hover_move) classes.push("hce_row_hover");
			if (r.m === this.selected_move) classes.push("hce_row_selected");
			let marks = "";
			if (r.m === pick.sf) marks += `<span class="hce_mark hce_mark_sf" title="Their best move by Stockfish">SF</span>`;
			let lost = typeof r.loss === "number" ? r.loss * 50 : null;
			let lost_cell = lost === null ? "–" : `<span class="${lost > lim.good ? "hce_bad" : ""}">${lost.toFixed(0)}</span>`;
			let after = this.after(board, [r.m]);
			let ans = r.ans && after ? this.san(after, r.ans) : "";
			html.push(`<tr class="${classes.join(" ")}" data-move="${HceEscape(r.m)}">`);
			html.push(`<td class="hce_move">${HceEscape(this.san(board, r.m))} ${marks}</td>`);
			html.push(`<td>${HceBar(r.p, "hce_bar_own")}</td>`);
			html.push(`<td>${lost_cell}</td>`);
			html.push(`<td>${HcePawns(r.sf)}</td>`);
			html.push(`<td>${HceScoreCell(r.q)}</td>`);
			html.push(`<td>${HceEscape(ans)}</td>`);
			html.push(`<td>${HceBar(r.ease, "hce_bar_ease")}</td>`);
			html.push(`<td>${HceBar(r.deep ? r.deep.surv : null, "hce_bar_surv")}</td>`);
			html.push(`<td>${r.deep ? `${r.deep.hard}/${r.deep.seen}` : ""}</td>`);
			html.push(`</tr>`);
		}
		html.push(`</tbody></table>`);
		html.push(`<div class="hce_tablefoot"><span class="hce_link" data-hce="showall">${this.show_all ? "Show fewer moves" : "Show all moves"}</span></div>`);

		// The look-ahead for the hovered, selected or likeliest move.

		let detail = hce.moves[this.hover_move || this.selected_move || pick.likely];
		if (detail && detail.deep) {
			let after = this.after(board, [detail.m]);
			let ans = detail.ans && after ? this.san(after, detail.ans) : "?";
			html.push(`<div class="hce_detail"><div class="hce_detail_title">If they play ${HceEscape(this.san(board, detail.m))} and you answer ${HceEscape(ans)}</div>`);
			html.push(this.deep_html(node, detail, lim));
			html.push(`</div>`);
		}
		if (node.table.hce_note) {
			html.push(`<div class="hce_note">${HceEscape(node.table.hce_note)}</div>`);
		}
	},

	why_text: function(node) {

		let hce = node.table.hce;
		let pick = hce.pick;
		let board = node.board;
		let P = hce.moves[pick.m];
		let S = pick.sf ? hce.moves[pick.sf] : null;
		let san_p = this.san(board, pick.m);
		let san_s = pick.sf ? this.san(board, pick.sf) : null;
		let lines = [];

		if (!P) return "";

		if (!S) {
			lines.push(`<b>${HceEscape(san_p)}</b> has the best expected result against the modelled opponent. Stockfish did not score the moves, so there is nothing to compare with (set OpponentStockfishPath).`);
		} else if (S === P) {
			lines.push(`<b>${HceEscape(san_p)}</b> is also Stockfish's best move (${HcePawns(P.sf)}).`);
			if (typeof P.err === "number") {
				lines.push(`Opponent's chance of a mistake after it: ${HcePct(P.err)}%.`);
			}
		} else {
			let cost = (typeof S.sf === "number" && typeof P.sf === "number") ? S.sf - P.sf : null;
			let s = `<b>${HceEscape(san_p)}</b> instead of Stockfish's <b>${HceEscape(san_s)}</b>`;
			if (cost !== null) {
				s += cost > 0 ? `, which costs ${(cost / 100).toFixed(2)} pawns by Stockfish` : `, which Stockfish rates equal or better`;
			}
			lines.push(s + ".");
			let cmp = (label, a, b, better_is_higher = true) => {
				if (typeof a !== "number" || typeof b !== "number") return;
				let diff = a - b;
				let cls = Math.abs(diff) < 0.02 ? "" : ((diff > 0) === better_is_higher ? "hce_up" : "hce_down");
				lines.push(`<span class="${cls}">${label}: ${HcePct(a)}% vs ${HcePct(b)}%</span>`);
			};
			cmp("Opponent's chance of a mistake on the next move", P.err, S.err);
			if (P.deep && S.deep) {
				cmp(`Opponent gets through the next ${P.deep.x} moves without a mistake`, P.deep.surv, S.deep.surv, false);
			}
			cmp("Your chance of finding good moves next", P.ease, S.ease);
			cmp("Chance a human of your rating finds the move", P.own, S.own);
			if (typeof P.q === "number" && typeof S.q === "number") {
				cmp("Expected score vs the modelled opponent", (P.q + 1) / 2, (S.q + 1) / 2);
			}
			if (typeof P.qb === "number" && typeof S.qb === "number") {
				cmp("Expected score if the opponent finds the best reply", (P.qb + 1) / 2, (S.qb + 1) / 2);
			}
		}

		if (pick.lc0 && pick.lc0 !== pick.m) {
			lines.push(`<span class="hce_dim">The Lc0 network on its own prefers ${HceEscape(this.san(board, pick.lc0))}.</span>`);
		}

		return lines.join("<br>");
	},

	// ------------------------------------------------------------------------------------------
	// Drawing the panel

	draw: function(node) {

		if (!hce_panel || !node || node.destroyed) return;

		// Human Chess GUI: the deep analysis view (86_deep.js) uses the same panel.
		if (typeof deep_view !== "undefined" && deep_view && deep_view.is_open()) {
			deep_view.draw(false);
			this.last_draw_key = null;
			return;
		}

		let hce = node.table.hce;
		let key = [node.id, node.table.hce_version, this.hover_move, this.selected_move, this.show_all,
			this.settings_open, this.help_open, node.table.hce_note, hub.engine.filepath, this.progress_version,
			hub.engine.ever_received_readyok, !!hub.engine.search_running.node, config.behaviour,
			config.hce_player_side, config.hce_follow_flip, config.flip,
			this.progress_for(node) && this.progress_for(node).sf && this.progress_for(node).sf.state !== "done" ? Math.floor(performance.now() / 250) : 0].join("|");

		if (key === this.last_draw_key) return;

		if (this.settings_open) {
			if (this.last_draw_key !== "SETTINGS") {
				this.draw_settings();
				this.last_draw_key = "SETTINGS";
			}
			return;
		}

		if (this.help_open) {
			if (this.last_draw_key !== "HELP") {
				this.draw_help();
				this.last_draw_key = "HELP";
			}
			return;
		}

		this.last_draw_key = key;

		let html = [];

		html.push(`<div class="hce_header"><span class="hce_title">Human view</span><span>`);
		html.push(`<span class="hce_button" data-hce="help">What do these numbers mean?</span>`);
		html.push(`<span class="hce_button" data-hce="deep">Deep analysis</span>`);
		html.push(`<span class="hce_button" data-hce="settings">Engine settings</span></span></div>`);
		html.push(this.side_html(node));

		if (!hce || !hce.pick) {
			html.push(this.progress_html(node));
			if (node.table.hce_note) {
				html.push(`<div class="hce_note">${HceEscape(node.table.hce_note)}</div>`);
			}
			hce_panel.innerHTML = html.join("");
			return;
		}

		if (hce.pick.turn === "opp") {
			this.draw_opponent_turn(node, html);
			hce_panel.innerHTML = html.join("");
			return;
		}

		let pick = hce.pick;
		let board = node.board;
		let obj = HCE_OBJECTIVES[pick.obj] || HCE_OBJECTIVES.expected;
		let any = Object.values(hce.moves)[0];
		let lim = any && any.lim ? any.lim : {good: 10, loose: 20, hard: 40};
		let horizon = 0;
		for (let r of Object.values(hce.moves)) {
			if (r.deep) horizon = r.deep.x;
		}

		// Settings line

		html.push(`<div class="hce_status">Style <b>${HceEscape(pick.style)}</b> · ease weight ${pick.ease_w} · floor ${pick.maxloss >= 10000 ? "off" : pick.maxloss + " cp"}${pick.floor_on ? ` · <b>winning floor ${(pick.floor / 100).toFixed(2)} active</b> (every move staying above it counts as good)` : ""} · ${pick.nodes} nodes`);
		if (!pick.player) {
			html.push(`<br><span class="hce_warn">No player model loaded, so "You find it" and "Ease" are empty. Use a Maia-3 (.onnx) network or set PlayerModelWeights.</span>`);
		}
		if (!pick.sf) {
			html.push(`<br><span class="hce_warn">Stockfish is not scoring moves (OpponentStockfishPath is empty or Stockfish failed).</span>`);
		}
		html.push(`</div>`);
		html.push(this.progress_line(node));

		// Pick and why

		html.push(`<div class="hce_pick">`);
		html.push(HceCaption(`The move the engine would play, compared with what Stockfish and the plain Lc0 network would play.`));
		html.push(`<div class="hce_pickline"><span class="hce_chip hce_chip_pick">Engine: ${HceEscape(this.san(board, pick.m))}</span>`);
		if (pick.sf) html.push(`<span class="hce_chip hce_chip_sf">Stockfish: ${HceEscape(this.san(board, pick.sf))}</span>`);
		if (pick.lc0) html.push(`<span class="hce_chip hce_chip_lc0">Lc0 net: ${HceEscape(this.san(board, pick.lc0))}</span>`);
		html.push(`</div>`);
		html.push(`<div class="hce_objective"><span class="hce_badge ${obj.cls}">${obj.label}</span> ${obj.text} ${HceHelp("The badge names the reason that decided between the engine's move and Stockfish's best move: Trap = the opponent goes wrong more often; Ease = you keep finding good moves more easily; Natural move = a human finds the move itself more easily; Expected score = it simply scores better against the modelled human.")}</div>`);
		html.push(`<div class="hce_why">${this.why_text(node)}</div>`);
		html.push(`</div>`);

		// Table

		let rows = this.rows(node);
		let total_n = 0;
		for (let r of Object.values(hce.moves)) total_n += r.n;

		html.push(HceCaption(`Every move the engine looked at. Click a row for details, double-click to play it. Hover a column name for what it means.`));
		html.push(`<table class="hce_table"><thead><tr>`);
		html.push(`<th title="The move. ★ = the engine's choice, SF = Stockfish's best, Lc0 = the Lc0 network's favourite, floor = not allowed because Stockfish says it loses too much.">Move</th>`);
		html.push(`<th title="How well this move scores for you against the modelled human opponent, as an expected score: 50% = even, 60% = like winning 6 games of 10 (draws count half). This is what the engine maximises. Hover a number for the pawn equivalent.">Engine<span class="hce_q">?</span></th>`);
		html.push(`<th title="Stockfish's evaluation in pawns, from the side to move: +1.00 = about a pawn better. Stockfish assumes perfect play by both sides.">SF<span class="hce_q">?</span></th>`);
		html.push(`<th title="The Lc0 network's own instant opinion of the position after the move, as an expected score, before any human modelling. It is what plain Lc0 would think without searching.">Lc0<span class="hce_q">?</span></th>`);
		html.push(`<th title="How likely a human of YOUR rating is to play this move here, according to Maia. 40% = 4 out of 10 such players would choose it.">You find<span class="hce_q">?</span></th>`);
		html.push(`<th title="After this move: how likely the opponent's very next reply is a mistake (loses more than ${lim.good} points of winning chances compared with their best reply), according to Maia at their rating.">Mistake<span class="hce_q">?</span></th>`);
		html.push(`<th title="Looking ${horizon || "several"} opponent moves ahead: how often the opponent gets through without a single mistake. LOW is good for trapping: 20% means they go wrong somewhere 8 times out of 10.">Survives<span class="hce_q">?</span></th>`);
		html.push(`<th title="After this move and the opponent's likely replies: how likely you are to find a good move next (Maia at your rating). HIGH means the position is easy to play for you.">Ease<span class="hce_q">?</span></th>`);
		html.push(`<th title="How much of its thinking the engine spent on this move. More = it is more sure about the numbers.">Search<span class="hce_q">?</span></th>`);
		html.push(`</tr></thead><tbody>`);

		for (let r of rows) {
			let classes = ["hce_row"];
			if (r.m === pick.m) classes.push("hce_row_pick");
			if (r.drop) classes.push("hce_row_drop");
			if (r.m === this.hover_move) classes.push("hce_row_hover");
			if (r.m === this.selected_move) classes.push("hce_row_selected");
			let marks = "";
			if (r.m === pick.m) marks += `<span class="hce_mark hce_mark_pick" title="Engine's choice">★</span>`;
			if (r.m === pick.sf) marks += `<span class="hce_mark hce_mark_sf" title="Stockfish's best">SF</span>`;
			if (r.m === pick.lc0) marks += `<span class="hce_mark hce_mark_lc0" title="Lc0 network's favourite">Lc0</span>`;
			if (r.drop) marks += `<span class="hce_mark hce_mark_drop" title="Removed by the soundness floor: loses too much by Stockfish">floor</span>`;
			html.push(`<tr class="${classes.join(" ")}" data-move="${HceEscape(r.m)}">`);
			html.push(`<td class="hce_move">${HceEscape(this.san(board, r.m))} ${marks}</td>`);
			html.push(`<td>${HceScoreCell(r.q)}</td>`);
			html.push(`<td>${HcePawns(r.sf)}</td>`);
			html.push(`<td>${HceScoreCell(r.v)}</td>`);
			html.push(`<td>${HceBar(r.own, "hce_bar_own")}</td>`);
			html.push(`<td>${HceBar(r.err, "hce_bar_err")}</td>`);
			html.push(`<td>${HceBar(r.deep ? r.deep.surv : null, "hce_bar_surv")}</td>`);
			html.push(`<td>${HceBar(r.ease, "hce_bar_ease")}</td>`);
			html.push(`<td>${total_n > 0 ? HcePct(r.n / total_n) + "%" : ""}</td>`);
			html.push(`</tr>`);
		}
		html.push(`</tbody></table>`);
		html.push(`<div class="hce_tablefoot"><span class="hce_link" data-hce="showall">${this.show_all ? "Show fewer moves" : "Show all moves"}</span></div>`);

		// Details of the hovered or selected move

		let detail_move = this.hover_move || this.selected_move || pick.m;
		let d = hce.moves[detail_move];
		if (d) {
			html.push(this.detail_html(node, d, lim));
		}

		if (node.table.hce_note) {
			html.push(`<div class="hce_note">${HceEscape(node.table.hce_note)}</div>`);
		}

		hce_panel.innerHTML = html.join("");
	},

	detail_html: function(node, d, lim) {

		let board = node.board;
		let html = [];
		let san = this.san(board, d.m);

		html.push(`<div class="hce_detail"><div class="hce_detail_title">After ${HceEscape(san)}</div>`);
		html.push(HceCaption(`What happens after this move, according to the engine's search and the human models. Percentages of "score" are expected scores for you: 50% = even.`));
		html.push(`<div class="hce_detail_grid">`);
		let row = (label, value, help) => {
			html.push(`<span>${label} ${help ? HceHelp(help) : ""}</span><b>${value}</b>`);
		};
		row("Score vs the modelled human", HceScoreCell(d.q), "The engine's main number: your expected score if the opponent plays like Maia at their rating from here on.");
		row("Score if the opponent finds the best reply", HceScoreCell(d.qb), "Your expected score if the opponent answers this move with their best reply (and plays like Maia after that).");
		row("Stockfish", (HcePawns(d.sf) || "–") + (d.drop ? " (removed by floor)" : ""), "Stockfish's evaluation in pawns. 'Removed by floor' means the engine is not allowed to play it because Stockfish says it gives away too much.");
		row("Lc0 network's instant opinion", HceScoreCell(d.v), "What the plain Lc0 network thinks of the position after the move, at a glance, before any human modelling or search.");
		row("Lc0 policy (instinct)", HcePct(d.p, 1) + "%", "How strongly the Lc0 network's instinct suggests this move, before searching.");
		row("You find it (Maia)", typeof d.own === "number" ? HcePct(d.own, 1) + "%" : "–", "How likely a human of your rating is to play this move here.");
		row("Opponent's next reply is a mistake / blunder", typeof d.err === "number" ? HcePct(d.err) + "% / " + HcePct(d.blun) + "%" : "–", `Chance that the opponent's very next reply loses more than ${lim.good} points of winning chances (mistake), or 30 or more (blunder), compared with their best reply.`);
		row("Your ease afterwards", typeof d.ease === "number" ? HcePct(d.ease) + "%" : "–", "After the opponent's likely replies: how likely you are to find a good move next.");
		html.push(`</div>`);

		if (Array.isArray(d.rep) && d.rep.length > 0) {
			let after = this.after(board, [d.m]);
			html.push(`<div class="hce_detail_sub">Opponent's likely replies ${HceHelp("The replies Maia expects from a player of the opponent's rating, with how likely each is and how many points of winning chances it gives away compared with their best reply.")}</div>`);
			html.push(`<table class="hce_replies">`);
			for (let r of d.rep) {
				let rsan = after ? this.san(after, after.c960_castling_converter(r.m)) : r.m;
				let verdict = "";
				if (typeof r.loss === "number") {
					if (r.loss >= 0.6) verdict = `<span class="hce_blunder">blunder</span>`;
					else if (r.loss * 50 > lim.good) verdict = `<span class="hce_mistake">mistake</span>`;
					else if (r.loss < 0.02) verdict = `<span class="hce_good">best</span>`;
					else verdict = `<span class="hce_dim">good</span>`;
				} else {
					verdict = `<span class="hce_dim">not searched</span>`;
				}
				let loss = typeof r.loss === "number" ? `−${(r.loss * 50).toFixed(0)} pts` : "";
				html.push(`<tr><td class="hce_move">${HceEscape(rsan)}</td><td>${HceBar(r.p, "hce_bar_rep")}</td><td class="hce_dim" title="Points of winning chances the opponent gives away compared with their best reply">${loss}</td><td>${verdict}</td></tr>`);
			}
			html.push(`</table>`);
		}

		if (d.deep) {
			html.push(this.deep_html(node, d, lim));
		}

		html.push(`</div>`);
		return html.join("");
	},

	// A board after `moves` from `board`, or null.

	after: function(board, moves) {
		let b = board;
		try {
			for (let m of moves) {
				m = b.c960_castling_converter(m);
				if (b.illegal(m)) return null;
				b = b.move(m);
			}
		} catch (err) {
			return null;
		}
		return b;
	},

	// SAN for a line of moves from `board`, with move numbers.

	line_san: function(board, moves) {
		let out = [];
		let b = board;
		for (let m of moves) {
			if (!b) break;
			m = b.c960_castling_converter(m);
			if (b.illegal(m)) break;
			let prefix = b.active === "w" ? `${b.fullmove}. ` : (out.length === 0 ? `${b.fullmove}... ` : "");
			out.push(prefix + b.nice_string(m));
			b = b.move(m);
		}
		return out;
	},

	deep_html: function(node, d, lim) {

		let deep = d.deep;
		let board = node.board;
		let html = [];
		let x = deep.x;

		html.push(`<div class="hce_deep">`);
		html.push(`<div class="hce_detail_sub hce_section">Looking ${x} opponent moves ahead</div>`);
		html.push(HceCaption(`Follows the lines a human opponent is likely to play, with the engine's best answers for you. A "good" reply loses at most ${lim.good} points of winning chances; a "hard decision" is a turn where the good replies together are less than ${lim.hard}% likely.`));
		if (deep.seen < x) {
			html.push(`<div class="hce_warn">The engine searched the likely line only ${deep.seen} of ${x} moves deep so far, so the numbers below cover ${deep.seen} moves. Let it think longer to see further.</div>`);
		}

		html.push(`<div class="hce_detail_grid">`);
		let row = (label, value, help) => {
			html.push(`<span>${label} ${help ? HceHelp(help) : ""}</span><b>${value}</b>`);
		};
		row(`Opponent survives ${x} moves without a mistake`, HcePct(deep.surv) + "%",
			`The chance that the opponent plays only good replies (losing at most ${lim.good} points) on each of their next ${x} moves. Low = good for trapping. Example: 20% means that 8 times out of 10 they go wrong somewhere along the way.`);
		row(`...without losing more than ${lim.loose} points at once`, HcePct(deep.survY) + "%",
			`The same, with a looser limit: the chance that none of their next ${x} replies gives away more than ${lim.loose} points.`);
		row(`Your score if they play perfectly for ${x} moves`, HceScoreCell(deep.perf),
			`Your expected score if the opponent finds the best reply every time for ${x} moves (and plays like Maia after that). This is the "worst case" for the trap.`);
		row(`Your score if they play only good moves`, HceScoreCell(deep.goodq),
			`Your expected score if the opponent avoids every mistake for ${x} moves, choosing among the good replies as a human would.`);
		let opp_hard = (deep.main || []).filter(s => s.g < lim.hard / 100).length;
		let my_hard = (deep.mine || []).filter(g => g < lim.hard / 100).length;
		row(`Hard decisions on the likely line`, `opponent ${opp_hard} of ${(deep.main || []).length}` + ((deep.mine || []).length ? `, you ${my_hard} of ${deep.mine.length}` : ""),
			`How many turns on the most likely line are hard: the good moves together are less than ${lim.hard}% likely for a player of that rating. You want many for the opponent and few for you.`);
		html.push(`</div>`);

		// The most likely line, turn by turn.

		if (Array.isArray(deep.main) && deep.main.length > 0) {
			html.push(`<div class="hce_detail_sub">The most likely line ${HceHelp("Each row is one turn: the opponent's most likely move (and how likely it is), how likely they are to find any good move there, then your best answer and how likely you are to find a good move.")}</div>`);
			html.push(`<table class="hce_replies hce_mainline"><tr class="hce_dim"><td></td><td>Opponent plays</td><td>Good moves likely</td><td>You answer</td><td>Good moves likely</td></tr>`);
			let b = this.after(board, HcePrefix(d));
			for (let i = 0; i < deep.main.length; i++) {
				let st = deep.main[i];
				if (!b) break;
				let om = b.c960_castling_converter(st.m);
				let osan = b.illegal(om) ? st.m : b.nice_string(om);
				let num = b.fullmove;
				b = b.illegal(om) ? null : b.move(om);
				let msan = "";
				if (st.me && b) {
					let mm = b.c960_castling_converter(st.me);
					if (!b.illegal(mm)) {
						msan = b.nice_string(mm);
						b = b.move(mm);
					} else {
						b = null;
					}
				}
				let opp_hard_badge = st.g < lim.hard / 100 ? ` <span class="hce_hard">hard</span>` : "";
				let mine = (deep.mine || [])[i];
				let my_badge = typeof mine === "number" && mine < lim.hard / 100 ? ` <span class="hce_hard hce_hard_me">hard</span>` : "";
				html.push(`<tr><td class="hce_dim">${num}</td><td class="hce_move">${HceEscape(osan)} <span class="hce_dim">${HcePct(st.p)}%</span></td>`);
				html.push(`<td>${HceBar(st.g, "hce_bar_surv")}${opp_hard_badge}</td>`);
				html.push(`<td class="hce_move">${HceEscape(msan)}</td><td>${typeof mine === "number" ? HceBar(mine, "hce_bar_ease") + my_badge : ""}</td></tr>`);
			}
			html.push(`</table>`);
		}

		// The trap line.

		if (deep.trap) {
			let t = deep.trap;
			let moves = HcePrefix(d).concat(t.line.map(s => s.m));
			let sans = this.line_san(board, moves);
			let end = this.after(board, moves);
			html.push(`<div class="hce_detail_sub hce_section">Trap line ${HceHelp("Of all the spots in the next moves, this is where the opponent is most likely to go wrong, counting both the chance of getting there (by playing good moves) and the chance of a mistake once there.")}</div>`);
			html.push(HceCaption(`Where the opponent is most likely to go wrong in the next ${x} moves.`));
			html.push(`<div class="hce_trapline">${HceEscape(sans.join(" "))}</div>`);
			let mis = "";
			if (t.mis && end) {
				let mm = end.c960_castling_converter(t.mis.m);
				let msan = end.illegal(mm) ? t.mis.m : end.nice_string(mm);
				mis = `The likeliest mistake there is <b>${HceEscape(msan)}</b> (${HcePct(t.mis.p)}% likely), which gives away ${(t.mis.loss * 50).toFixed(0)} points of winning chances.`;
			}
			html.push(`<div class="hce_why">The opponent reaches this position by good moves ${HcePct(t.reach)}% of the time, and then goes wrong ${HcePct(t.err)}% of the time: the trap works <b>${HcePct(t.chance, 1)}%</b> of the time. ${mis}</div>`);
			html.push(`<div class="hce_tablefoot"><span class="hce_link" data-hce="playtrap" data-move="${HceEscape(d.m)}">Go to the trap position</span></div>`);
		}

		html.push(`</div>`);
		return html.join("");
	},

	draw_help: function() {
		let html = [];
		html.push(`<div class="hce_header"><span class="hce_title">What do these numbers mean?</span><span class="hce_button" data-hce="close_help">Back</span></div>`);
		html.push(`<div class="hce_help_page">`);
		let item = (title, text) => html.push(`<h4>${title}</h4><p>${text}</p>`);
		item("The idea", "Stockfish looks for the objectively best move, assuming both players are perfect. This engine looks for the move that scores best against a <i>human</i>: it uses Maia, a network trained on millions of human games, to predict what players of a given rating actually play. It then prefers moves where the opponent is likely to go wrong, or where good moves stay easy for you, as long as Stockfish says the move does not give away too much (the soundness floor).");
		item("Expected score (the % numbers)", "Like a match result: 50% = even, 60% = you would score 6 out of 10 games (a draw counts half), 100% = always winning. Hover any % to see roughly how many pawns that is. The engine's main number is your expected score against the modelled human opponent.");
		item("Points of winning chances", "The difference between two expected scores. If the best reply leaves the opponent at 50% and another reply leaves them at 40%, that reply gives away 10 points. Lichess calls 10 points an inaccuracy, 20 a mistake and 30 a blunder.");
		item("Engine, Stockfish, Lc0", "Engine = the expected score against a human (what this engine maximises). SF = Stockfish's evaluation in pawns (perfect play). Lc0 = the Lc0 network's instant opinion before any human modelling. When they disagree, the 'why' lines say which goal made the difference.");
		item("You find it", "How likely a player of your rating is to choose this move, according to Maia. A great move that only 2% of players find is hard to play over the board.");
		item("Mistake", "How likely the opponent's very next reply is a mistake, according to Maia at the opponent's rating.");
		item("Survives", "Looking several of the opponent's moves ahead: how often they get through every turn without a single mistake. Example: 20% means they go wrong somewhere 8 times out of 10. Lower is better for you.");
		item("Ease", "After the opponent's likely replies: how likely you are to find a good move. High ease means the position plays itself for you.");
		item("Hard decision", "A turn where the good moves together are unlikely to be found (by default less than 40%). Many hard decisions for the opponent and few for you is the ideal practical position.");
		item("Score if they play perfectly / only good moves", "The worst case: what you still score if the opponent finds the best reply every time for the next moves. And the 'careful but human' case: they never blunder but pick among good moves like a human would. If even the worst case is fine for you, the trap costs nothing.");
		item("Trap line", "The spot in the next moves where the opponent is most likely to go wrong. 'Trap works 12%' = the chance they reach that position by playing good moves times the chance they then make a mistake there. Click 'Go to the trap position' to put the line on the board.");
		item("Soundness floor", "The engine is never allowed a move that Stockfish thinks loses more than a set amount (depends on the style). These moves are grey and marked 'floor'.");
		item("How far the numbers reach", "All the look-ahead numbers come from the engine's own search, which goes deepest in the likely lines. If a line was searched less deep than the look-ahead setting, the panel says so. Letting the engine think longer makes them more reliable.");
		item("Settings", "Engine settings changes the style, both ratings, how far to look ahead, and what counts as a good reply and a hard decision. Ratings are Lichess ratings: FIDE 1800 to 2400 is about Lichess 2000 to 2500.");
		html.push(`</div>`);
		hce_panel.innerHTML = html.join("");
	},

	// ------------------------------------------------------------------------------------------
	// Panel events

	panel_mouseover: function(event) {
		let tr = event.target.closest ? event.target.closest("tr.hce_row") : null;
		this.hover_move = tr ? tr.dataset.move : null;
	},

	panel_click: function(event) {
		let target = event.target;
		if (target && target.closest && !(target.dataset && target.dataset.hce)) target = target.closest("[data-hce]") || target;
		let action = target.dataset ? target.dataset.hce : null;
		if (action && action.startsWith("deep_") && typeof deep_view !== "undefined" && deep_view) {
			deep_view.click(target);
			return;
		}
		if (action === "deep") {
			deep_view.open_dialog();
			return;
		}
		if (action === "settings") {
			this.open_settings();
			return;
		}
		if (action === "help") {
			this.help_open = true;
			return;
		}
		if (action === "close_help") {
			this.help_open = false;
			this.last_draw_key = null;
			return;
		}
		if (action === "playtrap") {
			this.play_trap(target.dataset.move);
			return;
		}
		if (action === "showall") {
			this.show_all = !this.show_all;
			return;
		}
		if (action === "close_settings") {
			this.settings_open = false;
			this.last_draw_key = null;
			return;
		}
		if (action === "apply_settings") {
			this.apply_settings();
			return;
		}
		if (action === "side") {
			let side = target.dataset.side;
			config.hce_follow_flip = side === "Board";
			if (side !== "Board") config.hce_player_side = side;
			hub.save_config();
			this.side_changed();
			return;
		}
		if (action === "settings_page") {
			this.settings_page = parseInt(target.dataset.page, 10) || 0;
			this.draw_settings();
			hce_panel.scrollTop = 0;
			return;
		}
		if (action === "reset_settings_page") {
			this.reset_settings_page();
			return;
		}
		let tr = target.closest ? target.closest("tr.hce_row") : null;
		if (tr) {
			this.selected_move = tr.dataset.move;
		}
	},

	play_trap: function(move) {
		let node = hub.tree.node;
		let d = node.table.hce ? node.table.hce.moves[move] : null;
		if (!d || !d.deep || !d.deep.trap) return;
		let moves = HcePrefix(d).concat(d.deep.trap.line.map(s => s.m));
		this.selected_move = null;
		this.hover_move = null;
		for (let m of moves) {
			let b = hub.tree.node.board;
			m = b.c960_castling_converter(m);
			if (b.illegal(m)) break;
			hub.move(m);
		}
	},

	panel_dblclick: function(event) {
		let tr = event.target.closest ? event.target.closest("tr.hce_row") : null;
		if (tr && !this.settings_open) {
			this.selected_move = null;
			this.hover_move = null;
			hub.move(tr.dataset.move);
		}
	},

	panel_change: function(event) {
		let target = event.target;
		if (typeof deep_view !== "undefined" && deep_view && deep_view.is_open()) {
			deep_view.change(target);
			return;
		}
		if (!this.settings_open || !target.dataset || !target.dataset.setting) return;
		this.settings_values[target.dataset.setting.toLowerCase()] = target.type === "checkbox" ? String(target.checked) : target.value;
		this.draw_settings();
	},

	// ------------------------------------------------------------------------------------------
	// Settings

	current_option: function(name) {
		let filepath = hub.engine.filepath;
		if (filepath && engineconfig[filepath] && engineconfig[filepath].options[name] !== undefined) {
			return String(engineconfig[filepath].options[name]);
		}
		return this.default_option(name);
	},

	option_info: function(name) {			// The engine's "option" line, parsed.
		let line = hub.engine.known_options ? hub.engine.known_options[name.toLowerCase()] : undefined;
		if (typeof line !== "string") return null;
		let info = {type: "", def: "", min: null, max: null, vars: []};
		let m = line.match(/^type (\S+)/);
		if (m) info.type = m[1];
		m = line.match(/ default (.*?)( min | max | var |$)/);
		if (m) info.def = m[1].trim() === "<empty>" ? "" : m[1].trim();
		m = line.match(/ min (-?[\d.]+)/);
		if (m) info.min = parseFloat(m[1]);
		m = line.match(/ max (-?[\d.]+)/);
		if (m) info.max = parseFloat(m[1]);
		let parts = line.split(" var ");
		for (let i = 1; i < parts.length; i++) info.vars.push(parts[i].trim());
		return info;
	},

	default_option: function(name) {		// The engine's value at startup, i.e. lc0.config's.
		let info = this.option_info(name);
		return info ? info.def : "";
	},

	// The engine's names for its options are not the names in --help, which
	// gives each option's technical description: "[UCI: Name ...]".

	load_engine_help: function() {
		let filepath = hub.engine.filepath;
		if (!filepath || this.engine_help_for === filepath) return;
		this.engine_help_for = filepath;
		this.engine_help = Object.create(null);
		try {
			child_process.execFile(filepath, ["--help"], {cwd: path.dirname(filepath), timeout: 10000, windowsHide: true}, (err, stdout, stderr) => {
				let text = String(stdout || "") + String(stderr || "");
				text = text.replace(/\x1b\[[0-9;]*m/g, "");
				let lines = text.split(/\r?\n/);
				let buf = [];
				for (let line of lines) {
					let m = line.match(/\[UCI: (\S+)/);
					if (m) {
						this.engine_help[m[1]] = buf.join(" ").replace(/\s+/g, " ").trim();
						buf = [];
					} else if (/^\s+-/.test(line) || line.trim() === "") {
						buf = [];
					} else {
						buf.push(line.trim());
					}
				}
				if (this.settings_open) this.draw_settings();
			});
		} catch (err) {
			// No help: the page shows options without it.
		}
	},

	nets: function(filter) {
		let found = [];
		let filepath = hub.engine.filepath;
		if (!filepath) return found;
		let dirs = [path.join(path.dirname(filepath), "..", "nets"), path.dirname(filepath)];
		for (let dir of dirs) {
			try {
				for (let f of fs.readdirSync(dir)) {
					let lower = f.toLowerCase();
					let ok = filter === "lc0"
						? (lower.endsWith(".pb.gz") || lower.endsWith(".pb")) && !lower.startsWith("maia")
						: lower.endsWith(".onnx") || lower.startsWith("maia");
					if (ok) found.push(path.resolve(dir, f));
				}
			} catch (err) {
				// no such folder
			}
		}
		return found;
	},

	// Every setting of every page, the Advanced page filled from the engine.

	setting_pages: function() {
		let listed = new Set(HCE_HIDDEN_OPTIONS.map(s => s.toLowerCase()));
		for (let page of HCE_SETTING_PAGES) {
			for (let s of page.settings) listed.add(s.name.toLowerCase());
		}
		let pages = [];
		for (let page of HCE_SETTING_PAGES) {
			let settings = page.settings.filter(s => hub.engine.known(s.name));
			if (page.advanced) {
				let names = [];
				for (let key of Object.keys(hub.engine.known_options)) {
					if (!listed.has(key)) names.push(key);
				}
				names.sort();
				for (let key of names) {
					// known_options keys are lower case; the engine's spelling is in --help, else use the key.
					let name = Object.keys(this.engine_help || {}).find(n => n.toLowerCase() === key) || key;
					let info = this.option_info(key);
					if (!info || info.type === "button") continue;
					settings.push({name, label: name});
				}
			}
			pages.push(Object.assign({}, page, {settings}));
		}
		return pages;
	},

	setting_kind: function(s) {
		if (s.kind && s.kind !== "combo") return s.kind;
		let info = this.option_info(s.name);
		if (!info) return "text";
		if (info.type === "check") return "check";
		if (info.type === "combo") return "choice";
		if (info.type === "spin") return "number";
		if (info.type === "string" && info.def !== "" && !Number.isNaN(Number(info.def))) return "number";
		return "text";
	},

	all_settings: function() {
		let all = [];
		for (let page of this.setting_pages()) all.push(...page.settings);
		return all;
	},

	open_settings: function() {
		if (!hub.engine.ever_received_uciok) {
			hub.set_special_message("The engine has not started yet.", "blue");
			return;
		}
		this.load_engine_help();
		this.settings_values = {};
		for (let s of this.all_settings()) {
			let v = this.current_option(s.name);
			let kind = this.setting_kind(s);
			if (kind === "rating" || kind === "number") {
				let n = parseFloat(v);
				v = Number.isNaN(n) ? "" : String(kind === "rating" ? Math.round(n) : n);
			}
			this.settings_values[s.name.toLowerCase()] = v;
		}
		this.settings_original = Object.assign({}, this.settings_values);
		if (typeof this.settings_page !== "number") this.settings_page = 0;
		this.settings_open = true;
		this.last_draw_key = null;
		this.draw_settings();
	},

	setting_html: function(s, vals, custom) {
		let key = s.name.toLowerCase();
		let v = vals[key] === undefined ? "" : vals[key];
		let kind = this.setting_kind(s);
		let info = this.option_info(s.name) || {};
		let disabled = s.custom_only && !custom;
		if (disabled && STYLE_PRESET_VALUES[vals.style]) {
			v = String(STYLE_PRESET_VALUES[vals.style][s.name]);
		}
		let changed = vals[key] !== this.settings_original[key];
		let html = [];
		html.push(`<label class="hce_setting${disabled ? " hce_disabled" : ""}${changed ? " hce_changed" : ""}"><span class="hce_setting_label">${HceEscape(s.label)}</span>`);
		let dis = disabled ? " disabled" : "";
		let attr = `data-setting="${HceEscape(s.name)}"${dis}`;
		if (kind === "choice") {
			let choices = s.choices || info.vars || [];
			if (v && !choices.includes(v)) choices = [v].concat(choices);
			html.push(`<select ${attr}>`);
			for (let ch of choices) {
				html.push(`<option value="${HceEscape(ch)}"${ch === v ? " selected" : ""}>${HceEscape(ch)}</option>`);
			}
			html.push(`</select>`);
		} else if (kind === "check") {
			html.push(`<input type="checkbox" ${attr}${v === "true" ? " checked" : ""}>`);
		} else if (kind === "rating") {
			html.push(`<input type="number" min="600" max="2900" step="50" ${attr} value="${HceEscape(v)}">`);
		} else if (kind === "number") {
			let min = typeof s.min === "number" ? s.min : info.min;
			let max = typeof s.max === "number" ? s.max : info.max;
			let range = (typeof min === "number" ? ` min="${min}"` : "") + (typeof max === "number" ? ` max="${max}"` : "");
			html.push(`<input type="number"${range} step="${s.step || "any"}" ${attr} value="${HceEscape(v)}">`);
		} else if (kind === "net") {
			let nets = this.nets(s.net_filter);
			if (v && !nets.includes(v)) nets.unshift(v);
			html.push(`<select ${attr}>`);
			if (s.allow_empty) {
				html.push(`<option value=""${v === "" ? " selected" : ""}>${HceEscape(s.allow_empty)}</option>`);
			}
			for (let n of nets) {
				html.push(`<option value="${HceEscape(n)}"${n === v ? " selected" : ""}>${HceEscape(path.basename(n))}</option>`);
			}
			html.push(`</select>`);
		} else {
			html.push(`<input type="text" class="hce_text" ${attr} value="${HceEscape(v)}">`);
		}
		let help = s.help || "";
		let tech = this.engine_help ? this.engine_help[s.name] : "";
		let def = this.default_option(s.name);
		let extra = [];
		let nv = parseFloat(v);
		if (s.equiv === "cp" && Number.isFinite(nv) && typeof DeepWin === "function") {
			extra.push(nv > 0 && nv < 10000 ? `now ${DeepPawns(nv)} = about ${Math.round(DeepWin(nv))}% winning chance` : "now off");
		}
		if (def !== "" && !HceSameValue(def, v)) extra.push(`lc0.config / default: ${HceEscape(def)}`);
		if (typeof info.min === "number" && typeof info.max === "number" && kind === "number") extra.push(`range ${info.min} to ${info.max}`);
		html.push(`<span class="hce_help">${help ? help + " " : ""}`);
		if (!help && tech) html.push(HceEscape(tech) + " ");
		if (extra.length) html.push(`<span class="hce_dim">(${extra.join(", ")})</span>`);
		if (help && tech) html.push(` <span class="hce_q" title="${HceEscape(s.name + ": " + tech)}">?</span>`);
		html.push(`</span></label>`);
		return html.join("");
	},

	draw_settings: function() {
		let vals = this.settings_values;
		let custom = vals.style === "Custom";
		let pages = this.setting_pages();
		if (this.settings_page >= pages.length) this.settings_page = 0;
		let page = pages[this.settings_page];
		let html = [];
		html.push(`<div class="hce_header"><span class="hce_title">Engine settings</span></div>`);
		html.push(`<div class="hce_tabs">`);
		pages.forEach((pg, i) => {
			let n = pg.settings.filter(s => vals[s.name.toLowerCase()] !== this.settings_original[s.name.toLowerCase()]).length;
			html.push(`<span class="hce_tab${i === this.settings_page ? " hce_tab_on" : ""}" data-hce="settings_page" data-page="${i}">${HceEscape(pg.title)}${n ? ` <b>(${n})</b>` : ""}</span>`);
		});
		html.push(`</div>`);
		html.push(`<div class="hce_settings">`);
		html.push(`<div class="hce_caption">${page.intro}</div>`);
		if (page.settings.length === 0) {
			html.push(`<div class="hce_dim">This engine has none of these options.</div>`);
		}
		for (let s of page.settings) {
			html.push(this.setting_html(s, vals, custom));
		}
		html.push(`<div class="hce_settings_buttons"><span class="hce_button hce_button_primary" data-hce="apply_settings">Save and restart analysis</span>`);
		html.push(`<span class="hce_button" data-hce="close_settings">Cancel</span>`);
		html.push(`<span class="hce_button" data-hce="reset_settings_page">Reset this page to lc0.config</span></div>`);
		html.push(`<div class="hce_dim">Changed settings are saved for this engine and sent to it each time it starts. Changes on several pages are saved together. The engine's own defaults are in lc0.config (install menu, option 2).</div>`);
		html.push(`</div>`);
		let scroll = hce_panel.scrollTop;
		hce_panel.innerHTML = html.join("");
		hce_panel.scrollTop = scroll;
	},

	reset_settings_page: function() {
		let page = this.setting_pages()[this.settings_page];
		if (!page) return;
		for (let s of page.settings) {
			let v = this.default_option(s.name);
			let kind = this.setting_kind(s);
			if (kind === "rating" || kind === "number") {
				let n = parseFloat(v);
				v = Number.isNaN(n) ? "" : String(kind === "rating" ? Math.round(n) : n);
			}
			this.settings_values[s.name.toLowerCase()] = v;
			this.settings_reset = this.settings_reset || new Set();
			this.settings_reset.add(s.name.toLowerCase());
		}
		this.draw_settings();
	},

	apply_settings: function() {
		let changed = [];
		let restart_needed = false;
		let filepath = hub.engine.filepath;
		for (let s of this.all_settings()) {
			let key = s.name.toLowerCase();
			let v = this.settings_values[key];
			let reset = this.settings_reset && this.settings_reset.has(key);
			if (reset && v === this.default_option(s.name)) {
				// Back to lc0.config: forget the saved value, and send the default.
				if (engineconfig[filepath] && engineconfig[filepath].options[s.name] !== undefined) {
					delete engineconfig[filepath].options[s.name];
					hub.engine.setoption(s.name, v);
					changed.push([s.name, v]);
				}
				continue;
			}
			if (v === undefined || v === this.settings_original[key]) continue;
			if (s.custom_only && this.settings_values.style !== "Custom") continue;
			let kind = this.setting_kind(s);
			if (kind === "rating" || kind === "number") {
				let n = parseFloat(v);
				if (Number.isNaN(n)) continue;
				v = String(n);
			}
			changed.push([s.name, v]);
			if (["WeightsFile", "Backend", "BackendOptions", "Threads"].includes(s.name)) restart_needed = true;
		}
		this.settings_reset = null;
		let resume = config.behaviour;
		for (let [name, v] of changed) {
			if (engineconfig[filepath] && engineconfig[filepath].options[name] === undefined && HceSameValue(v, this.default_option(name))) continue;
			hub.set_uci_option(name, v, true, false);
		}
		hub.save_engineconfig();
		this.settings_open = false;
		this.last_draw_key = null;
		if (changed.length > 0) {
			hub.set_special_message(`Engine settings saved: ${changed.map(c => c[0]).join(", ")}`, "blue", 5000);
			if (restart_needed) {
				hub.restart_engine();
			}
			// The old explanations no longer match the settings.
			CleanTree(hub.tree.root);
			hub.tree.node.table.autopopulate(hub.tree.node);
			if (resume && resume !== "halt") {
				hub.set_behaviour(resume);
			}
		}
	},

	// ------------------------------------------------------------------------------------------
	// Board overlay: Stockfish's and the Lc0 network's choices, and the hovered move.

	draw_board_overlay: function(node) {

		if (!node || node.destroyed || !node.table.hce || !node.table.hce.pick) return;
		let pick = node.table.hce.pick;

		let marks = [];
		if (pick.sf && pick.sf !== pick.m) marks.push({move: pick.sf, colour: "#4a90e2", label: "SF"});
		if (pick.lc0 && pick.lc0 !== pick.m && pick.lc0 !== pick.sf) marks.push({move: pick.lc0, colour: "#b07ce8", label: "Lc0"});
		if (this.hover_move && this.hover_move !== pick.m) marks.push({move: this.hover_move, colour: "#f5f5f5", label: ""});

		boardctx.save();
		for (let mk of marks) {
			let p1 = Point(mk.move.slice(0, 2));
			let p2 = Point(mk.move.slice(2, 4));
			if (!p1 || !p2) continue;
			let c1 = CanvasCoords(p1.x, p1.y);
			let c2 = CanvasCoords(p2.x, p2.y);
			boardctx.strokeStyle = mk.colour;
			boardctx.fillStyle = mk.colour;
			boardctx.lineWidth = Math.max(3, config.arrow_width / 2);
			boardctx.setLineDash([10, 7]);
			boardctx.beginPath();
			boardctx.moveTo(c1.cx, c1.cy);
			boardctx.lineTo(c2.cx, c2.cy);
			boardctx.stroke();
			boardctx.setLineDash([]);
			if (mk.label) {
				let r = config.arrowhead_radius * 0.9;
				let lx = c2.cx + config.square_size * 0.28;
				let ly = c2.cy - config.square_size * 0.28;
				boardctx.beginPath();
				boardctx.arc(lx, ly, r, 0, 2 * Math.PI);
				boardctx.fill();
				boardctx.fillStyle = "black";
				boardctx.font = "bold 11px Arial";
				boardctx.textAlign = "center";
				boardctx.textBaseline = "middle";
				boardctx.fillText(mk.label, lx, ly + 1);
			}
		}
		boardctx.restore();
	},

	// Numbers when the mouse is over a square that a candidate move goes to.

	draw_tooltip: function(node, mouse_point) {

		if (!hce_tooltip) return;

		let hce = node && !node.destroyed ? node.table.hce : null;
		let moves = [];
		if (hce && hce.pick && mouse_point) {
			for (let r of Object.values(hce.moves)) {
				if (r.n <= 0 && r.m !== hce.pick.sf) continue;
				let to = Point(r.m.slice(2, 4));
				if (to === mouse_point) moves.push(r);
			}
		}

		let key = moves.length ? [node.id, node.table.hce_version, mouse_point.s].join("|") : "";
		if (key === this.last_tooltip_key) return;
		this.last_tooltip_key = key;

		if (moves.length === 0) {
			hce_tooltip.style.display = "none";
			return;
		}

		moves.sort((a, b) => b.n - a.n);
		let lines = [];
		for (let r of moves.slice(0, 3)) {
			let tags = [];
			if (r.m === hce.pick.m) tags.push("engine");
			if (r.m === hce.pick.sf) tags.push("Stockfish");
			if (r.m === hce.pick.lc0) tags.push("Lc0 net");
			if (r.turn === "opp") {
				lines.push(`<div class="hce_tt_move">${HceEscape(this.san(node.board, r.m))}</div>` +
					`<div>They play it ${HcePct(r.p)}% · gives away ${typeof r.loss === "number" ? (r.loss * 50).toFixed(0) + " points" : "–"}</div>` +
					`<div>SF ${HcePawns(r.sf) || "–"} for you · your score ${HceScore(r.q) || "–"}%</div>`);
				continue;
			}
			lines.push(`<div class="hce_tt_move">${HceEscape(this.san(node.board, r.m))}${tags.length ? " <span class='hce_dim'>(" + tags.join(", ") + ")</span>" : ""}</div>` +
				`<div>Engine ${HceScore(r.q) || "–"}% · SF ${HcePawns(r.sf) || "–"} · Lc0 ${HceScore(r.v) || "–"}%</div>` +
				`<div>You find it ${typeof r.own === "number" ? HcePct(r.own) + "%" : "–"} · Opp. mistake ${typeof r.err === "number" ? HcePct(r.err) + "%" : "–"} · Ease ${typeof r.ease === "number" ? HcePct(r.ease) + "%" : "–"}</div>`);
		}
		hce_tooltip.innerHTML = lines.join("<hr>");
		let cc = CanvasCoords(mouse_point.x, mouse_point.y);
		let rect = canvas.getBoundingClientRect();
		hce_tooltip.style.left = `${rect.left + cc.cx + config.square_size * 0.6}px`;
		hce_tooltip.style.top = `${rect.top + cc.cy - config.square_size * 0.3}px`;
		hce_tooltip.style.display = "block";
	},

	// ------------------------------------------------------------------------------------------
	// Finding the engine on first start.

	find_engine: function() {
		let candidates = [];
		if (process.env.HCE_ENGINE) candidates.push(process.env.HCE_ENGINE);
		let exe_dir = path.dirname(process.execPath);
		candidates.push(path.join(exe_dir, "..", "engine", "lc0.exe"));
		candidates.push(path.join(exe_dir, "..", "..", "engine", "lc0.exe"));
		candidates.push("C:\\chess\\engine\\engine\\lc0.exe");
		for (let c of candidates) {
			try {
				if (fs.existsSync(c)) return path.resolve(c);
			} catch (err) {
				// ignore
			}
		}
		return null;
	},
};

const human_view = NewHumanView();
