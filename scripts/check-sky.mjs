import fs from "node:fs";
import vm from "node:vm";

const code = fs.readFileSync(new URL("../src/scripts/sky.js", import.meta.url), "utf8");
const sandbox = {};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const engine = sandbox.__SKY_ENGINE__;
if (!engine) {
  console.error("sky engine did not attach");
  process.exit(1);
}

const views = [
  [1440, 900],
  [390, 844],
];
let failed = 0;
let worst = Infinity;
const marks = [6 * 60 + 47, 12 * 60 + 4, 18 * 60 + 22];

for (const [w, h] of views) {
  for (let m = 0; m < 1440; m += 5) {
    for (const pref of [null, "light", "dark"]) {
      const result = engine.resolve(m, w, h, pref);
      if (result.minContrast < 4.5) {
        failed++;
        if (failed < 12) {
          console.error(
            `contrast ${result.minContrast.toFixed(2)} at ${m} ${w}x${h} pref=${pref} ink=${result.text}`,
          );
        }
      }
      worst = Math.min(worst, result.minContrast);
    }
  }
  for (const m of marks) {
    const result = engine.resolve(m, w, h, null);
    const c = engine.chrome(m);
    console.log(
      `${String(w)}x${h} ${c.clock} ${c.period}/${c.greet} ink=${result.text} contrast=${result.minContrast.toFixed(2)} zenith=${engine.rgbToHex(result.zenith)} mid=${engine.rgbToHex(result.mid)} horizon=${engine.rgbToHex(result.horizon)} sunA=${result.sunA.toFixed(2)}`,
    );
  }
}

console.log(`worst contrast ${worst.toFixed(2)} failures ${failed}`);
process.exit(failed ? 1 : 0);
