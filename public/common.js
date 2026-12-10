// Shared helpers for the customer and staff pages.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function show(root, ...children) {
  root.replaceChildren(...children.flat().filter(Boolean));
  window.scrollTo(0, 0);
}

export async function api(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  } catch {
    const e = new Error("No connection. Check the Wi-Fi or mobile signal and try again.");
    e.code = "offline";
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || "Something went wrong.");
    e.code = data.code;
    e.status = res.status;
    throw e;
  }
  return data;
}

export function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { return null; }
}

export function setAccent(colour) {
  if (colour && /^#[0-9a-fA-F]{6}$/.test(colour)) document.documentElement.style.setProperty("--accent", colour);
}

export function stampGrid(stamps, needed) {
  const filled = Math.min(stamps, needed);
  return el("div", { class: "stamps", role: "img", "aria-label": `${stamps} of ${needed} stamps` },
    Array.from({ length: needed }, (_, i) => el("div", { class: i < filled ? "stamp on" : "stamp" }, i < filled ? "✓" : String(i + 1))));
}

export function banner(kind, text) {
  return el("div", { class: `banner ${kind}`, role: kind === "bad" ? "alert" : "status" }, text);
}
