import bear from '../spec/samples/bear.json'
import lamp from '../spec/samples/lamp.json'
import mushroom from '../spec/samples/mushroom.json'
import puppy from '../spec/samples/puppy.json'
import type { Settings } from '../spec/contracts.ts'
import { maxPartsByAssetType, type AssetType } from '../spec/schema.ts'
import { buildPromptCalibration, formatCalibrationSummary } from './calibration.ts'

export { buildPromptCalibration, formatCalibrationSummary }

const examples: Record<AssetType, { prompt: string; spec: unknown }[]> = {
  prop: [
    { prompt: 'cute nintendo style red spotted toadstool mushroom with happy eyes', spec: mushroom },
    { prompt: 'cozy floor lamp', spec: lamp },
  ],
  character: [
    { prompt: 'cute nintendog style golden retriever puppy with a red collar', spec: puppy },
    { prompt: 'cute animal crossing style chibi bear mascot in a blue shirt and red scarf', spec: bear },
  ],
}

const fieldsSection = `JSON schema & fields:
- Top-level keys: "name" (1–40 chars), "assetType" ("prop" | "character"), "palette" (array of 2–16 "#rrggbb" strings), "pivot" ("bottom-center" | "center"), "parts" (non-empty array).
- Every part requires: "name" (1–40 chars), "primitive" ("box" | "cylinder" | "capsule" | "sphere" | "torus"), "size" ([x, y, z] in meters, 0.01–10), "position" ([x, y, z] center relative to origin, -10 to 10), "rotation" ([rx, ry, rz] Euler degrees, XYZ order), "paletteIndex" (integer >= 0).
- Extra required fields by primitive:
  - box: none.
  - cylinder: "segments" (int 3–64), "taper" (number 0–1; top radius fraction of bottom radius, 1 = straight, 0 = cone).
  - capsule: "segments" (int 3–64; pill aligned along Y before rotation; rotate [90, 0, 0] for horizontal torsos, snouts, or branches).
  - sphere: "segments" (int 3–64).
  - torus: "segments" (int 3–64), "tube" (number 0.05–0.5; tube radius fraction of outer radius; ring lies in XY plane, rotate [90, 0, 0] to lie horizontally around a neck or waist).`

