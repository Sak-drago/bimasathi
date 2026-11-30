'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'docs', 'assets', 'source');
const output = path.join(root, 'docs', 'assets');

const assets = [
  ['bimasathi-mark.svg', 'bimasathi-mark.png', 512],
  ['farmer-silhouette.svg', 'farmer-silhouette.png', 420],
  ['operator-silhouette.svg', 'operator-silhouette.png', 420],
  ['claim-pipeline.svg', 'claim-pipeline.png', 1800],
  ['shared-case-workflow.svg', 'shared-case-workflow.png', 1800],
  ['voice-pipeline.svg', 'voice-pipeline.png', 1800],
  ['technical-architecture.svg', 'technical-architecture.png', 1800],
];

async function main() {
  await fs.mkdir(output, { recursive: true });
  for (const [inputName, outputName, width] of assets) {
    await sharp(path.join(source, inputName), { density: 144 })
      .resize({ width })
      .png({ compressionLevel: 9, palette: true })
      .toFile(path.join(output, outputName));
    console.log(`Rendered ${outputName}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
