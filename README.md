# Prasad Desale — Interactive Orbital Portfolio (Blender Cycles + Live Hyperspace VFX)

A 5-act interactive portfolio pairing a **Blender 5.1 Cycles** raytraced base plate (**AgX + OpenImageDenoise**, 36 WebP frames = **0.69 MB** total) with a **live 60–120 fps 2D Canvas VFX overlay** for autonomous hyperspace warship jumps, micro-scale TIE patrol squadrons, orbital dust, 2.5D mouse parallax, and procedural Web Audio.

![Overview — Cycles Arrival Bow](screenshots/01_arrival_bow.png)

## Architecture & Performance
- **Instant First Paint (~730 ms):** Decodes `frame_000.webp` (**10.5 KB**) first, dismisses the loader immediately, and progressively streams the remaining 35 Cycles WebP frames + 4 alpha-transparent Cycles escort cutouts (**765 KB** total media, **6.4 KB** gzipped JS bundle — zero WebGL memory overhead on desktop or mobile).
- **Live Autonomous Hyperspace Overlay (`src/cinema/cyclesStage.js`):** Lighting-matched transparent Cycles warship cutouts (`isd_right`, `isd_left`, `venator_grey`, `venator_crimson`) snap in and out of hyperspace autonomously with white-blue warp stretch streaks, radial flashes, and Web Audio sub-bass whooshes.
- **Responsive Desktop & Mobile Framing:** Native `2.39:1` scope presentation on desktop; dedicated upper-sky plate framing + vertical readability scrim on portrait mobile (`<= 820px`).
- **Offline Cycles Pipeline (`blender/render_portfolio.py`):** Reproducible Blender 5.1 headless script rendering all 36 frames and 4 transparent escort cutouts with Cycles ambient occlusion, varied pinpoint tungsten windows, procedural orbital planet limb, and AgX compositor glare.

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

## Credits & Attribution
- **Starship 3D Assets:** Sketchfab CC Attribution & Free Standard (Venator by ForkyForklift; Imperial-Class Star Destroyer).
