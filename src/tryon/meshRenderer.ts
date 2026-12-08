import * as THREE from "three";
import { fitMesh } from "./meshFit";
import { DEFAULT_FIT, type BodyFrame, type FitSettings, type GarmentProfile } from "./schema";

export class GarmentMeshRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -10, 10);
  private geometry = new THREE.PlaneGeometry(1, 1, 40, 48);
  private material = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthTest: false });
  private mesh = new THREE.Mesh(this.geometry, this.material);
  private target: Float32Array | null = null;
  private current: Float32Array | null = null;
  private profile: GarmentProfile | null = null;
  private parts?: Uint8ClampedArray;
  private body: BodyFrame | null = null;
  private settings = DEFAULT_FIT;
  private expiresAt = 0;
  private lastTick = 0;
  smoothingMs = 70;
  constructor(mount: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0, 0);
    this.canvas = this.renderer.domElement;
    Object.assign(this.canvas.style, { width: "100%", height: "100%", display: "block" });
    mount.appendChild(this.canvas);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
    this.camera.position.z = 2;
    this.resize(640, 480);
  }
  resize(width: number, height: number) { this.renderer.setSize(width, height, false); }
  setGarment(profile: GarmentProfile, rgba: Uint8ClampedArray, parts?: Uint8ClampedArray) {
    this.material.map?.dispose();
    const texture = new THREE.DataTexture(rgba, profile.image.width, profile.image.height, THREE.RGBAFormat);
    texture.flipY = true;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    this.material.map = texture;
    this.material.needsUpdate = true;
    this.profile = profile; this.parts = parts;
    this.target = null; this.current = null;
    this.mesh.visible = false;
    if (this.body) this.setBody(this.body, this.settings, this.expiresAt);
  }
  clear() { this.body = null; this.target = null; this.current = null; this.mesh.visible = false; this.expiresAt = 0; }
  setBody(body: BodyFrame, settings: FitSettings, expiresAt: number) {
    this.body = body; this.settings = settings; this.expiresAt = expiresAt;
    if (!this.profile) return "Load and prepare a garment.";
    const fit = fitMesh(this.profile, body, this.geometry.attributes.uv.array, this.geometry.index!.array, this.parts, settings);
    if ("reason" in fit) { this.target = null; this.current = null; this.mesh.visible = false; return fit.reason; }
    this.target = fit.vertices;
    if (!this.current) this.current = fit.vertices.slice();
    return fit.status;
  }
  set wireframe(value: boolean) { this.material.wireframe = value; }
  get hasFit() { return this.target !== null; }
  tick(timestamp: number) {
    const dt = this.lastTick ? Math.min(100, Math.max(0, timestamp - this.lastTick)) : 16;
    this.lastTick = timestamp;
    if (timestamp > this.expiresAt) this.current = null;
    this.mesh.visible = Boolean(this.target && this.current && timestamp <= this.expiresAt);
    if (this.mesh.visible && this.current && this.target) {
      const blend = this.smoothingMs <= 0 ? 1 : 1 - Math.exp(-dt / this.smoothingMs);
      const position = this.geometry.attributes.position;
      for (let i = 0; i < this.current.length; i += 3) {
        this.current[i] += (this.target[i] - this.current[i]) * blend;
        this.current[i + 1] += (this.target[i + 1] - this.current[i + 1]) * blend;
        position.setXYZ(i / 3, this.current[i] - 0.5, 0.5 - this.current[i + 1], 0);
      }
      position.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.material.map?.dispose(); this.material.dispose(); this.geometry.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.canvas.remove();
  }
}
