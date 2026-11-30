// Tiny Notion public API client (Notion-Version 2026-03-11) for the VNG intranet build scripts.
// Token comes from ../.env (NOTION_TOKEN); never printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(here, "..");
for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split("\n")) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const TOKEN = process.env.NOTION_TOKEN;
export const VERSION = "2026-03-11";

export async function api(method, url, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch("https://api.notion.com/v1" + url, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, "Notion-Version": VERSION, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (res.status === 429 || res.status >= 500) { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); continue; }
    if (!res.ok) { const e = new Error(`${method} ${url} -> ${res.status} ${json.code}: ${json.message}`); e.status = res.status; e.body = json; throw e; }
    await new Promise(r => setTimeout(r, 350));
    return json;
  }
  throw new Error(`${method} ${url} retries exhausted`);
}

const IDS = path.join(here, "ids.json");
export const ids = fs.existsSync(IDS) ? JSON.parse(fs.readFileSync(IDS, "utf8")) : {};
export function save() { fs.writeFileSync(IDS, JSON.stringify(ids, null, 2)); }

// Rich text helpers
export const t = (s, ann) => ({ type: "text", text: { content: s }, ...(ann ? { annotations: ann } : {}) });
export const link = (s, url) => ({ type: "text", text: { content: s, link: { url } } });
export const mentionPage = (id) => ({ type: "mention", mention: { type: "page", page: { id } } });
export const para = (...rt) => ({ object: "block", type: "paragraph", paragraph: { rich_text: rt.map(x => typeof x === "string" ? t(x) : x) } });
export const h2 = (s) => ({ object: "block", type: "heading_2", heading_2: { rich_text: [t(s)] } });
export const h3 = (s) => ({ object: "block", type: "heading_3", heading_3: { rich_text: [t(s)] } });
export const callout = (emoji, rt, color = "gray_background") => ({ object: "block", type: "callout", callout: { icon: { type: "emoji", emoji }, color, rich_text: rt.map(x => typeof x === "string" ? t(x) : x) } });
export const bullet = (...rt) => ({ object: "block", type: "bulleted_list_item", bulleted_list_item: { rich_text: rt.map(x => typeof x === "string" ? t(x) : x) } });
export const title = (s) => [{ type: "text", text: { content: s } }];

// Run a step once; result stored under ids[key]
export async function once(key, fn) {
  if (ids[key]) return ids[key];
  const v = await fn();
  ids[key] = v; save();
  console.log("created", key, typeof v === "string" ? v : JSON.stringify(v));
  return v;
}

export async function appendBlocks(parent, children) {
  const r = await api("PATCH", `/blocks/${parent}/children`, { children });
  return r.results.map(b => b.id);
}
export async function createPage(parentPageId, name, emoji) {
  const r = await api("POST", "/pages", { parent: { type: "page_id", page_id: parentPageId }, icon: { type: "emoji", emoji }, properties: { title: { title: title(name) } } });
  return r.id;
}
export async function createDb(parentPageId, name, emoji, properties, inline = true) {
  const r = await api("POST", "/databases", {
    parent: { type: "page_id", page_id: parentPageId }, title: title(name), is_inline: inline,
    icon: { type: "emoji", emoji }, initial_data_source: { properties },
  });
  return { db: r.id, ds: r.data_sources[0].id };
}
export async function getDs(dsId) { return api("GET", `/data_sources/${dsId}`); }
export async function propIds(dsId) {
  const d = await getDs(dsId); const m = {};
  for (const [k, v] of Object.entries(d.properties)) m[k] = v.id;
  return m;
}
