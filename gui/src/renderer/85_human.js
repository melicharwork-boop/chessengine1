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

const HCE_SETTINGS = [
	// name, label, kind, extra
	{name: "Style", label: "Style", kind: "choice", choices: ["Trap", "Practical", "Coach", "Sound", "Custom"],
		help: "Trap: maximise the opponent's chances to go wrong. Practical: balanced. Coach: positions where natural moves keep the advantage. Sound: stay close to Stockfish. Custom: use the two numbers below."},
	{name: "OpponentModelOwnRating", label: "Your rating", kind: "rating",
		help: "Lichess-style rating the engine assumes for you (FIDE 1800 to 2400 is about Lichess 2000 to 2500)."},
	{name: "OpponentModelRating", label: "Opponent rating", kind: "rating",
		help: "Rating of the opponent the engine plays against."},
	{name: "SoundnessMaxLoss", label: "Soundness floor (cp)", kind: "number", min: 0, max: 10000, step: 10, custom_only: true,
		help: "Most centipawns a move may lose against Stockfish's best. Only used with Style Custom; the presets set it themselves."},
	{name: "PlayerEase", label: "Ease weight (0 to 1)", kind: "number", min: 0, max: 1, step: 0.05, custom_only: true,
		help: "How much the engine assumes you play like a human of your rating. Only used with Style Custom."},
	{name: "OpponentModelWeights", label: "Maia network", kind: "net",
		help: "The human model. Bigger networks predict better but are slower."},
];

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

