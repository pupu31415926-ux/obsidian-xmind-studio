import { copyFileSync, mkdirSync } from "fs";
import esbuild from "esbuild";
await esbuild.build({
	entryPoints: ["test/harness.ts"], bundle: true, outfile: "test/out/harness.js", format: "iife",
	alias: { obsidian: "./test/obsidian-stub.ts" }, loader: { ".css": "css" }, target: "es2020", sourcemap: "inline",
});

mkdirSync("test/out", { recursive: true });
copyFileSync("test/index.html", "test/out/index.html");
