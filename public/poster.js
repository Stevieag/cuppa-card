// Printable counter poster. The QR just opens the card page: it can't add stamps, so it's safe to print.
import { el, show, api, setTheme } from "./common.js";
import { qrSVG } from "./qr.js";

const app = document.getElementById("app");
const info = await api("/api/info").catch(() => ({ configured: false }));
setTheme(info);
const url = `${location.origin}/`;
const qr = el("div", { class: "qr", "data-qr": url });
qr.innerHTML = qrSVG(url);
show(app,
  info.logo ? el("img", { class: "poster-logo", src: `/api/logo?v=${info.logo}`, alt: "" }) : null,
  el("h1", {}, info.name || "Loyalty card"),
  el("p", { class: "big" }, "Point your Camera app here to see your loyalty card"),
  qr,
  el("p", { class: "big" }, info.configured ? `Collect ${info.needed} stamps for a free ${info.reward}` : ""),
  el("p", {}, "New? Ask at the till. No app or sign-up needed."),
  el("p", { class: "muted small" }, url),
  el("button", { class: "noprint", onclick: () => window.print() }, "Print this poster"),
);
