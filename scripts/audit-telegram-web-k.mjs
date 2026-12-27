#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const sourceArg = process.argv.find((arg) => arg.startsWith("--source="));
const root = path.resolve(sourceArg ? sourceArg.slice("--source=".length) : "vendor/telegram-web-k/source");
if (!fs.existsSync(root)) {
  console.error(`Telegram Web K source not found: ${root}`);
  process.exit(2);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const srcRoot = path.join(root, "src");
const files = walk(srcRoot);
const managersFile = path.join(srcRoot, "lib/appManagers/createManagers.ts");
const managersSource = fs.readFileSync(managersFile, "utf8");
const objectMatch = managersSource.match(/const managers\s*=\s*\{([\s\S]*?)\n\s*\};/);
if (!objectMatch) throw new Error("Cannot locate manager factory object in createManagers.ts");

const managerNames = [...objectMatch[1].matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:/gm)].map((match) => match[1]);
const managerSet = new Set(managerNames);
const pairs = new Set();
const pairsByManager = new Map();
const apiProxyFiles = [];
const mtprotoFiles = [];
const uiReferenceFiles = [];

for (const file of files) {
  const relative = path.relative(root, file).split(path.sep).join("/");
  const text = fs.readFileSync(file, "utf8");
  if (text.includes("apiManagerProxy")) apiProxyFiles.push(relative);
  if (/MTProto|mtproto|invokeApi\s*\(/i.test(text)) mtprotoFiles.push(relative);

  let foundUiReference = false;
  const pattern = /(?:rootScope\s*\.\s*)?managers\s*(?:\?\.)?\s*\.\s*([A-Za-z_$][\w$]*)\s*(?:\?\.)?\s*\.\s*([A-Za-z_$][\w$]*)/g;
  for (const match of text.matchAll(pattern)) {
    if (!managerSet.has(match[1])) continue;
    pairs.add(`${match[1]}.${match[2]}`);
    if (!pairsByManager.has(match[1])) pairsByManager.set(match[1], new Set());
    pairsByManager.get(match[1]).add(match[2]);
    foundUiReference = true;
  }
  if (foundUiReference) uiReferenceFiles.push(relative);
}

const report = {
  source: "TelegramOrg/Telegram-web-k",
  upstreamCommit: (() => {
    try { return fs.readFileSync(path.join(root, ".git/HEAD"), "utf8").trim(); }
    catch { return "unknown"; }
  })(),
  sourceFiles: files.length,
  managerObjectsInFactory: managerNames.length,
  managerNames: managerNames.sort(),
  referencedManagerMethodPairs: pairs.size,
  managerMethodPairs: [...pairs].sort(),
  methodsByManager: Object.fromEntries([...pairsByManager.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([name, methods]) => [name, [...methods].sort()])),
  apiManagerProxyFiles: apiProxyFiles.length,
  mtprotoReferenceFiles: mtprotoFiles.length,
  uiManagerReferenceFiles: uiReferenceFiles.length,
  note: "Counts are regex-based inventory, not completed port counts. A method is migrated only after its HOVIYAT implementation, authorization, data mapping and regression test pass."
};

const jsonOutput = path.join(process.cwd(), "TELEGRAM_WEBK_SOURCE_AUDIT.json");
fs.writeFileSync(jsonOutput, JSON.stringify(report, null, 2) + "\n");
if (process.env.GITHUB_STEP_SUMMARY) {
  const summary = [
    "# HOVIYAT Telegram Web K source inventory",
    "",
    `- Upstream: ${report.source}`,
    `- Source files: ${report.sourceFiles}`,
    `- Manager objects: ${report.managerObjectsInFactory}`,
    `- Referenced manager-method pairs (regex inventory): ${report.referencedManagerMethodPairs}`,
    `- apiManagerProxy source files: ${report.apiManagerProxyFiles}`,
    `- MTProto reference files: ${report.mtprotoReferenceFiles}`,
    "",
    report.note,
    ""
  ].join("\\n");
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}
console.log(JSON.stringify(report, null, 2));
