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
	const root = R.LoadPGNRecord(R.PreParsePGN(fs.readFileSync(pgnfile)));
	const base = JSON.parse(process.env.LC0_OPTIONS || "{}");
	const settings = R.DeepCore.resolve_settings({side, budget: "Quick", fast_nodes: nodes, deep_mult: 2,
		sf_fast: sfd, sf_deep: String(parseInt(sfd) + 2), compare_ratings: process.env.COMPARE || "", style: "Practical",
		my_rating: 1900, prep_moves: 12}, root);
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
	const rep = R.DeepCore.report(again, root, settings);
	console.log("counts", JSON.stringify(rep.counts), "missing", rep.missing, "analysed", rep.analysed);
	for (const [k, list] of Object.entries(rep.lists)) {
		console.log(`\n== ${k} (${list.length})`);
		for (const j of list) console.log(`${j.label}: ${j.text || j.trap_text || j.must_text || j.hard_text}` +
			(j.compare && j.compare.length ? `  [compare ${JSON.stringify(j.compare)}]` : ""));
	}
	const pgn = R.DeepCore.export_pgn(again, root, settings);
	fs.writeFileSync(file.replace(/\.hca$/, " (annotated).pgn"), pgn);
	// The export must load back as a game with the same main line.
	const back = R.LoadPGNRecord(R.PreParsePGN(Buffer.from(pgn)));
	const ml = n => { let a = []; while (n.children.length) { n = n.children[0]; a.push(n.move); } return a.join(" "); };
	console.log("\nexport reloads with same main line:", ml(back) === ml(root));
	console.log("file size", fs.statSync(file).size);
})().catch(e => { console.error("FAILED", e); process.exit(1); });
