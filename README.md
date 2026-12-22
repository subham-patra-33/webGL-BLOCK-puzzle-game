# Blocksmith — WebGL Block Puzzle

A responsive block-placement puzzle built with Vite, vanilla JavaScript and Three.js. The 2D board is the accessible, interactive game surface; a Three.js WebGL scene provides a 3D board preview layer and graceful CSS fallback when WebGL is unavailable.

## Features
- 10×10 board with 3-piece queue
- Drag/select then tap-to-place interaction
- Row and column clears, combo scoring and game-over detection
- Personal best saved locally in the browser
- Sound toggle, help dialog, restart and keyboard shortcut (`R`)
- Responsive layout and WebGL fallback

## Run locally
```bash
npm install
npm run dev
```
Open the local URL printed by Vite.

## Production build and test
```bash
npm run build
npm run preview
```
The production output is generated in `dist/`.

## Deploy to Vercel
1. Push this folder to a GitHub repository.
2. Import the repository at https://vercel.com/new.
3. Framework preset: **Vite**.
4. Build command: `npm run build`.
5. Output directory: `dist`.
6. Deploy.

## Deploy to Netlify
1. Import the repository at https://app.netlify.com/start.
2. Build command: `npm run build`.
3. Publish directory: `dist`.

No environment variables or backend are required. Scores are stored in local browser storage.
