export function Icon({ src, size = 14 }: { src: string; size?: number }) {
  return <img src={src} width={size} height={size} alt="" />
}
