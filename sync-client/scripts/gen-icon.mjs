// Generates the tray icon and Windows .ico from the real logo artwork
// (assets/logo-source.png) using sharp for resizing and png-to-ico for the
// multi-resolution .ico container.
import sharp from "sharp";
import pngToIco from "png-to-ico";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.join(__dirname, "..", "assets");
const sourcePath = path.join(assetsDir, "logo-source.png");

if (!fs.existsSync(sourcePath)) {
  console.error(`Missing ${sourcePath} — save the logo artwork there first.`);
  process.exit(1);
}

const icoSizes = [16, 32, 48, 256];

async function main() {
  const trayBuffer = await sharp(sourcePath).resize(32, 32).png().toBuffer();
  fs.writeFileSync(path.join(assetsDir, "tray.png"), trayBuffer);
  console.log("wrote assets/tray.png (32x32)");

  const icoBuffers = await Promise.all(
    icoSizes.map((size) => sharp(sourcePath).resize(size, size).png().toBuffer())
  );
  const icoBuffer = await pngToIco(icoBuffers);
  fs.writeFileSync(path.join(assetsDir, "icon.ico"), icoBuffer);
  console.log(`wrote assets/icon.ico (${icoSizes.join("/")})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
