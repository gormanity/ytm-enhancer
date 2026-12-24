import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

async function request(
  url: string,
  headers: Record<string, string>,
  body?: BodyInit,
) {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok)
    throw new Error(
      `${url} returned HTTP ${response.status}. Check the store dashboard before retrying.`,
    );
  return response;
}

async function waitForCompletion(label: string, status: () => Promise<string>) {
  for (let attempt = 0; attempt < 60; attempt++) {
    await sleep(5000);
    const state = await status();
    if (state === "Succeeded" || state === "SUCCEEDED") return;
    if (state !== "InProgress" && state !== "IN_PROGRESS")
      throw new Error(`${label} returned ${state}. Check the store dashboard.`);
  }
  throw new Error(
    `${label} timed out. Check the store dashboard before retrying.`,
  );
}

export async function submitChrome(zip: Blob, version: string) {
  const item = `v2/publishers/${encodeURIComponent(required("CHROME_PUBLISHER_ID"))}/items/${encodeURIComponent(required("CHROME_EXTENSION_ID"))}`;
  const api = "https://chromewebstore.googleapis.com";
  const auth = { Authorization: `Bearer ${required("CHROME_TOKEN")}` };
  const upload = await (
    await request(
      `${api}/upload/${item}:upload`,
      { ...auth, "Content-Type": "application/zip" },
      zip,
    )
  ).json();
  if (upload.crxVersion && upload.crxVersion !== version)
    throw new Error("Chrome returned a different version");
  if (upload.uploadState === "IN_PROGRESS") {
    await waitForCompletion("Chrome upload", async () => {
      const response = await request(`${api}/${item}:fetchStatus`, auth);
      return (await response.json()).lastAsyncUploadState;
    });
  } else if (upload.uploadState !== "SUCCEEDED") {
    throw new Error(`Chrome upload returned ${upload.uploadState}`);
  }
  await request(
    `${api}/${item}:publish`,
    { ...auth, "Content-Type": "application/json" },
    "{}",
  );
}

export async function submitEdge(zip: Blob, version: string) {
  const api = `https://api.addons.microsoftedge.microsoft.com/v1/products/${encodeURIComponent(required("EDGE_PRODUCT_ID"))}/submissions`;
  const auth = {
    Authorization: `ApiKey ${required("EDGE_API_KEY")}`,
    "X-ClientID": required("EDGE_CLIENT_ID"),
  };
  async function operation(url: string, type: string, body: BodyInit) {
    const response = await request(
      url,
      { ...auth, "Content-Type": type },
      body,
    );
    const id = response.headers.get("location")?.split("/").pop();
    if (response.status !== 202 || !id || !/^[a-zA-Z0-9-]+$/.test(id))
      throw new Error("Edge did not return an operation ID");
    await waitForCompletion(`Edge operation ${id}`, async () => {
      const result = await request(`${url}/operations/${id}`, auth);
      return (await result.json()).status;
    });
  }
  await operation(`${api}/draft/package`, "application/zip", zip);
  await operation(
    api,
    "application/json",
    JSON.stringify({ notes: `Version ${version} package update.` }),
  );
}

export async function submitFirefox(zip: Blob, version: string, source: Blob) {
  const id = encodeURIComponent(required("FIREFOX_ADDON_ID"));
  const api = "https://addons.mozilla.org/api/v5/addons";
  const encode = (data: object) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  function auth() {
    const iat = Math.floor(Date.now() / 1000);
    const header = encode({ alg: "HS256", typ: "JWT" });
    const claims = encode({
      iss: required("FIREFOX_JWT_ISSUER"),
      jti: randomUUID(),
      iat,
      exp: iat + 60,
    });
    const token = header + "." + claims;
    const signature = createHmac("sha256", required("FIREFOX_JWT_SECRET"))
      .update(token)
      .digest("base64url");
    return { Authorization: "JWT " + token + "." + signature };
  }
  const body = new FormData();
  body.set("channel", "listed");
  body.set("upload", zip, "extension.zip");
  const { uuid } = await (await request(api + "/upload/", auth(), body)).json();
  if (typeof uuid !== "string" || !/^[a-f0-9-]+$/i.test(uuid))
    throw new Error("Missing AMO upload ID");
  await waitForCompletion("AMO validation", async () => {
    const result = await (
      await request(api + "/upload/" + uuid + "/", auth())
    ).json();
    if (result.processed === false) return "InProgress";
    return result.processed === true && result.valid === true
      ? "Succeeded"
      : "Failed";
  });
  const submission = new FormData();
  submission.set("upload", uuid);
  submission.set("source", source, "sources.zip");
  const result = await (
    await request(api + "/addon/" + id + "/versions/", auth(), submission)
  ).json();
  if (result.version !== version || !result.id)
    throw new Error(
      "Unexpected AMO version response. Check the dashboard before retrying.",
    );
}

export function releasePackage(store: string, tag: string, digest: string) {
  if (
    !/^v\d+\.\d+\.\d+$/.test(tag) ||
    !["chrome", "edge", "firefox"].includes(store)
  )
    throw new Error("Invalid release tag or store");
  const version = tag.slice(1);
  const asset = required("ASSET");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.zip$/.test(asset))
    throw new Error("Invalid release asset");
  const file = `releases/${asset}`;
  const bytes = readFileSync(file);
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("Release ZIP checksum mismatch");
  const manifest = JSON.parse(
    execFileSync("unzip", ["-p", file, "manifest.json"], { encoding: "utf8" }),
  );
  if (
    manifest.version !== version ||
    !manifest.name ||
    ![2, 3].includes(manifest.manifest_version) ||
    ("key" in manifest &&
      !(store === "chrome" && process.env.ALLOW_CHROME_KEY === "true"))
  )
    throw new Error("Expected a store manifest matching the tag");
  if (
    store === "firefox" &&
    required("FIREFOX_ADDON_ID") !==
      manifest.browser_specific_settings?.gecko?.id
  )
    throw new Error("Firefox add-on ID mismatch");
  return {
    version,
    zip: new Blob([new Uint8Array(bytes)], { type: "application/zip" }),
  };
}

if (import.meta.main) {
  const store = process.argv[2];
  const { version, zip } = releasePackage(
    store,
    required("GITHUB_REF_NAME"),
    required("PACKAGE_SHA256"),
  );
  if (process.argv[3] === "--verify") {
    console.log(`Verified ${store} ${version} release ZIP`);
    process.exit(0);
  }
  if (process.argv.length !== 3)
    throw new Error("Unexpected submission options");
  if (store === "firefox") {
    execFileSync("unzip", ["-tq", "releases/sources.zip"]);
    await submitFirefox(
      zip,
      version,
      new Blob([new Uint8Array(readFileSync("releases/sources.zip"))], {
        type: "application/zip",
      }),
    );
  } else {
    await (store === "chrome" ? submitChrome : submitEdge)(zip, version);
  }
  console.log(
    `${store} accepted the ${version} submission. Store approval and rollout may still be pending.`,
  );
}
