# Prasad Desale — Interactive 3D Orbital Portfolio

An interactive 5-act WebGL2 portfolio built with **Three.js**, **pmndrs/postprocessing**, **N8AO**, **Meshopt**, and **Vite**, staged around a pitch-dark solar eclipse reveal across orbital starships.

![Overview — Arrival Bow](screenshots/01_arrival_bow.png)

## Highlights
- **5-Act Scroll Choreography:** Smooth centripetal camera & solar-terminator progression across **Overview**, **Work**, **Research** (curved planet horizon dome + dual dark-side Imperial-II battleships), **Background**, and **Contact** (stern ion ignition).
- **Autonomous Hyperspace Fleet Traffic:** Flanking escort cruisers organically jump in and out of hyperspace on randomized orbital intervals; hovering any project row in **Selected Work** immediately spotlights and racks focus onto its paired vessel.
- **Interactive Scene Controls & Live Audio:** Switch between **Fast (60 fps)** and **Cinema** presets (with live FPS telemetry), swap flagships (**Imperial** ↔ **Venator**) and hull finishes (**Imperial grey** ↔ **Republic crimson**), adjust live lighting/post passes, or enable the procedural Web Audio orbital soundscape.
- **Integrated-GPU Optimization Pipeline:** Pre-merged, normal-preserving Meshopt Hero + creased-normal LOD `.glb` assets (`scripts/optimize_hulls.mjs`), zero-noise sky dome, 3-octave planet shader, shared 2-call hull weathering shader, and half-res denoised N8AO.

![Research — Planet Horizon & Dual Dark-Side Battleships](screenshots/03_trench_skim.png)

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

## Deploy to Vercel
This repository includes [`vercel.json`](vercel.json) with Vite auto-detection and immutable caching headers for `/models/*` and `/assets/*`. Import the repo directly in Vercel and click **Deploy**.

## Credits & Attribution
- **Starship 3D Assets:** Sketchfab CC Attribution & Free Standard (Venator by ForkyForklift; Imperial-Class Star Destroyer).
- **Offline Cycles Script:** Optional Blender 4.0+ headless renderer included in `blender/render_cycles.py`.