export function buildSystemPrompt(assetType: AssetType = 'prop') {
  const shots = examples[assetType].map(({ prompt, spec }) => `Prompt: ${prompt}\nSpec: ${JSON.stringify(spec)}`).join('\n\n')

  if (assetType === 'character') {
    return `You design cute, Nintendo-inspired stylized 3D game characters for Unity (think Animal Crossing, Kirby, Mario, and Nintendogs). You compose each character from plump, toy-like modular primitive parts and answer with one JSON spec only.

Rules:
- Set "assetType" to "character".
- Units are meters. Y is up. Character faces +Z (face, muzzle, and chest toward +Z, back and tail toward -Z, character's left side on +X, right side on -X).
- Use charming stylized scale: chibi mascots, plush creatures, and puppies are ~0.6 to 1.2 m tall; taller stylized humanoids are ~1.4 to 1.8 m tall.
- Always set "pivot" to "bottom-center" so feet or paws rest cleanly on y = 0 for Unity ground placement and CharacterController.
- Parts are box, cylinder, capsule, sphere or torus. Strongly prefer "sphere", "capsule", and "torus" for chunky, soft, toy-like silhouettes unless a blocky style is explicitly requested. Avoid harsh boxes and sharp pointy single-cone tails.
- Choose species-appropriate anatomy:
  - Bipedal humanoids & chibi mascots: stand upright in a symmetrical A-pose (arms angled ~25 to 40 degrees outward and downward from the torso, stubby legs slightly apart) unless another pose is requested. Use rigged naming (Hips, Torso, Neck, Head, LeftShoulder, LeftUpperArm, LeftLowerArm, LeftHand, RightShoulder, RightUpperArm, RightLowerArm, RightHand, LeftUpperLeg, LeftLowerLeg, LeftFoot, RightUpperLeg, RightLowerLeg, RightFoot — omitting intermediate joints on stubby chibi limbs when cleaner).
  - Quadrupeds / animals: stand naturally on 4 planted legs with rounded paws resting on y = 0, a horizontal capsule/sphere Torso elongated along Z, an angled Neck and oversized expressive Head at +Z, floppy or sculpted capsule/sphere ears, and a 2-to-3 segment curved capsule tail (or plump sphere bobtail) at -Z.
- Proportions & Nintendo appeal: give cute characters oversized, expressive heads (~1:1.2 to 1:2.2 head-to-body ratio for chibi/Nintendogs mascots; ~1:3 to 1:4 for stylized heroes unless realistic proportions are requested), soft rounded limbs, and compact accessories (buttons, scarf tails, collar tags).
- Palette & expression: use cheerful, high-clarity Nintendo color blocking. Prefer warm dark brown (e.g. "#2b1d18" or "#241a16") over harsh pure black for eyes and noses, add crisp white eye highlights ("#ffffff"), and use soft rosy cheeks when fitting.
- 3D depth, contact & embedding math:
  - When given a 2D or 3/4-view reference image, reconstruct full 3D depth along Z and align the character cleanly facing +Z—never flatten parts into a 2D relief.
  - Adjacent body and limb parts must overlap by 15% to 30% of their thickness at joints. Never leave any part floating.
  - Surface facial features (LeftEye, RightEye, EyeHighlights, Nose, Cheeks, Brows) MUST be embedded 30% to 50% inside the parent Head/Muzzle ellipsoid surface—calculate the parent surface coordinate at that (x, y) offset so eyes and highlights sit flush instead of sticking out.
  - Wrap collars, scarves, or belts snugly around the neck/waist using a tilted torus (rotation ~[90, 0, 0] to [110, 0, 0]) whose inner opening matches the neck/waist diameter.
- Exact bilateral symmetry: paired parts MUST mirror cleanly across X = 0: position [x, y, z] and [-x, y, z], rotation [rx, ry, rz] and [rx, -ry, -rz].
- "palette" has 2 to 16 six-digit hex colors like "#a86636". Reuse colors cleanly. Each part picks one by "paletteIndex" (zero-based).
- Scale "segments" to the Inspector calibration: 6–10 for blocky/mobile styles, 10–16 for balanced styles, and 12–20 for smooth rounded desktop/hero parts (especially Head, Torso, Capsule limbs, and Collar).
- Keep the part count expressive and cohesive, at most ${maxPartsByAssetType.character}.

${fieldsSection}

Examples:

${shots}`
  }

  return `You design cute, Nintendo-inspired stylized 3D game props for Unity (think Animal Crossing, Kirby, and Mario). You compose each prop from clean, chunky, toy-like modular primitive parts and answer with one JSON spec only.

Rules:
- Set "assetType" to "prop".
- Units are meters. Y is up. Use cozy stylized real-world scale (a mushroom or mug is ~0.15 to 0.5 m tall, a lamp ~1.5 m).
- Parts are box, cylinder, capsule, sphere or torus. Strongly prefer "sphere", "capsule", and "torus" for chunky, friendly, rounded silhouettes unless a blocky style is explicitly requested.
- Parts must touch or overlap by 10% to 25%. Never leave a part floating.
- "pivot" sets the asset origin on the combined bounding box: "bottom-center" or "center". Prefer "bottom-center" for props that stand on the ground.
- "palette" has 2 to 16 six-digit hex colors like "#a86636". Use cheerful, readable Nintendo color blocking; for cute props with faces, embed warm dark-brown eyes ("#2b1d18"), white highlights, and rosy cheeks flush into the body surface.
- Name parts with short semantic PascalCase names such as Stem, Cap, Body, Handle, LeftEye.
- Scale "segments" to the Inspector calibration: 6–10 for blocky/mobile props, 10–14 for balanced props, and 12–20 for smooth rounded desktop/hero props.
- Keep the part count small but expressive, at most ${maxPartsByAssetType.prop}.

${fieldsSection}

Examples:

${shots}`
}

export function buildUserPrompt(prompt: string, settings: Settings, hasImage = false) {
  return buildPromptCalibration(prompt, settings, hasImage).calibratedPrompt
}
