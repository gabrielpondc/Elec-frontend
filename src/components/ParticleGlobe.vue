<script setup>
import { onMounted, onUnmounted, ref } from 'vue'

const canvasRef = ref(null)

let renderer
let scene
let camera
let globeGroup
let sparkleGroup
let resizeObserver
let animationFrame = 0
let reduceMotion = false
let disposed = false
let THREE

onMounted(() => {
  reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  initGlobe()
})

onUnmounted(() => {
  disposed = true
  disposeGlobe()
})

async function initGlobe() {
  const canvas = canvasRef.value
  if (!canvas) return

  THREE = await import('three')
  if (disposed) return

  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100)
  camera.position.set(0, 0, 5.8)

  globeGroup = new THREE.Group()
  globeGroup.position.set(1.05, -0.04, 0)
  globeGroup.rotation.set(-0.12, -0.58, -0.16)
  scene.add(globeGroup)

  globeGroup.add(createParticleLayer({ count: 9000, radius: 1.75, landOnly: true }))
  globeGroup.add(createParticleLayer({ count: 2600, radius: 1.76, landOnly: false }))
  sparkleGroup = createSparkleGroup(22, 1.78)
  globeGroup.add(sparkleGroup)

  resizeRenderer()
  resizeObserver = new ResizeObserver(resizeRenderer)
  resizeObserver.observe(canvas.parentElement)
  animate()
}

function createParticleLayer({ count, radius, landOnly }) {
  const positions = []
  const colors = []
  let attempts = 0

  while (positions.length / 3 < count && attempts < count * 30) {
    attempts += 1
    const lon = Math.random() * 360 - 180
    const lat = Math.random() * 164 - 82
    const isLand = isRoughLand(lon, lat)

    if (landOnly && !isLand) continue
    if (!landOnly && isLand && Math.random() < 0.68) continue

    const jitter = (Math.random() - 0.5) * 0.018
    const point = latLonToVector(lon, lat, radius + jitter)
    const color = globeColor(lon, lat, isLand)
    positions.push(point.x, point.y, point.z)
    colors.push(color.r, color.g, color.b)
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))

  const material = new THREE.PointsMaterial({
    size: landOnly ? 0.019 : 0.011,
    transparent: true,
    opacity: landOnly ? 0.82 : 0.24,
    vertexColors: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })

  return new THREE.Points(geometry, material)
}

function createSparkleGroup(count, radius) {
  const group = new THREE.Group()
  const texture = createSparkleTexture()

  for (let index = 0; index < count; index += 1) {
    const position = randomLandPoint(radius)
    const material = new THREE.SpriteMaterial({
      map: texture,
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    })
    const sprite = new THREE.Sprite(material)
    sprite.position.copy(position)
    sprite.scale.setScalar(0.05)
    sprite.userData = {
      baseScale: 0.024 + Math.random() * 0.034,
      duration: 1.8 + Math.random() * 1.7,
      interval: 8 + Math.random() * 10,
      offset: Math.random() * 12,
      maxOpacity: 0.16 + Math.random() * 0.28,
    }
    group.add(sprite)
  }

  return group
}

function createSparkleTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 31)
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)')
  gradient.addColorStop(0.24, 'rgba(255, 255, 255, 0.9)')
  gradient.addColorStop(0.55, 'rgba(255, 255, 255, 0.34)')
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 64, 64)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function randomLandPoint(radius) {
  let lon = 0
  let lat = 0
  let attempts = 0

  do {
    attempts += 1
    lon = Math.random() * 360 - 180
    lat = Math.random() * 142 - 68
  } while (!isRoughLand(lon, lat) && attempts < 80)

  return latLonToVector(lon, lat, radius + Math.random() * 0.02)
}

function animate() {
  if (!renderer || !scene || !camera || !globeGroup) return

  if (!reduceMotion) {
    updateSparkles(performance.now() / 1000)
    globeGroup.rotation.y += 0.0008
    globeGroup.rotation.x = -0.12 + Math.sin(performance.now() * 0.0005) * 0.014
  }

  renderer.render(scene, camera)
  animationFrame = window.requestAnimationFrame(animate)
}

