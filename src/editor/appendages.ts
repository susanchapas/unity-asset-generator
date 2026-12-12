import type { AssetSpec, Part } from '../spec/schema'

export type AppendageGroup = { name: string; partIndices: number[] }

/** Infers the logical appendage or structural group name for a part. */
export function inferAppendage(part: Part, spec: AssetSpec): string {
  const explicit = part.appendage?.trim()
  if (explicit) return explicit

  const name = part.name.trim()
  if (spec.assetType === 'character') {
    if (/^(front|fore)left/i.test(name)) return 'FrontLeftLeg'
    if (/^(front|fore)right/i.test(name)) return 'FrontRightLeg'
    if (/^(back|rear|hind)left/i.test(name)) return 'BackLeftLeg'
    if (/^(back|rear|hind)right/i.test(name)) return 'BackRightLeg'

    if (/(scarf|collar|belt|cape|cloak|backpack|pack|shirt|vest|jacket|armor|belly|chest|torso|body|hips|pelvis|waist|abdomen|neck|shell)/i.test(name)) {
      return 'Torso'
    }
    if (/tail/i.test(name)) return 'Tail'

    if (/^left.*wing/i.test(name)) return 'LeftWing'
    if (/^right.*wing/i.test(name)) return 'RightWing'
    if (/wing/i.test(name)) return 'Wings'

    if (/^left.*(shoulder|arm|elbow|wrist|hand|fist|finger|thumb|glove|sleeve|gauntlet|claw)/i.test(name)) return 'LeftArm'
    if (/^right.*(shoulder|arm|elbow|wrist|hand|fist|finger|thumb|glove|sleeve|gauntlet|claw)/i.test(name)) return 'RightArm'

    if (/^left.*(leg|thigh|knee|shin|calf|ankle|foot|feet|paw|boot|shoe|hoof|toe)/i.test(name)) return 'LeftLeg'
    if (/^right.*(leg|thigh|knee|shin|calf|ankle|foot|feet|paw|boot|shoe|hoof|toe)/i.test(name)) return 'RightLeg'

    if (/(head|face|eye|brow|ear|nose|snout|muzzle|mouth|tongue|cheek|chin|jaw|hair|hat|helm|visor|plume|crown|horn|antler|antenna|beak|whisker|mask|goggle|glass)/i.test(name)) {
      return 'Head'
    }
    return name
  }

  if (/(eye|brow|cheek|nose|mouth|muzzle|tongue)/i.test(name)) return 'Face'

  let parentMatch = ''
  for (const other of spec.parts) {
    const candidate = other.name.trim()
    if (
      candidate.length > parentMatch.length &&
      candidate !== name &&
      name.startsWith(candidate) &&
      /^[A-Z0-9]/.test(name.slice(candidate.length))
    ) {
      parentMatch = candidate
    }
  }
  if (parentMatch) return parentMatch

  const stripped = name.replace(/(Top|Bottom|Front|Back|Left|Right|Low|Mid|High|Base|Tip|Inner|Outer|\d+)+$/, '')
  if (stripped) return stripped

  return name
}

/** Groups part indices by appendage name in first-seen order. */
export function getAppendageGroups(spec: AssetSpec): AppendageGroup[] {
  const groups: AppendageGroup[] = []
  const byName = new Map<string, AppendageGroup>()
  spec.parts.forEach((part, index) => {
    const name = inferAppendage(part, spec)
    let group = byName.get(name)
    if (!group) {
      group = { name, partIndices: [] }
      byName.set(name, group)
      groups.push(group)
    }
    group.partIndices.push(index)
  })
  return groups
}
