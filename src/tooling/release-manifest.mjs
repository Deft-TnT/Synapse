import { readFileSync, writeFileSync } from "node:fs";
import { createHash, createPublicKey, verify } from "node:crypto";
import { join } from "node:path";
const get = (p) => JSON.parse(readFileSync(p, "utf8"));
const conf = get("src/apps/desktop/src-tauri/tauri.conf.json"),
  ver = conf.version;
const repo = process.env.GITHUB_REPOSITORY,
  tag = process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME;
const source = "https://github.com/" + repo + "/releases";
const cfg = conf.plugins.updater;
if (
  tag !== "v" + ver ||
  get("package.json").version !== ver ||
  cfg.endpoints[0] !== source + "/latest/download/latest.json" ||
  !cfg.pubkey
)
  throw Error(
    "Tag, application version, repository and update configuration must match",
  );
const name = "Synapse_" + ver + "_x64-setup.exe",
  dir = process.argv[2];
const bytes = readFileSync(join(dir, name)),
  signature = readFileSync(join(dir, name + ".sig"), "utf8").trim();
const packet = (text) =>
  Buffer.from(
    Buffer.from(text, "base64").toString("utf8").split(/\r?\n/)[1],
    "base64",
  );
const pub = packet(cfg.pubkey),
  sig = packet(signature);
const key = createPublicKey({
  key: Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    pub.subarray(10),
  ]),
  format: "der",
  type: "spki",
});
if (
  pub.length !== 42 ||
  sig.length !== 74 ||
  !sig.subarray(2, 10).equals(pub.subarray(2, 10)) ||
  !verify(
    null,
    sig.toString("ascii", 0, 2) === "ED"
      ? createHash("blake2b512").update(bytes).digest()
      : bytes,
    key,
    sig.subarray(10),
  )
)
  throw Error("Installer signature does not match configured release key");
const notes = readFileSync(process.argv[3], "utf8").trim();
const platform = { signature, url: source + "/download/" + tag + "/" + name };
writeFileSync(
  join(dir, "latest.json"),
  JSON.stringify(
    {
      version: ver,
      notes,
      pub_date: new Date().toISOString(),
      platforms: {
        "windows-x86_64": platform,
        "windows-x86_64-nsis": platform,
      },
    },
    null,
    2,
  ) + "\n",
);
writeFileSync(
  join(dir, "SHA256SUMS.txt"),
  createHash("sha256").update(bytes).digest("hex") + "  " + name + "\n",
);
