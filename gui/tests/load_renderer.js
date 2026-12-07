"use strict";
// Loads the GUI's chess code (renderer scripts) into one Node context, without
// Electron or a window, so tests can use boards, PGN parsing and the deep
// analysis core. Only scripts that do not touch the page at load time.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const FILES = ["20_utils.js", "30_point.js", "31_sliders.js", "40_position.js", "41_fen.js", "43_chess960.js",
	"50_table.js", "51_node.js", "60_pgn_utils.js", "61_pgn_parse.js", "86_deep.js"];

module.exports = function load_renderer(extra = {}) {
	const ctx = {
		console, require, process, Buffer, setTimeout, clearTimeout, setInterval, clearInterval,
		performance: require("perf_hooks").performance,
		fs, path, child_process: require("child_process"),
		config: {log_info_lines: false},
		Log: () => {},
		decoder: new TextDecoder("utf8"),
		...extra,
	};
	vm.createContext(ctx);
	let src = "let next_node_id = 1; let live_nodes = Object.create(null);\n" + FILES.map(f => fs.readFileSync(path.join(__dirname, "../src/renderer", f), "utf8")).join("\n;\n");
	// Top-level const/let stay in the script's scope: export what the tests need.
	src += "\n;globalThis.__exports = {LoadFEN, NewRoot, PreParsePGN, LoadPGNRecord, new_byte_pusher, make_pgn_string, " +
		"DeepCore, DeepEngine, DEEP_DEFAULTS};";
	vm.runInContext(src, ctx, {filename: "renderer-bundle.js"});
	return ctx.__exports;
};
