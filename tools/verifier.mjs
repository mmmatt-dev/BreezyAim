// Time the module that tools/verifier.py builds, on one thread:
//   node tools/verifier.mjs verify.wasm [--against old.wasm] REPLAY_OR_FOLDER...
// "fresh" makes a new instance for each check, "warm" uses one again, and "first" is a new process, from compiling the module
// to the first answer. With --against it also fails if the two modules ever disagree.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** One instance. A Worker can use it the same way. */
export function verifier(module) {
  const imports = {};
  // It never calls any of these.
  for (const i of WebAssembly.Module.imports(module)) (imports[i.module] ??= {})[i.name] = () => { throw Error(`${i.name} is not available`); };
  const wasm = new WebAssembly.Instance(module, imports).exports;
  wasm.__wasm_call_ctors?.();
  return {
    memory: wasm.memory,
    /** `scenario` is the JSON that the replay names, from runs/scenarios. Older replays need none. */
    check(replay, scenario = new Uint8Array()) {
      const room = 8192;
      const put = bytes => {
        const at = wasm.blood_alloc(bytes.length + 1, 16) >>> 0;
        new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
        return at;
      };
      const raw = put(replay), scene = put(scenario), out = wasm.blood_alloc(room, 16) >>> 0;
      const length = wasm.aim_verify(raw, replay.length, scene, scenario.length, out, room);
      const text = new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, out, length));
      wasm.blood_free(raw, replay.length + 1);
      wasm.blood_free(scene, scenario.length + 1);
      wasm.blood_free(out, room);
      return text;
    },
  };
}

/** A replay, its scenario if that is a file of its own, and what that is called. */
function read(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.toString("hex", 0, 8) !== "425a590200000000") throw new Error("Expected a private .breezy run");
  const replay = bytes.subarray(8);
  const scenario = fs.readFileSync(path.join(path.dirname(file), "scenarios", `${replay.toString("hex", 4, 14)}.json`));
  return { replay, scenario, name: JSON.parse(scenario).base.name };
}

const load = file => new WebAssembly.Module(fs.readFileSync(file));
const middle = times => times.sort((a, b) => a - b)[times.length >> 1];

/** The middle of up to 60 goes, or as many as fit in half a second, after a few to warm up. */
function time(go) {
  for (let i = 0; i < 10; i++) go();
  const times = [];
  for (const end = performance.now() + 500; times.length < 60 && (times.length < 5 || performance.now() < end);) {
    const start = performance.now();
    go();
    times.push(performance.now() - start);
  }
  return middle(times);
}

function first(file, replay) {
  const times = [];
  for (let i = 0; i < 5; i++) times.push(+spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--first", file, replay], { encoding: "utf8" }).stdout);
  return middle(times);
}

const args = process.argv.slice(2);
if (args[0] === "--first") {
  const wasm = fs.readFileSync(args[1]);
  const { replay, scenario } = read(args[2]);
  const start = performance.now();
  verifier(new WebAssembly.Module(wasm)).check(replay, scenario);
  console.log(performance.now() - start);
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = args.indexOf("--against");
  const files = [args[0], ...(at > 0 ? args.splice(at, 2).slice(1) : [])];
  const replays = args.slice(1).flatMap(f => fs.statSync(f).isDirectory() ? fs.readdirSync(f).filter(n => n.endsWith(".breezy")).sort().map(n => path.join(f, n)) : [f]);
  const modules = files.map(load);
  let failed = 0;
  for (const file of replays) {
    const { replay, scenario, name } = read(file);
    const answers = modules.map(m => { try { return verifier(m).check(replay, scenario); } catch (e) { return `error: ${e.message}`; } });
    const wrong = answers[0].startsWith("error: ") || answers.some(a => a !== answers[0]);
    if (wrong) failed++;
    console.log(`${name.padEnd(24)} ${wrong ? `FAILED ${answers.join(" | ")}` : modules.map((m, i) => {
      const used = verifier(m);
      const fresh = time(() => verifier(m).check(replay, scenario));
      const warm = time(() => used.check(replay, scenario));
      return `fresh ${fresh.toFixed(2)} ms  warm ${warm.toFixed(2)} ms  first ${first(files[i], file).toFixed(1)} ms  ${(used.memory.buffer.byteLength / 1e6).toFixed(1)} MB`;
    }).join("  |  ")}`);
  }
  console.log(`${files.map(f => `${fs.statSync(f).size} bytes`).join(", ")}. ${replays.length} replays, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