function updateSparkles(time) {
  sparkleGroup?.children.forEach((sprite) => {
    const { baseScale, duration, interval, offset, maxOpacity } = sprite.userData
    const cycle = (time + offset) % interval
    const pulse = cycle < duration ? Math.pow(Math.sin((cycle / duration) * Math.PI), 1.8) : 0
    sprite.material.opacity = pulse * maxOpacity
    sprite.scale.setScalar(baseScale * (0.82 + pulse * 1.35))
  })
}

function resizeRenderer() {
  if (!renderer || !camera || !canvasRef.value?.parentElement) return

  const { width, height } = canvasRef.value.parentElement.getBoundingClientRect()
  const nextWidth = Math.max(1, Math.floor(width))
  const nextHeight = Math.max(1, Math.floor(height))
  renderer.setSize(nextWidth, nextHeight, false)
  camera.aspect = nextWidth / nextHeight
  camera.updateProjectionMatrix()
}

function disposeGlobe() {
  if (animationFrame) window.cancelAnimationFrame(animationFrame)
  resizeObserver?.disconnect()

  scene?.traverse((object) => {
    object.geometry?.dispose?.()
    if (Array.isArray(object.material)) {
      object.material.forEach((material) => {
        material.map?.dispose?.()
        material.dispose?.()
      })
    } else {
      object.material?.map?.dispose?.()
      object.material?.dispose?.()
    }
  })

  renderer?.dispose?.()
  renderer = null
  scene = null
  camera = null
  globeGroup = null
  sparkleGroup = null
}

function latLonToVector(lon, lat, radius) {
  const phi = degToRad(90 - lat)
  const theta = degToRad(lon + 180)
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  )
}

function globeColor(lon, lat, isLand) {
  const stops = [
    new THREE.Color('#fc4c02'),
    new THREE.Color('#ef2cc1'),
    new THREE.Color('#bdbbff'),
  ]
  const t = Math.min(0.999, Math.max(0, (lon + 180) / 360 + lat * 0.0014))
  const index = Math.floor(t * (stops.length - 1))
  const localT = t * (stops.length - 1) - index
  const color = stops[index].clone().lerp(stops[index + 1], localT)

  if (!isLand) color.lerp(new THREE.Color('#c8f6f9'), 0.38)
  return color
}

function isRoughLand(lon, lat) {
  return (
    ellipse(lon, lat, -104, 44, 52, 26, -20) ||
    ellipse(lon, lat, -88, 18, 24, 18, -28) ||
    ellipse(lon, lat, -61, -17, 24, 48, -13) ||
    ellipse(lon, lat, 9, 48, 26, 14, 2) ||
    ellipse(lon, lat, 22, 2, 34, 45, -9) ||
    ellipse(lon, lat, 78, 42, 72, 25, 0) ||
    ellipse(lon, lat, 106, 12, 32, 22, -12) ||
    ellipse(lon, lat, 136, -25, 25, 14, 6) ||
    lat < -64
  )
}

function ellipse(lon, lat, cx, cy, rx, ry, rotateDeg = 0) {
  const angle = degToRad(rotateDeg)
  const dx = normalizeLon(lon - cx)
  const dy = lat - cy
  const x = dx * Math.cos(angle) - dy * Math.sin(angle)
  const y = dx * Math.sin(angle) + dy * Math.cos(angle)
  return (x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1
}

function normalizeLon(value) {
  if (value > 180) return value - 360
  if (value < -180) return value + 360
  return value
}

function degToRad(value) {
  return (value * Math.PI) / 180
}
</script>

<template>
  <div class="particle-globe-background" aria-hidden="true">
    <canvas ref="canvasRef" class="particle-canvas"></canvas>
    <div class="globe-fade"></div>
  </div>
</template>

<style scoped>
.particle-globe-background {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  overflow: hidden;
}

.particle-canvas,
.globe-fade {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.particle-canvas {
  z-index: 1;
}

.globe-fade {
  z-index: 2;
  background:
    radial-gradient(circle at 72% 44%, transparent 0%, transparent 34%, rgba(1, 1, 32, 0.16) 58%, rgba(1, 1, 32, 0.62) 82%),
    linear-gradient(90deg, rgba(1, 1, 32, 0.82) 0%, rgba(1, 1, 32, 0.16) 42%, rgba(1, 1, 32, 0.7) 100%),
    linear-gradient(180deg, rgba(1, 1, 32, 0.42) 0%, transparent 40%, rgba(1, 1, 32, 0.78) 100%);
}
</style>
