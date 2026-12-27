#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const out = path.join(root, "dist-app");

function cp(s, d) {
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.copyFileSync(s, d);
}

// پاکسازی پوشه‌ی قدیم
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// کپی کردن دایرکتوری‌های اصلی (فیلتر کردن فایل‌های ادمین)
for (const dir of ["js", "css", "assets"]) {
  const src = path.join(root, dir);
  if (!fs.existsSync(src)) continue;
  
  fs.cpSync(src, path.join(out, dir), {
    recursive: true,
    filter: (filePath) => {
      const name = path.basename(filePath);
      // حذف تمام فایل‌های ادمین
      const adminFiles = ["admin.js", "admin-app.js", "admin-moderation-v2.js"];
      return !adminFiles.includes(name) && !name.startsWith("admin-");
    }
  });
}

// کپی کردن فایل‌های اصلی
cp(path.join(root, "index.html"), path.join(out, "index.html"));
fs.copyFileSync(path.join(root, "service-worker.js"), path.join(out, "service-worker.js"));

// ایجاد manifest.json برای PWA با نشان رسمی هویت
const pwaManifest = {
  name: "هویت",
  short_name: "هویت",
  description: "پیام‌رسان هویت — ارتباط امن با هویت دیجیتال مستقل",
  start_url: "index.html",
  scope: "./",
  display: "standalone",
  orientation: "portrait-primary",
  background_color: "#0B1020",
  theme_color: "#0B1020",
  dir: "rtl",
  lang: "fa",
  icons: [
    {
      src: "assets/icons/hoviyat-lock-logo.svg",
      sizes: "any",
      type: "image/svg+xml",
      purpose: "any"
    }
  ]
};
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(pwaManifest, null, 2) + "\n");

console.log("✅ Messenger dist ready:", out);
