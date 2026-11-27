# clay-mode in other engines

`clay.js` is three.js only. For other engines, don't rewrite the user's code. Give them this recipe, adapted to their project (name their actual materials, animators and effect prefabs). Every engine needs the same seven parts:

1. **Plasticine material**: roughness ~0.55, metalness 0, a little sheen or rim, saturated albedo colours.
2. **Wrap lighting**: diffuse = `saturate((N·L + w) / (1 + w))` with w ≈ 0.5, and shadows eased out near the terminator.
3. **Lumpy surfaces**: rounded edges (bevel or subdivide and smooth the meshes) plus low-frequency vertex noise (amplitude ~3 cm at 1 unit = 1 m, frequency ~1.3 per metre).
4. **Fingerprints**: a procedural height of concentric, noise-warped rings (8 ridges, radius 0.2–0.35 m), placed one per 0.9 m cell with a 50% chance, projected triplanar and turned into normal detail.
5. **Stop-motion**: visual poses update 12 times a second while gameplay runs every frame. The camera stays smooth.
6. **Boil**: on each 12 fps step, offset the noise seed by a small random amount (±0.17 in noise space).
7. **Tabletop light**: a warm key (#ffd2a0) with soft shadows, a cool fill (#8fb1ff, about 30% of the key) and a light sky/ground bounce. Effects become clay blobs that pop in, squash and shrink, never glow or fade.

## Unity (URP or HDRP)

- **Material:** a Shader Graph Lit material, Smoothness 0.45, Metallic 0. For sheen, add a Fresnel node (power 4) times a light tint into Emission at about 0.1.
- **Wrap lighting:** use a Custom Function node that fetches the main light (`GetMainLight`) and computes the wrap term above, fed into a Unlit graph with your own lighting. Or keep Lit and raise Ambient/Indirect with a warm/cool gradient environment.
- **Lumps:** in the graph's Vertex stage, add `Gradient Noise(PositionOS * 1.3 + _BoilOffset) * 0.03` along the Normal. Bevel hard-edged meshes in the DCC tool, or use ProBuilder's bevel.
- **Fingerprints:** a Custom Function with the ring formula on triplanar UVs (`Triplanar` node in Normal mode, or three planes blended by `pow(abs(normalWS), 4)`), output through `Normal From Height`.
- **Stop-motion:** set every Animator's `updateMode` to Normal, but drive it manually: `animator.enabled = false`, and in `Update` accumulate time, calling `animator.Update(accumulated)` only when it passes 1/12 s. Do the same for transforms you want stepped, by moving a visual child while the physics root stays smooth.
- **Boil:** a global shader property `_BoilOffset` set from a script on every step (`Shader.SetGlobalVector`).
- **VFX:** replace particle materials with lit mesh particles (Render Mode: Mesh, a sphere) using the clay material, size over lifetime as pop → squash → shrink, and Texture Sheet off.

## Godot 4

- **Material:** a `ShaderMaterial` (spatial) with `roughness = 0.55`. In `light()`, write `DIFFUSE_LIGHT += clamp((dot(NORMAL, LIGHT) + 0.5) / 1.5, 0.0, 1.0) * ATTENUATION * LIGHT_COLOR / PI;` (wrap lighting), plus `SPECULAR_LIGHT` as normal.
- **Lumps:** in `vertex()`, use `VERTEX += NORMAL * (noise3(VERTEX * 1.3 + boil) - 0.5) * 0.06;` with a small value-noise function or a `NoiseTexture3D`.
- **Fingerprints:** in `fragment()`, compute the triplanar ring height and set `NORMAL_MAP`, or perturb `NORMAL` with `dFdx`/`dFdy` of the height.
- **Stop-motion:** set `AnimationPlayer.callback_mode_process = ANIMATION_CALLBACK_MODE_PROCESS_MANUAL` and call `advance(step)` from `_process` only when 1/12 s has gone by. For `AnimationTree`, use `advance()` the same way.
- **Boil:** `RenderingServer.global_shader_parameter_set("boil", Vector3(...))` on each step.
- **Light:** a `DirectionalLight3D` with Color #ffd2a0, Shadow Blur 2, plus a second directional at 0.3 energy in #8fb1ff with shadows off. The environment ambient comes from the sky at 0.6.
- **VFX:** `GPUParticles3D` with a `SphereMesh` draw pass, the clay material, and a scale curve that overshoots, then shrinks to 0.

## Unreal Engine 5

- **Material:** Default Lit, Roughness 0.55, Metallic 0. The Subsurface Profile shading model with a short, warm scatter radius is a cheap, convincing wrap.
- **Lumps:** World Position Offset of `Noise(LocalPosition * 0.013 + BoilOffset) * 3` (cm) along VertexNormalWS. Enable Nanite tessellation or use subdivided meshes.
- **Fingerprints:** a Custom HLSL node (or Material Function) with the ring height on WorldAlignedTexture-style triplanar coordinates, then PerturbNormalHQ / Normal From Heightmap.
- **Stop-motion:** in the Animation Blueprint, use Update Rate Optimizations or a custom `Tick` that calls `TickAnimation` only every 1/12 s, or put character meshes on a 12 fps tick interval (`PrimaryComponentTick.TickInterval = 1/12`) while movement stays on the actor.
- **Boil:** a Material Parameter Collection scalar/vector set from a Blueprint timer every 1/12 s.
- **Light:** a Directional Light (warm, Source Angle 3 for soft shadows) plus a Sky Light tinted cool. Turn off auto exposure.
- **VFX:** Niagara mesh renderer with sphere meshes and the clay material, plus scale curves (pop, squash, shrink). No additive sprites.

## Babylon.js

- **Material:** `PBRMaterial` with roughness 0.55 and metallic 0. `sheen.isEnabled = true` with intensity 0.25.
- **Lumps, prints, wrap:** `PBRCustomMaterial` (materials library) with `Vertex_Before_PositionUpdated` for the noise, `Fragment_Custom_Normal` (or `Fragment_Before_Lights`) for the print bump, and a wrap tweak in `Fragment_Before_FragColor`.
- **Stop-motion:** stepped `scene.onBeforeAnimationsObservable`. Set `scene.animationTimeScale = 0` and advance animatables manually every 1/12 s, or use `animationGroup.goToFrame()` on steps.
- **Light:** a `DirectionalLight` with a `ShadowGenerator` (`useContactHardeningShadow`), plus a `HemisphericLight` with a cool diffuse and warm `groundColor`.

## PlayCanvas

- **Material:** a `StandardMaterial` with gloss 0.45 and sheen enabled. Use `chunks` overrides (`material.chunks.transformVS` for lumps, `normalMapPS` for prints, `lightDiffuseLambertPS` for wrap).
- **Stop-motion:** the `anim` component with `speed = 0`, plus a script that calls `entity.anim.baseLayer.activeStateCurrentTime += step` every 1/12 s.

## 2D engines (Phaser, PixiJS, Godot 2D, Unity 2D)

There are no meshes to sculpt, so fake it in 2D:

- Give every sprite a clay pass: a fragment filter that adds a soft inner shadow, a top-left highlight and a tileable procedural fingerprint height (as above, in screen space, anchored to the sprite) for normal-mapped lighting.
- Step sprite animation and tweens to 12 fps (in Phaser, use `this.anims.globalTimeScale` plus a stepped timer, or set frame rates to 12 and snap tweens with `Math.floor(t * 12) / 12`).
- Boil: a displacement filter with a tiny noise offset that changes on each step.
- Effects: swap particle textures for clay-blob sprites with scale curves (pop, squash, shrink), never additive.
