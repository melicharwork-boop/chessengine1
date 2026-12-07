"use strict";
// End-to-end test of the deep analysis core without the window:
//   node tests/deep_test.js <lc0> <game.pgn> <out folder> [nodes] [sf depth] [side]
// Needs an lc0 build of this repository; options come from LC0_OPTIONS (JSON).
const fs = require("fs");
const path = require("path");
const load = require("./load_renderer");

(async () => {
	const [lc0, pgnfile, outdir, nodes = "300", sfd = "10", side = "White"] = process.argv.slice(2);
	const R = load();
	// Several games in the file: merge them into one prep tree, as the GUI does.
	const text = fs.readFileSync(pgnfile, "latin1");
	const parts = text.split(/\n(?=\[Event )/).filter(x => x.trim());
	let root;
	if (parts.length > 1) {
		const m = R.DeepCore.merge_games(parts.map(x => R.PreParsePGN(Buffer.from(x))), path.basename(pgnfile));
		root = m.root;
		console.log("merged", m.merged, "games, skipped", m.skipped);
	} else {
		root = R.LoadPGNRecord(R.PreParsePGN(fs.readFileSync(pgnfile)));
	}
	console.log("looks like prep:", R.DeepCore.looks_like_prep(root));
	const base = JSON.parse(process.env.LC0_OPTIONS || "{}");
	const settings = R.DeepCore.resolve_settings({side, budget: "Quick", fast_nodes: nodes, deep_mult: 2,
		sf_fast: sfd, sf_deep: String(parseInt(sfd) + 2), compare_ratings: process.env.COMPARE || "", style: "Practical",
		my_rating: 1900, prep_moves: process.env.PREP || 12, deepen: process.env.DEEPEN || "Along likely lines",
		stop_below: process.env.STOP || 10, reply_max: 2, max_plies: process.env.PLIES || 4}, root);
	console.log("settings", JSON.stringify(settings));
	const project = R.DeepCore.new_project(root, settings);
	const t0 = Date.now();
	const run = await R.DeepCore.run({project, root, settings,
		make_engine: async (options) => {
			const eng = R.DeepEngine(lc0, [], path.dirname(lc0));
			await eng.start(Object.assign({}, base, options));
			return eng;
		},
		on_progress: (p) => { if (p.i % 10 === 0) console.log(`${p.phase} ${p.i}/${p.total} ${Math.round(p.elapsed / 1000)}s`); },
		should_stop: () => false,
	});
	console.log("run", JSON.stringify(run), Math.round((Date.now() - t0) / 1000) + "s");
	fs.mkdirSync(outdir, {recursive: true});
	const file = path.join(outdir, R.DeepCore.default_filename(root));
	R.DeepCore.save(project, file);
	const again = R.DeepCore.load(file);
	console.log("added lines", again.added.length);
	// Reopen: the game plus the engine's lines, rebuilt from the file.
	const rebuilt = R.DeepCore.build_tree(again);
	const count = n => 1 + n.children.reduce((a, c) => a + count(c), 0);
	console.log("tree nodes: run", count(root), "rebuilt", count(rebuilt));
	const rep = R.DeepCore.report(again, root, settings);
	console.log("counts", JSON.stringify(rep.counts), "missing", rep.missing, "analysed", rep.analysed);
	console.log("root value", rep.root_value, "first", rep.root_first);
	for (const [k, list] of Object.entries(rep.lists)) {
		console.log(`\n== ${k} (${list.length})`);
		const field = {my_errors: "err_text", improve: "text", traps: "trap_text", must_know: "must_text", hard_me: "hard_text", opp_errors: "text", opp_hard: "hard_text", deepened: "deep_text"}[k];
		for (const j of list) console.log(`${j.label}${j.added ? " [engine line]" : ""}: ${j[field]}` +
			(j.compare && j.compare.length ? `  [compare ${JSON.stringify(j.compare)}]` : ""));
	}
	if (R.DeepCore.looks_like_prep(root)) {
		const prep = R.DeepCore.prep_report(again, root, settings);
		console.log(`\n==== PREP SUMMARY (compare ${JSON.stringify(prep.compare)})`);
		console.log(`\n== lines (${prep.lines.length})`);
		for (const l of prep.lines) console.log(`${l.name}: follows ${(l.follow * 100).toFixed(1)}% must-know ${l.must} you ok ${(l.me_ok * 100).toFixed(0)}% opp ok ${(l.opp_ok * 100).toFixed(0)}% value ${l.value} missing ${l.missing}` +
			(l.compare ? ` compare ${JSON.stringify(l.compare)}` : ""));
		for (const k of ["wrong", "traps", "gaps"]) {
			console.log(`\n== ${k} (${prep[k].length})`);
			for (const x of prep[k]) console.log(x.text + (x.compare_text ? "  [" + x.compare_text + "]" : ""));
		}
		console.log(`\n== must_know (${prep.must_know.length})`);
		for (const j of prep.must_know) console.log(j.label + ": " + j.must_text);
		console.log(`\n== ideas (${prep.ideas.length})`);
		for (const x of prep.ideas) console.log(`${x.label}!? [expected ${x.score.toFixed(3)}]: ${x.text}` + (x.compare_text ? "  [" + x.compare_text + "]" : ""));
	}
	const pgn = R.DeepCore.export_pgn(again, root, settings, undefined, R.DeepCore.looks_like_prep(root) ? "prep" : "game");
	fs.writeFileSync(file.replace(/\.hca$/, " (annotated).pgn"), pgn);
	// The export must load back as a game with the same main line.
	const back = R.LoadPGNRecord(R.PreParsePGN(Buffer.from(pgn)));
	const ml = n => { let a = []; while (n.children.length) { n = n.children[0]; a.push(n.move); } return a.join(" "); };
	console.log("\nexport reloads with same main line:", ml(back) === ml(root));
	console.log("file size", fs.statSync(file).size);
})().catch(e => { console.error("FAILED", e); process.exit(1); });
