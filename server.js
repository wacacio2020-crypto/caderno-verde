import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const PUBLIC_FILES = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/sw.js", { file: "sw.js", type: "text/javascript; charset=utf-8" }],
  ["/manifest.webmanifest", { file: "manifest.webmanifest", type: "application/manifest+json; charset=utf-8" }],
  ["/icon.svg", { file: "icon.svg", type: "image/svg+xml" }],
  ["/icon-192.png", { file: "icon-192.png", type: "image/png" }],
  ["/icon-512.png", { file: "icon-512.png", type: "image/png" }],
]);

app.get("/firebase-config.js", (_req, res) => {
  res.setHeader("Content-Type", "text/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (process.env.FIREBASE_API_KEY && process.env.FIREBASE_PROJECT_ID) {
    const allowedEmails = (process.env.ALLOWED_EMAILS || "")
      .split(",")
      .map((e) => e.trim())
      .filter(Boolean);
    const config = {
      apiKey: process.env.FIREBASE_API_KEY,
      authDomain: process.env.FIREBASE_AUTH_DOMAIN || "",
      projectId: process.env.FIREBASE_PROJECT_ID,
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET || "",
      messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || "",
      appId: process.env.FIREBASE_APP_ID || "",
    };
    const configured =
      config.apiKey !== "SUA_API_KEY" && config.projectId !== "SEU_PROJETO";
    res.send(
      `window.CADERNO_VERDE_CONFIG = ${JSON.stringify({
        ALLOWED_EMAILS: allowedEmails,
        FIREBASE_CONFIG: config,
        CONFIGURED: configured,
      })};\n`,
    );
    return;
  }

  const filePath = path.join(__dirname, "firebase-config.js");
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
    return;
  }

  res.send(
    `window.CADERNO_VERDE_CONFIG = { ALLOWED_EMAILS: [], FIREBASE_CONFIG: {}, CONFIGURED: false };\n`,
  );
});

for (const [route, meta] of PUBLIC_FILES.entries()) {
  app.get(route, (_req, res) => {
    const filePath = path.join(__dirname, meta.file);
    if (!fs.existsSync(filePath)) {
      res.status(404).send("Not found");
      return;
    }
    res.setHeader("Content-Type", meta.type);
    if (meta.file === "sw.js" || meta.file === "index.html") {
      res.setHeader("Cache-Control", "no-cache");
    }
    res.sendFile(filePath);
  });
}

app.get("/favicon.ico", (_req, res) => {
  const iconPath = path.join(__dirname, "icon.svg");
  if (fs.existsSync(iconPath)) {
    res.setHeader("Content-Type", "image/svg+xml");
    res.sendFile(iconPath);
    return;
  }
  res.status(204).end();
});

app.use((req, res) => {
  if (req.method === "GET" && req.accepts("html")) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(__dirname, "index.html"));
    return;
  }
  res.status(404).json({ error: "Not found" });
});

app.listen(PORT, HOST, () => {
  console.log(`Caderno Verde listening on http://${HOST}:${PORT}`);
});
