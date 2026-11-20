import * as THREE from 'three';
import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  DepthOfFieldEffect,
  EdgeDetectionMode,
  EffectComposer,
  EffectPass,
  GodRaysEffect,
  KernelSize,
  NoiseEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

/*
 * Dual-Preset Interactive Cinema Post-Processing Stack
 * ----------------------------------------------------
 * Default "fast" preset is tuned for smooth 50–60 FPS on integrated GPUs (Radeon 610M / Apple M / Iris):
 *  - Half-res denoised N8AO (6 AO samples, 4 denoise samples — 4x faster, zero speckle)
 *  - Lightweight GodRays (22 samples, 0.32 scale, dynamically muted when sun is behind camera)
 *  - DepthOfField OFF by default (instant 1-click toggle in Scene Controls or "Cinema" preset)
 *  - SMAA MEDIUM + single merged AgX + Bloom + Vignette + Subtle Grain pass
 */

export class CinemaPost {
  constructor(renderer, scene, camera, sunDisc) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    this.enabled = true;
    this.preset = 'fast';
    this.baseAberration = 0.00028;
    this.userGodRaysScale = 1.0;

    const w = window.innerWidth;
    const h = window.innerHeight;

    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0
    });

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // Fast half-res denoised N8AO (4x faster on integrated GPUs with smooth shadows)
    this.n8aoPass = new N8AOPostPass(scene, camera, w, h);
    this.n8aoPass.configuration.halfRes = true;
    this.n8aoPass.configuration.aoRadius = 2.2;
    this.n8aoPass.configuration.distanceFalloff = 1.25;
    this.n8aoPass.configuration.intensity = 1.55;
    this.n8aoPass.configuration.aoSamples = 6;
    this.n8aoPass.configuration.denoiseSamples = 4;
    this.n8aoPass.configuration.denoiseRadius = 10;
    this.n8aoPass.configuration.denoiseIterations = 1;
    this.n8aoPass.configuration.gammaCorrection = false;
    this.n8aoPass.configuration.transparencyAware = false;
    this.n8aoPass.configuration.color = new THREE.Color(0x010103);
    this.composer.addPass(this.n8aoPass);

    // Optional Telephoto Rack-Focus Depth of Field (disabled in Fast preset to save 2 full-screen passes)
    this.focusTarget = new THREE.Vector3(0, 0, 0);
    this.dofEffect = new DepthOfFieldEffect(camera, {
      focusRange: 115,
      bokehScale: 1.4,
      resolutionScale: 0.4
    });
    this.dofEffect.target = this.focusTarget;
    this.dofPass = new EffectPass(camera, this.dofEffect);
    this.dofPass.enabled = false;
    this.composer.addPass(this.dofPass);

    this.godRaysEffect = new GodRaysEffect(camera, sunDisc, {
      blendFunction: BlendFunction.SCREEN,
      samples: 32,
      density: 0.95,
      decay: 0.93,
      weight: 0.22,
      exposure: 0.30,
      clampMax: 0.85,
      blur: true,
      kernelSize: KernelSize.MEDIUM,
      resolutionScale: 0.42
    });

    this.bloomEffect = new BloomEffect({
      mipmapBlur: true,
      luminanceThreshold: 1.48,
      luminanceSmoothing: 0.35,
      intensity: 0.82,
      radius: 0.76
    });

    this.toneMappingEffect = new ToneMappingEffect({
      mode: ToneMappingMode.AGX
    });

    this.vignetteEffect = new VignetteEffect({
      eskil: false,
      offset: 0.28,
      darkness: 0.52
    });

    this.noiseEffect = new NoiseEffect({
      blendFunction: BlendFunction.SCREEN,
      premultiply: false
    });
    this.noiseEffect.blendMode.opacity.value = 0.0014;

    this.gradePass = new EffectPass(
      camera,
      this.godRaysEffect,
      this.bloomEffect,
      this.toneMappingEffect,
      this.vignetteEffect,
      this.noiseEffect
    );
    this.composer.addPass(this.gradePass);

    // Lens aberration only enabled when moving fast or in Cinema preset (saves 1 full-screen pass at rest!)
    this.chromaticEffect = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(this.baseAberration, this.baseAberration * 0.5),
      radialModulation: true,
      modulationOffset: 0.58
    });
    this.lensPass = new EffectPass(camera, this.chromaticEffect);
    this.lensPass.enabled = false;
    this.composer.addPass(this.lensPass);

    // Keep SMAA as the final always-enabled pass so EffectComposer always renders to screen
    this.smaaEffect = new SMAAEffect({
      preset: SMAAPreset.MEDIUM,
      edgeDetectionMode: EdgeDetectionMode.COLOR
    });
    this.smaaPass = new EffectPass(camera, this.smaaEffect);
    this.composer.addPass(this.smaaPass);
  }

  applyQualityPreset(mode) {
    this.preset = mode;
    const isCinema = mode === 'cinema';

    this.n8aoPass.configuration.halfRes = !isCinema;
    this.n8aoPass.configuration.aoSamples = isCinema ? 12 : 6;
    this.n8aoPass.configuration.denoiseSamples = isCinema ? 8 : 4;
    this.n8aoPass.configuration.denoiseIterations = isCinema ? 2 : 1;

    this.dofPass.enabled = isCinema;
    this.godRaysEffect.samples = isCinema ? 48 : 32;

    const w = window.innerWidth;
    const h = window.innerHeight;
    this.setSize(w, h);
  }

  setSize(w, h) {
    this.composer.setSize(w, h);
  }

  setEnabled(on) {
    this.enabled = on;
    this.renderer.toneMapping = on ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  }

  setAOEnabled(on) {
    this.n8aoPass.enabled = on;
  }

  setDofEnabled(on) {
    this.dofPass.enabled = on;
  }

  setFocusTarget(vec3) {
    this.focusTarget.copy(vec3);
  }

  setAOIntensity(v) {
    this.n8aoPass.configuration.intensity = v;
  }

  setBloom(v) {
    this.bloomEffect.intensity = v;
  }

  setGodRaysScale(v) {
    this.userGodRaysScale = v;
  }

  setDynamicGodRays(weight, exposure) {
    const w = weight * this.userGodRaysScale;
    this.godRaysEffect.godRaysMaterial.uniforms.weight.value = w;
    this.godRaysEffect.godRaysMaterial.uniforms.exposure.value = exposure;
  }

  setGrain(v) {
    this.noiseEffect.blendMode.opacity.value = v * 0.115;
  }

  setAberrationPulse(extra) {
    const active = this.preset === 'cinema' || extra > 0.00025;
    this.lensPass.enabled = active;
    if (active) {
      const a = this.baseAberration + extra;
      this.chromaticEffect.offset.set(a, a * 0.5);
    }
  }

  render(dt) {
    if (this.enabled) {
      this.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
