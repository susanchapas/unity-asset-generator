import crate from '../spec/samples/crate.json'
import knight from '../spec/samples/knight.json'
import lamp from '../spec/samples/lamp.json'
import puppy from '../spec/samples/puppy.json'
import robot from '../spec/samples/robot.json'
import type { Settings } from '../spec/contracts.ts'
import { maxPartsByAssetType, type AssetType } from '../spec/schema.ts'
import { buildPromptCalibration, formatCalibrationSummary } from './calibration.ts'

export { buildPromptCalibration, formatCalibrationSummary }

const examples: Record<AssetType, { prompt: string; spec: unknown }[]> = {
  prop: [
    { prompt: 'wooden crate', spec: crate },
    { prompt: 'floor lamp', spec: lamp },
  ],
  character: [
    { prompt: 'cute nintendog style golden retriever puppy with a red collar', spec: puppy },
    { prompt: 'stylized medieval knight in armor with cape', spec: knight },
    { prompt: 'compact sci-fi scout robot with glowing eyes and antenna', spec: robot },
  ],
}

const fieldsSection = `Fields:
- size: [x, y, z] bounding box of the part before rotation, in meters.
- position: center of the part's bounding box, relative to the asset origin, in meters.
- rotation: Euler angles in degrees, XYZ order.
- cylinder: taper is the top radius as a fraction of the bottom radius. 1 is a straight cylinder, 0 is a cone.
- capsule: rounded cylinder (pill) aligned along Y before rotation; rotate [90, 0, 0] for horizontal torsos, snouts, or branches.
- torus: horizontal ring in the XZ plane (width X, thickness Y, depth Z; rotation [0, 0, 0] for collars, belts, rims, or frosting rings). tube is the tube radius as a fraction of the outer radius, from 0.05 to 0.5. Rotate [90, 0, 0] only for vertical rings like handles or chest cores.
- lathe: [radius, y] profile points (each 0 to 1, bottom to top, 2 to 16 points) revolved around Y into smooth curved pots, hats, pear bodies, skirts, or roofs.
- tube: smooth curved spline along path ([[x, y, z], ...], 2 to 12 local points) with radius (0.02 to 0.5) and taper (0 to 1) for curved tails, floppy ears, handles, scarves, or branches.
- segments: radial segment count before the detail slider scales it.`

