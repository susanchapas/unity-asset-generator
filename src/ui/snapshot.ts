import {
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  Sphere,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import type { ReferenceImage } from '../spec/contracts'

const viewDirs: [number, number, number][] = [
  [0, 0.15, 1],
  [0.7, 0.45, 0.85],
  [1, 0.15, 0],
]

export function captureThreeViewSnapshot(object: Object3D): ReferenceImage {
  const width = 768
  const tile = 256
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  try {
    renderer.setPixelRatio(1)
    renderer.setSize(width, tile, false)
    renderer.outputColorSpace = SRGBColorSpace
    renderer.setScissorTest(true)

    const scene = new Scene()
    scene.background = new Color('#e8e4dc')
    scene.add(new HemisphereLight('#fff6e5', '#7f9888', 1.15))

    const key = new DirectionalLight('#fff7eb', 2.0)
    key.position.set(4, 6, 5)
    scene.add(key)

    const rim = new DirectionalLight('#ffd9b8', 0.85)
    rim.position.set(-4, 3, -5)
    scene.add(rim)

    const clone = object.clone()
    clone.updateMatrixWorld(true)
    scene.add(clone)

    const sphere = new Box3().setFromObject(clone).getBoundingSphere(new Sphere())
    const radius = Math.max(sphere.radius, 0.1)
    const camera = new PerspectiveCamera(35, 1, 0.01, 1000)
    const distance = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.2
    camera.near = Math.max(distance / 100, 0.01)
    camera.far = distance * 100
    camera.updateProjectionMatrix()

    const dir = new Vector3()
    viewDirs.forEach(([x, y, z], index) => {
      const vx = index * tile
      dir.set(x, y, z).normalize()
      camera.position.copy(sphere.center).addScaledVector(dir, distance)
      camera.lookAt(sphere.center)
      renderer.setViewport(vx, 0, tile, tile)
      renderer.setScissor(vx, 0, tile, tile)
      renderer.clear()
      renderer.render(scene, camera)
    })

    return {
      mimeType: 'image/jpeg',
      data: renderer.domElement.toDataURL('image/jpeg', 0.85).split(',')[1],
    }
  } finally {
    renderer.dispose()
  }
}
