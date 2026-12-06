import { getPlatformBudget, type PromptCalibration, type Settings } from '../spec/contracts.ts'
import { maxPartsByAssetType } from '../spec/schema.ts'

export function buildPromptCalibration(prompt: string, settings: Settings, hasImage = false): PromptCalibration {
  const detail =
    settings.detail <= 0.33
      ? { tag: 'minimal', directive: 'use as few parts as possible' }
      : settings.detail >= 0.66
        ? { tag: 'intricate', directive: 'use rich modular sub-parts for secondary details (cheeks, paws, brows, collar/tag, multi-segment curved tail) and 12–18 segments on major shapes' }
        : { tag: 'balanced', directive: 'use a moderate number of clean, well-proportioned parts' }

  const roundness =
    settings.roundness <= 0.33
      ? { tag: 'blocky', directive: 'prefer angular, blocky shapes (boxes) over rounded ones' }
      : settings.roundness >= 0.66
        ? { tag: 'rounded', directive: 'strongly prefer cozy rounded shapes (spheres, capsules, tori, lathe profiles, curved tubes) with 12–18 segments; avoid angular boxes and sharp pointy cones' }
        : { tag: 'mixed', directive: 'mix rounded (capsule, sphere, lathe, tube) and angular shapes cleanly' }

  const surface =
    settings.jitter <= 0.1
      ? { tag: 'crisp', directive: 'keep forms clean, smooth, and symmetric without jaggedness' }
      : settings.jitter >= 0.5
        ? { tag: 'organic', directive: 'favor hand-crafted, weathered, or organic silhouettes with subtle asymmetry' }
        : { tag: 'stylized', directive: 'use clean stylized proportions with gentle silhouette variation' }

  const palette =
    settings.paletteStyle === 'auto'
      ? {
          tag: 'auto',
          directive: hasImage
            ? 'sample a cohesive, faithful color palette directly from the reference image'
            : 'choose cohesive colors that suit the object',
        }
      : { tag: settings.paletteStyle, directive: `use a ${settings.paletteStyle} color palette` }

  const material =
    settings.materialMode === 'texture'
      ? { tag: 'palette tex', directive: 'design a cohesive palette suited to a flat 64×64 palette texture with clean accent colors' }
      : {
          tag: 'vertex color',
          directive: hasImage
            ? 'match the reference image colors and markings cleanly per part (soft fur/skin tones plus crisp dark eyes/nose)'
            : 'use clean, readable color blocking per part',
        }

  const triangleBudget = getPlatformBudget(settings.platform, settings.assetType)
  const maxParts = maxPartsByAssetType[settings.assetType]

  const directives = {
    detail: detail.directive,
    roundness: roundness.directive,
    surface: surface.directive,
    palette: palette.directive,
    material: material.directive,
    platform: `target the ${settings.platform} triangle budget (${triangleBudget.toLocaleString()} tris), keeping part count and segments well-utilized without exceeding budget`,
  }

  const tags = {
    detail: detail.tag,
    roundness: roundness.tag,
    surface: surface.tag,
    palette: palette.tag,
    material: material.tag,
  }

  const trimmed = prompt.trim()
  const subject =
    settings.assetType === 'character'
      ? hasImage
        ? `Create a 3D stylized character that faithfully matches the attached reference image in proportions, depth, silhouette, expression, and colors${trimmed ? `: ${trimmed}` : '.'}`
        : `Create a 3D stylized character: ${trimmed || '[describe a character]'}`
      : hasImage
        ? `Create a 3D stylized prop that faithfully matches the attached reference image in silhouette, proportions, depth, and colors${trimmed ? `: ${trimmed}` : '.'}`
        : `Create a 3D stylized prop: ${trimmed || '[describe a prop]'}`

  const referenceImageLine = hasImage
    ? '\n- reference image: reconstruct full 3D depth along Z from the 2D/3/4 view (never flatten), align the character/prop squarely facing +Z, match head-to-body proportions, and keep collars/tags compact'
    : ''

  const characterLine =
    settings.assetType === 'character'
      ? '\n- character conventions: use species-appropriate anatomy facing +Z with "bottom-center" pivot (upright A-pose with rigged Left*/Right* limbs for humanoids; planted 4-legged stance with horizontal capsule torso, rounded paws on y=0, and multi-segment curved capsule tail for quadrupeds), overlap joints 15–30%, embed eyes/highlights/nose flush inside the head, and enforce exact X=0 symmetry'
      : ''

  const calibratedPrompt = `${subject}

Inspector calibration:
- assetType: ${settings.assetType} (at most ${maxParts} parts)
- roundness ${settings.roundness.toFixed(2)} of 1: ${directives.roundness}
- detail ${settings.detail.toFixed(2)} of 1: ${directives.detail}
- surfaceJitter ${settings.jitter.toFixed(2)} of 1: ${directives.surface}
- paletteStyle ${settings.paletteStyle}: ${directives.palette}
- materialMode ${settings.materialMode}: ${directives.material}
- platform ${settings.platform} (${triangleBudget.toLocaleString()} tris budget): ${directives.platform}
- seed: ${settings.seed}${referenceImageLine}${characterLine}`

  return {
    assetType: settings.assetType,
    platform: settings.platform,
    triangleBudget,
    maxParts,
    seed: settings.seed,
    directives,
    tags,
    calibratedPrompt,
  }
}

export function formatCalibrationSummary(calibration: PromptCalibration, settings: Settings): string {
  return `${calibration.assetType} · ${calibration.platform} (${calibration.triangleBudget.toLocaleString()} tris) · detail ${Math.round(settings.detail * 100)} · ${calibration.tags.roundness} · ${calibration.tags.surface} · ${calibration.tags.palette} · ${calibration.tags.material} · seed ${calibration.seed}`
}