function HcePawns(cp) {
	if (typeof cp !== "number" || !Number.isFinite(cp)) return "";
	if (Math.abs(cp) >= 20000) return cp > 0 ? "+M" : "-M";
	let s = (cp / 100).toFixed(2);
	return cp > 0 ? "+" + s : s;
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
			cmp("Opponent's chance of a mistake", P.err, S.err);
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

		let hce = node.table.hce;
		let key = [node.id, node.table.hce_version, this.hover_move, this.selected_move, this.show_all,
			this.settings_open, node.table.hce_note, hub.engine.filepath].join("|");

		if (key === this.last_draw_key) return;

		if (this.settings_open) {
			if (this.last_draw_key === null || !this.last_draw_key.endsWith("SETTINGS")) {
				this.draw_settings();
				this.last_draw_key = "SETTINGS";
			}
			return;
		}

		this.last_draw_key = key;

		let html = [];

		html.push(`<div class="hce_header"><span class="hce_title">Human view</span>`);
		html.push(`<span class="hce_button" data-hce="settings">Engine settings</span></div>`);

		if (!hce || !hce.pick) {
			html.push(`<div class="hce_empty">${this.empty_message(node)}</div>`);
			hce_panel.innerHTML = html.join("");
			return;
		}

		let pick = hce.pick;
		let board = node.board;
		let obj = HCE_OBJECTIVES[pick.obj] || HCE_OBJECTIVES.expected;

		// Settings line

		html.push(`<div class="hce_status">Style <b>${HceEscape(pick.style)}</b> · ease weight ${pick.ease_w} · floor ${pick.maxloss >= 10000 ? "off" : pick.maxloss + " cp"} · ${pick.nodes} nodes`);
		if (!pick.player) {
			html.push(`<br><span class="hce_warn">No player model loaded, so "You find it" and "Ease" are empty. Use a Maia-3 (.onnx) network or set PlayerModelWeights.</span>`);
		}
		if (!pick.sf) {
			html.push(`<br><span class="hce_warn">Stockfish is not scoring moves (OpponentStockfishPath is empty or Stockfish failed).</span>`);
		}
		html.push(`</div>`);

		// Pick and why

		html.push(`<div class="hce_pick">`);
		html.push(`<div class="hce_pickline"><span class="hce_chip hce_chip_pick">Engine: ${HceEscape(this.san(board, pick.m))}</span>`);
		if (pick.sf) html.push(`<span class="hce_chip hce_chip_sf">Stockfish: ${HceEscape(this.san(board, pick.sf))}</span>`);
		if (pick.lc0) html.push(`<span class="hce_chip hce_chip_lc0">Lc0 net: ${HceEscape(this.san(board, pick.lc0))}</span>`);
		html.push(`</div>`);
		html.push(`<div class="hce_objective"><span class="hce_badge ${obj.cls}">${obj.label}</span> ${obj.text}</div>`);
		html.push(`<div class="hce_why">${this.why_text(node)}</div>`);
		html.push(`</div>`);

		// Table

		let rows = this.rows(node);
		let total_n = 0;
		for (let r of Object.values(hce.moves)) total_n += r.n;

		html.push(`<table class="hce_table"><thead><tr>`);
		html.push(`<th title="Click a move to see the opponent's likely replies. Double-click to play it.">Move</th>`);
		html.push(`<th title="Expected score (%) against the modelled human opponent: what the engine maximises.">Engine</th>`);
		html.push(`<th title="Stockfish's evaluation in pawns, from the side to move. Grey: removed by the soundness floor.">SF</th>`);
		html.push(`<th title="The Lc0 network's own evaluation of the position after the move (expected score %), before any human modelling.">Lc0</th>`);
		html.push(`<th title="Maia: chance that a human of your rating plays this move here.">You find it</th>`);
		html.push(`<th title="Maia: chance that the opponent replies with a mistake (loses 10+ points of winning chances against their best reply).">Opp. mistake</th>`);
		html.push(`<th title="Chance that you keep finding good moves after the opponent's likely replies (Maia at your rating).">Ease</th>`);
		html.push(`<th title="Share of the engine's search spent on this move.">Search</th>`);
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
			html.push(`<td>${HceScore(r.q)}${typeof r.q === "number" ? "%" : ""}</td>`);
			html.push(`<td>${HcePawns(r.sf)}</td>`);
			html.push(`<td>${HceScore(r.v)}${typeof r.v === "number" ? "%" : ""}</td>`);
			html.push(`<td>${HceBar(r.own, "hce_bar_own")}</td>`);
			html.push(`<td>${HceBar(r.err, "hce_bar_err")}</td>`);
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
			html.push(this.detail_html(node, d));
		}

		if (node.table.hce_note) {
			html.push(`<div class="hce_note">${HceEscape(node.table.hce_note)}</div>`);
		}

		hce_panel.innerHTML = html.join("");
	},

	empty_message: function(node) {
		if (!hub.engine.filepath) {
			return "No engine loaded. Choose the human-centred lc0.exe in the Engine menu (Engine → Choose engine...).";
		}
		if (config.behaviour === "halt") {
			return "Press <b>Go</b> (Ctrl+G or the Analysis menu) to start the analysis. The engine's reasons appear here after a second.";
		}
		if (this.ever_received) {
			return "Waiting for the engine's first report on this position...";
		}
		return "Waiting for the engine's report... If nothing appears after a few seconds, this engine does not send the human-centred details: choose the human-centred lc0.exe and make sure an opponent model (Maia) is set.";
	},

	detail_html: function(node, d) {

		let board = node.board;
		let html = [];
		let san = this.san(board, d.m);

		html.push(`<div class="hce_detail"><div class="hce_detail_title">After ${HceEscape(san)}</div>`);
		html.push(`<div class="hce_detail_grid">`);
		html.push(`<span>Engine (vs human)</span><b>${HceScore(d.q) ? HceScore(d.q) + "%" : "–"}</b>`);
		html.push(`<span>If the opponent finds the best reply</span><b>${HceScore(d.qb) ? HceScore(d.qb) + "%" : "–"}</b>`);
		html.push(`<span>Stockfish</span><b>${HcePawns(d.sf) || "–"}${d.drop ? " (removed by floor)" : ""}</b>`);
		html.push(`<span>Lc0 network</span><b>${HceScore(d.v) ? HceScore(d.v) + "%" : "–"}</b>`);
		html.push(`<span>Lc0 policy (instinct)</span><b>${HcePct(d.p, 1)}%</b>`);
		html.push(`<span>You find it (Maia)</span><b>${typeof d.own === "number" ? HcePct(d.own, 1) + "%" : "–"}</b>`);
		html.push(`<span>Opponent mistake / blunder</span><b>${typeof d.err === "number" ? HcePct(d.err) + "% / " + HcePct(d.blun) + "%" : "–"}</b>`);
		html.push(`<span>Your ease afterwards</span><b>${typeof d.ease === "number" ? HcePct(d.ease) + "%" : "–"}</b>`);
		html.push(`</div>`);

		if (Array.isArray(d.rep) && d.rep.length > 0) {
			let after;
			try {
				after = board.move(d.m);
			} catch (err) {
				after = null;
			}
			html.push(`<div class="hce_detail_sub">Opponent's likely replies (Maia at their rating)</div>`);
			html.push(`<table class="hce_replies">`);
			for (let r of d.rep) {
				let rsan = after ? this.san(after, after.c960_castling_converter(r.m)) : r.m;
				let verdict = "";
				if (typeof r.loss === "number") {
					if (r.loss >= 0.6) verdict = `<span class="hce_blunder">blunder</span>`;
					else if (r.loss >= 0.2) verdict = `<span class="hce_mistake">mistake</span>`;
					else if (r.loss < 0.02) verdict = `<span class="hce_good">best</span>`;
				} else {
					verdict = `<span class="hce_dim">not searched</span>`;
				}
				let loss = typeof r.loss === "number" ? `−${(r.loss * 50).toFixed(0)} pts` : "";
				html.push(`<tr><td class="hce_move">${HceEscape(rsan)}</td><td>${HceBar(r.p, "hce_bar_rep")}</td><td class="hce_dim" title="Expected score the opponent gives up against their best reply">${loss}</td><td>${verdict}</td></tr>`);
			}
			html.push(`</table>`);
		}

		html.push(`</div>`);
		return html.join("");
	},

	// ------------------------------------------------------------------------------------------
	// Panel events

	panel_mouseover: function(event) {
		let tr = event.target.closest ? event.target.closest("tr.hce_row") : null;
		this.hover_move = tr ? tr.dataset.move : null;
	},

	panel_click: function(event) {
		let target = event.target;
		let action = target.dataset ? target.dataset.hce : null;
		if (action === "settings") {
			this.open_settings();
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
		let tr = target.closest ? target.closest("tr.hce_row") : null;
		if (tr) {
			this.selected_move = tr.dataset.move;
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
		if (!this.settings_open || !target.dataset || !target.dataset.setting) return;
		this.settings_values[target.dataset.setting] = target.value;
		if (target.dataset.setting === "Style") {
			this.draw_settings();
		}
	},

	// ------------------------------------------------------------------------------------------
	// Settings

	current_option: function(name) {
		let filepath = hub.engine.filepath;
		if (filepath && engineconfig[filepath] && engineconfig[filepath].options[name] !== undefined) {
			return String(engineconfig[filepath].options[name]);
		}
		let line = hub.engine.known_options ? hub.engine.known_options[name.toLowerCase()] : undefined;
		if (typeof line !== "string") return "";
		let m = line.match(/default (.*?)( min | max | var |$)/);
		if (!m) return "";
		let val = m[1].trim();
		if (val === "<empty>") val = "";
		return val;
	},

	nets: function() {
		let found = [];
		let filepath = hub.engine.filepath;
		if (!filepath) return found;
		let dirs = [path.join(path.dirname(filepath), "..", "nets"), path.dirname(filepath)];
		for (let dir of dirs) {
			try {
				for (let f of fs.readdirSync(dir)) {
					if (f.toLowerCase().endsWith(".onnx") || f.toLowerCase().startsWith("maia")) {
						found.push(path.resolve(dir, f));
					}
				}
			} catch (err) {
				// no such folder
			}
		}
		return found;
	},

	open_settings: function() {
		if (!hub.engine.ever_received_uciok) {
			hub.set_special_message("The engine has not started yet.", "blue");
			return;
		}
		this.settings_values = {};
		for (let s of HCE_SETTINGS) {
			let v = this.current_option(s.name);
			if (s.kind === "rating" || s.kind === "number") {
				let n = parseFloat(v);
				v = Number.isNaN(n) ? "" : String(s.kind === "rating" ? Math.round(n) : n);
			}
			this.settings_values[s.name] = v;
		}
		this.settings_original = Object.assign({}, this.settings_values);
		this.settings_open = true;
		this.last_draw_key = null;
		this.draw_settings();
	},

	draw_settings: function() {
		let vals = this.settings_values;
		let custom = vals.Style === "Custom";
		let html = [];
		html.push(`<div class="hce_header"><span class="hce_title">Engine settings</span></div>`);
		html.push(`<div class="hce_settings">`);
		for (let s of HCE_SETTINGS) {
			let v = vals[s.name] === undefined ? "" : vals[s.name];
			let disabled = s.custom_only && !custom;
			if (disabled && STYLE_PRESET_VALUES[vals.Style]) {
				v = String(STYLE_PRESET_VALUES[vals.Style][s.name]);
			}
			html.push(`<label class="hce_setting${disabled ? " hce_disabled" : ""}"><span class="hce_setting_label">${s.label}</span>`);
			if (s.kind === "choice") {
				html.push(`<select data-setting="${s.name}">`);
				for (let c of s.choices) {
					html.push(`<option value="${c}"${c === v ? " selected" : ""}>${c}</option>`);
				}
				html.push(`</select>`);
			} else if (s.kind === "rating") {
				html.push(`<input type="number" min="600" max="2900" step="50" data-setting="${s.name}" value="${HceEscape(v)}">`);
			} else if (s.kind === "number") {
				html.push(`<input type="number" min="${s.min}" max="${s.max}" step="${s.step}" data-setting="${s.name}" value="${HceEscape(v)}"${disabled ? " disabled" : ""}>`);
			} else if (s.kind === "net") {
				let nets = this.nets();
				if (v && !nets.includes(v)) nets.unshift(v);
				html.push(`<select data-setting="${s.name}">`);
				for (let n of nets) {
					html.push(`<option value="${HceEscape(n)}"${n === v ? " selected" : ""}>${HceEscape(path.basename(n))}</option>`);
				}
				html.push(`</select>`);
			}
			html.push(`<span class="hce_help">${s.help}</span></label>`);
		}
		html.push(`<div class="hce_settings_buttons"><span class="hce_button hce_button_primary" data-hce="apply_settings">Apply</span>`);
		html.push(`<span class="hce_button" data-hce="close_settings">Cancel</span></div>`);
		html.push(`<div class="hce_dim">Saved for this engine and sent to it each time it starts. The engine's own defaults are in lc0.config (install menu, option 2).</div>`);
		html.push(`</div>`);
		hce_panel.innerHTML = html.join("");
	},

	apply_settings: function() {
		let changed = [];
		for (let s of HCE_SETTINGS) {
			let v = this.settings_values[s.name];
			if (v === undefined || v === this.settings_original[s.name]) continue;
			if (s.custom_only && this.settings_values.Style !== "Custom") continue;
			if (s.kind === "rating" || s.kind === "number") {
				let n = parseFloat(v);
				if (Number.isNaN(n)) continue;
				v = String(n);
			}
			changed.push([s.name, v]);
		}
		let resume = config.behaviour;
		for (let [name, v] of changed) {
			hub.set_uci_option(name, v, true, false);
		}
		hub.save_engineconfig();
		this.settings_open = false;
		this.last_draw_key = null;
		if (changed.length > 0) {
			hub.set_special_message(`Engine settings applied: ${changed.map(c => c[0]).join(", ")}`, "blue");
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
