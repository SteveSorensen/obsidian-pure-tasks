import fs from "fs";
import path from "path";

const targetVault = process.argv[2] || "/Users/Steve/GitHub/Sandbox";
const pluginDir = path.join(targetVault, ".obsidian", "plugins", "pure-tasks");

fs.mkdirSync(pluginDir, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
  fs.copyFileSync(path.resolve(file), path.join(pluginDir, file));
}
console.log(`Deployed Pure Tasks to ${pluginDir}`);