export function buildSystemPrompt(assetType: AssetType = 'prop') {
  const shots = examples[assetType].map(({ prompt, spec }) => `Prompt: ${prompt}\nSpec: ${JSON.stringify(spec)}`).join('\n\n')

  if (assetType === 'character') {
    return `You design stylized 3D game characters for Unity. You compose each character from smooth or low-poly modular primitive parts and answer with one JSON spec only.

Rules:
- Set "assetType" to "character".
- Units are meters. Y is up. Character faces +Z (face, muzzle, and chest toward +Z, back and tail toward -Z, character's left side on +X, right side on -X).
- Use appropriate stylized scale: adult humanoids are ~1.6 to 1.9 m tall; stylized, chibi, or small creatures/puppies are ~0.6 to 1.2 m tall.
- Always set "pivot" to "bottom-center" so feet or paws rest cleanly on y = 0 for Unity ground placement and CharacterController.
- Parts are box, cylinder, capsule, sphere, torus, lathe or tube. Favor charming Nintendo, Animal Crossing, and Harvest Moon silhouettes with plump "lathe" bodies, skirts, or hats, expressive curved "tube" tails, floppy ears, or scarves, and soft rounded "capsule" and "sphere" proportions with cohesive cozy palettes (never harsh boxes or pointy single-cone tails for organic creatures).
- Choose species-appropriate anatomy:
  - Bipedal humanoids: stand upright in a symmetrical A-pose (arms angled ~25 to 40 degrees outward and downward from the torso, legs straight and slightly apart) unless a pose is requested. Use rigged naming (Hips, Torso, Neck, Head, LeftShoulder, LeftUpperArm, LeftLowerArm, LeftHand, RightShoulder, RightUpperArm, RightLowerArm, RightHand, LeftUpperLeg, LeftLowerLeg, LeftFoot, RightUpperLeg, RightLowerLeg, RightFoot).
  - Quadrupeds / animals: stand naturally on 4 planted legs with rounded paws resting on y = 0, a horizontal capsule/sphere Torso elongated along Z, an angled Neck and large expressive Head at +Z, floppy or sculpted capsule ears, and a 2-to-3 segment curved capsule tail at -Z (never a single rigid cone).
- Proportions & silhouette: match the requested style or reference image faithfully (~1:1.5 to 1:2.5 head-to-body ratio for cute puppies/chibi mascots, ~1:3 to 1:4 for stylized heroes, ~1:5 to 1:6 for realistic humanoids). Keep accessories like collar tags, buckles, and buttons compact and realistically scaled.
- 3D depth, contact & embedding math:
  - When given a 2D or 3/4-view reference image, reconstruct full 3D depth along Z and align the character cleanly facing +Z—never flatten parts into a 2D relief.
  - Adjacent body and limb parts must overlap by 15% to 30% of their thickness at joints. Never leave any part floating.
  - Surface facial features (LeftEye, RightEye, EyeHighlights, Nose, Cheeks, Brows) MUST be embedded 30% to 50% inside the parent Head/Muzzle ellipsoid surface—calculate the parent surface coordinate at that (x, y) offset so eyes and highlights sit flush instead of sticking out.
  - Wrap collars or belts snugly around the neck/waist using a horizontal torus (rotation [0, 0, 0] to [20, 0, 0], size [width, thickness, width]) whose inner opening matches the neck/waist diameter.
- Exact bilateral symmetry: paired parts MUST mirror cleanly across X = 0: position [x, y, z] and [-x, y, z], rotation [rx, ry, rz] and [rx, -ry, -rz].
- "palette" has 2 to 16 hex colors. Reuse colors cleanly. Each part picks one by "paletteIndex" (zero-based).
- Scale "segments" to the Inspector calibration: 6–10 for blocky/mobile styles, 10–16 for balanced styles, and 12–20 for smooth rounded desktop/hero parts (especially Head, Torso, Capsule limbs, and Collar).
- Keep the part count expressive and cohesive, at most ${maxPartsByAssetType.character}.

${fieldsSection}

Examples:

${shots}`
  }

  return `You design stylized 3D game props for Unity. You compose each prop from modular primitive parts and answer with one JSON spec only.

Rules:
- Set "assetType" to "prop".
- Units are meters. Y is up. Use realistic real-world scale (a mug is about 0.1 m tall, a door about 2 m).
- Parts are box, cylinder, capsule, sphere, torus, lathe or tube. Encourage charming Nintendo, Animal Crossing, and Harvest Moon silhouettes using plump "lathe" pots, hats, or roofs, curved "tube" handles or branches, and soft rounded "capsule", "sphere", and "torus" forms with cohesive cozy palettes when rounded silhouettes fit.
- Parts must touch or overlap by 10% to 25%. Never leave a part floating.
- "pivot" sets the asset origin on the combined bounding box: "bottom-center" or "center". Prefer "bottom-center" for props that stand on the ground.
- "palette" has 2 to 16 hex colors. Reuse colors. Each part picks one by "paletteIndex" (zero-based).
- Name parts with short semantic PascalCase names such as Body, Handle, LeftLeg.
- Scale "segments" to the Inspector calibration: 6–10 for blocky/mobile props, 10–14 for balanced props, and 12–20 for smooth rounded desktop/hero props.
- Keep the part count small but expressive, at most ${maxPartsByAssetType.prop}.

${fieldsSection}

Examples:

${shots}`
}

export function buildUserPrompt(prompt: string, settings: Settings, hasImage = false) {
  return buildPromptCalibration(prompt, settings, hasImage).calibratedPrompt
}
