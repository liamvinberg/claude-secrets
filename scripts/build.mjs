import { build } from "esbuild";

const entries = ["server", "helper", "session-start", "hook-redact"];

await Promise.all(
	entries.map((entry) =>
		build({
			entryPoints: [`src/${entry}.ts`],
			outfile: `dist/${entry}.mjs`,
			bundle: true,
			platform: "node",
			format: "esm",
			target: "node18",
			banner: {
				js: [
					`// dist/${entry}.mjs — bundled from src/${entry}.ts by scripts/build.mjs; do not edit.`,
					`import { createRequire as __createRequire } from "node:module";`,
					`const require = __createRequire(import.meta.url);`,
				].join("\n"),
			},
			logLevel: "warning",
		}),
	),
);
