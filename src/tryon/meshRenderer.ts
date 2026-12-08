import * as THREE from "three";
import { fabricRegion, fabricVertexWeights, fitMesh, type FabricRegion } from "./meshFit";
import { applyNeckOpening, necklineY } from "./neck";
import { DEFAULT_FIT, type BodyFrame, type FitSettings, type GarmentProfile } from "./schema";

type Panel = {
  region: FabricRegion; geometry: THREE.PlaneGeometry; material: THREE.MeshStandardMaterial;
  regions: THREE.MeshBasicMaterial; mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.Material>;
  alpha: THREE.DataTexture | null; target: Float32Array | null; current: Float32Array | null; active: boolean; dirty: boolean;
};
export class GarmentMeshRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -10, 10);
  private panels: Panel[] = [];
  private colorTexture: THREE.DataTexture | null = null;
  private regionTexture: THREE.DataTexture | null = null;
  private regionCanvas = document.createElement("canvas");
  private profile: GarmentProfile | null = null;
  private parts?: Uint8ClampedArray;
  private vertexPanels: ReturnType<typeof fabricVertexWeights> | null = null;
  private body: BodyFrame | null = null;
  private settings = DEFAULT_FIT;
  private expiresAt = 0;
  private lastTick = 0;
  private aspect = 1;
  smoothingMs = 0;
  constructor(mount: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0, 0);
    this.canvas = this.renderer.domElement;
    Object.assign(this.canvas.style, { width: "100%", height: "100%", display: "block" }); mount.appendChild(this.canvas);
    for (const region of ["body", "sleeveLeft", "sleeveRight", "collar"] as const) {
      const geometry = new THREE.PlaneGeometry(1, 1, 80, 96);
      const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.04, alphaToCoverage: true,
        depthTest: true, depthWrite: true, roughness: 1, metalness: 0, toneMapped: false });
      const regions = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, alphaTest: 0.04, toneMapped: false });
      const mesh: Panel["mesh"] = new THREE.Mesh(geometry, material); mesh.frustumCulled = false; mesh.visible = false;
      this.scene.add(mesh); this.panels.push({ region, geometry, material, regions, mesh, alpha: null, target: null, current: null, active: region === "body", dirty: false });
    }
    this.scene.add(new THREE.AmbientLight(0xffffff, 2.9));
    const light = new THREE.DirectionalLight(0xffffff, 0.65); light.position.set(-0.4, 1, 3); this.scene.add(light);
    this.camera.position.z = 2; this.resize(640, 480);
  }
  resize(width: number, height: number) {
    this.aspect = height / width; this.camera.top = this.aspect / 2; this.camera.bottom = -this.aspect / 2; this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1, 4096 / Math.max(width, height)));
    this.renderer.setSize(width, height, false); this.panels.forEach((panel) => { panel.dirty = true; });
  }
  setGarment(profile: GarmentProfile, rgba: Uint8ClampedArray, parts?: Uint8ClampedArray, textureSize = profile.image) {
    this.colorTexture?.dispose(); this.regionTexture?.dispose();
    const color = applyNeckOpening(rgba, textureSize.width, textureSize.height, profile.neckline);
    const texture = new THREE.DataTexture(color, textureSize.width, textureSize.height, THREE.RGBAFormat);
    texture.flipY = true; texture.colorSpace = THREE.SRGBColorSpace; texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy()); texture.needsUpdate = true;
    this.colorTexture = texture;
    const { width, height } = profile.image;
    const data = parts ? applyNeckOpening(parts, width, height, profile.neckline).slice() : new Uint8ClampedArray(width * height * 4);
    if (!parts) for (let i = 0; i < width * height; i++) data.set([0, 255, 0, 255], i * 4);
    const neck = profile.neckline;
    if (neck) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, nx = x / width, ny = y / height, span = neck.right.x - neck.left.x;
      if (data[i + 3] && nx >= neck.left.x - span * 0.2 && nx <= neck.right.x + span * 0.2 &&
          Math.abs(ny - necklineY(neck, Math.min(neck.right.x, Math.max(neck.left.x, nx)))) * height < span * width * 0.3) {
        data[i] = 0; data[i + 1] = 0; data[i + 2] = 255;
      }
    }
    const regionTexture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
    regionTexture.flipY = true; regionTexture.minFilter = THREE.NearestFilter; regionTexture.magFilter = THREE.NearestFilter; regionTexture.needsUpdate = true;
    this.regionTexture = regionTexture;
    for (const panel of this.panels) {
      panel.alpha?.dispose();
      const alpha = new Uint8Array(width * height * 4); let count = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const selected = fabricRegion(profile, parts, (x + 0.5) / width, (y + 0.5) / height) === panel.region;
        if (selected) { alpha[i] = alpha[i + 1] = alpha[i + 2] = 255; if (data[i + 3]) count++; }
        alpha[i + 3] = 255;
      }
      panel.alpha = new THREE.DataTexture(alpha, width, height, THREE.RGBAFormat);
      panel.alpha.flipY = true; panel.alpha.minFilter = THREE.NearestFilter; panel.alpha.magFilter = THREE.NearestFilter; panel.alpha.needsUpdate = true;
      panel.material.map = texture; panel.material.alphaMap = panel.alpha; panel.material.needsUpdate = true;
      panel.regions.map = regionTexture; panel.regions.alphaMap = panel.alpha; panel.regions.needsUpdate = true;
      panel.active = panel.region === "body" || count > 0; panel.target = null; panel.current = null; panel.mesh.visible = false;
    }
    this.profile = profile; this.parts = parts;
    this.vertexPanels = fabricVertexWeights(profile, parts, this.panels[0].geometry.attributes.uv.array);
    if (this.body) this.setBody(this.body, this.settings, this.expiresAt);
  }
  clear() {
    this.body = null; this.expiresAt = 0;
    for (const panel of this.panels) { panel.target = null; panel.current = null; panel.mesh.visible = false; panel.dirty = true; }
  }
  setBody(body: BodyFrame, settings: FitSettings, expiresAt: number) {
    this.body = body; this.settings = settings; this.expiresAt = expiresAt;
    if (!this.profile) return "Load and prepare a garment.";
    let status = "";
    for (const panel of this.panels) {
      if (!panel.active) continue;
      const fit = fitMesh(this.profile, body, panel.geometry.attributes.uv.array, panel.geometry.index!.array, this.parts, settings, panel.region);
      if ("reason" in fit) {
        if (panel.region === "body") { this.clear(); return fit.reason; }
        panel.target = null; panel.current = null; panel.mesh.visible = false; continue;
      }
      panel.target = fit.vertices; panel.dirty = true;
      if (!panel.current) panel.current = fit.vertices.slice();
      if (panel.region === "body") status = fit.status;
      else if (fit.warpStrength < 0.85) status += panel.region === "collar" ? ". Collar warp limited; review the neckline curve" : `. ${panel.region === "sleeveLeft" ? "Image-left" : "Image-right"} sleeve warp limited; review its source seam/cuff`;
    }
    // Every panel must use exactly the same position for a shared source-grid vertex.
    // Independent safety limits may change each panel's proposal, but separate final
    // positions would tear a triangle that straddles a painted semantic boundary.
    const uv = this.panels[0].geometry.attributes.uv.array;
    const merged = this.panels[0].target?.slice();
    if (merged) {
      for (let i = 0; i < uv.length / 2; i++) {
        const selected = this.panels[this.vertexPanels?.regions[i] ?? 0]?.target ?? this.panels[0].target!;
        const weight = this.vertexPanels?.weights[i] ?? 1;
        for (let axis = 0; axis < 3; axis++) merged[i * 3 + axis] += (selected[i * 3 + axis] - merged[i * 3 + axis]) * weight;
      }
      for (const panel of this.panels) if (panel.target) {
        panel.target = merged;
        if (this.smoothingMs <= 0) panel.current = merged.slice();
      }
    }
    return status;
  }
  set wireframe(value: boolean) { this.panels.forEach((panel) => { panel.material.wireframe = value; panel.dirty = true; }); }
  get hasFit() { return this.panels[0].target !== null; }
  tick(timestamp: number) {
    const dt = this.lastTick ? Math.min(100, Math.max(0, timestamp - this.lastTick)) : 16; this.lastTick = timestamp;
    for (const panel of this.panels) {
      if (timestamp > this.expiresAt) panel.current = null;
      panel.mesh.visible = Boolean(panel.active && panel.target && panel.current && timestamp <= this.expiresAt);
      if (!panel.dirty || !panel.mesh.visible || !panel.current || !panel.target) continue;
      const blend = this.smoothingMs <= 0 ? 1 : 1 - Math.exp(-dt / this.smoothingMs), position = panel.geometry.attributes.position;
      let residual = 0;
      for (let i = 0; i < panel.current.length; i += 3) {
        for (let axis = 0; axis < 3; axis++) { const delta = panel.target[i + axis] - panel.current[i + axis]; residual = Math.max(residual, Math.abs(delta)); panel.current[i + axis] += delta * blend; }
        position.setXYZ(i / 3, panel.current[i] - 0.5, (0.5 - panel.current[i + 1]) * this.aspect, panel.current[i + 2]);
      }
      position.needsUpdate = true; panel.geometry.computeVertexNormals(); panel.dirty = this.smoothingMs > 0 && residual > 0.00001;
    }
    this.renderer.render(this.scene, this.camera);
  }
  regionImage(width: number, height: number): ImageData {
    if (this.regionCanvas.width !== width || this.regionCanvas.height !== height) { this.regionCanvas.width = width; this.regionCanvas.height = height; }
    const context = this.regionCanvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Could not compose garment occlusion regions.");
    const colorSpace = this.renderer.outputColorSpace;
    try {
      for (const panel of this.panels) panel.mesh.material = panel.regions;
      this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; this.renderer.render(this.scene, this.camera);
      context.clearRect(0, 0, width, height); context.drawImage(this.canvas, 0, 0, width, height);
      return context.getImageData(0, 0, width, height);
    } finally {
      for (const panel of this.panels) panel.mesh.material = panel.material;
      this.renderer.outputColorSpace = colorSpace; this.renderer.render(this.scene, this.camera);
    }
  }
  dispose() {
    this.colorTexture?.dispose(); this.regionTexture?.dispose();
    for (const panel of this.panels) { panel.alpha?.dispose(); panel.regions.dispose(); panel.material.dispose(); panel.geometry.dispose(); }
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.canvas.remove();
  }
}
