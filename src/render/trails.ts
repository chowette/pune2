import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Scene } from 'three/webgpu';
import type { ReadonlySimState, TrailSegment } from '../sim/types';
import { DEAD_GREY, DeathFade, deathGlow } from './fade';
import { TICK_RATE } from '../sim/constants';
import { headProgress, interpolatedHead } from './heads';
import { lookFeatures, type LookFeatures } from './look';
import { createTrailMaterial } from './materials';

function pieceLength(segment: TrailSegment): number {
  return Math.hypot(segment.to.x - segment.from.x, segment.to.y - segment.from.y);
}

/** A growable triangle list: committed slots are permanent, tip slots are rewritten each frame. */
interface Strip {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial | MeshStandardMaterial>;
  positions: Float32Array;
  committed: number;
  tip: number;
}

interface Batch extends Strip {
  /** Round stroke ends, kept apart from the ribbon; a child of `mesh` sharing its material. */
  caps: Strip;
  lastCommitted?: TrailSegment;
  lastTip?: TrailSegment;
}

const CLEAR_FADE_TICKS = Math.round(TICK_RATE / 2);
const CAP_TRIANGLES = 6;
// Batches are sized and drawn in slots of two triangles.
const SLOT_FLOATS = 18;
const CAP_SLOTS = CAP_TRIANGLES / 2;

/** Append completed ticks and rewrite only the current tip of each ribbon.
 * Join consecutive same-stroke pieces, never across wrap seams or clear batches. */
export class Trails {
  private readonly batches = new Map<number, Batch>();
  private readonly fading = new Map<number, Batch>();
  private readonly fadeGroup = new Group();
  private readonly clearMarks: number[] = [];
  private committedPrefix = 0;
  private seenTrails = 0;
  private round = -1;
  private tick = -1;
  private clearedBeforeTick = -1;
  private rollbackTick: number | undefined;
  private readonly flashes = new Map<number, number>();
  private readonly grey = new Color(DEAD_GREY);
  private amounts = new Map<number, number>();

  constructor(
    private readonly scene: Scene,
    private readonly features: LookFeatures = lookFeatures('neon', 'high'),
    private readonly fade = new DeathFade(),
  ) {
    this.fadeGroup.name = 'cleared-trails';
  }

  /** Forget predicted geometry, including when re-simulation catches up in one frame. */
  rollbackTo(tick: number): void {
    // Keep observed clear marks until update sees the corrected state. The target tick
    // alone does not tell us which Clears re-simulation will cross in the same frame.
    this.rollbackTick = Math.min(this.rollbackTick ?? tick, tick);
    this.resetGeometry(false);
  }

  update(state: ReadonlySimState, alpha = 1, previous = state): void {
    this.amounts = this.fade.update(state);
    const rollbackTick = this.rollbackTick;
    if (state.round !== this.round) this.clearMarks.length = 0;
    if (state.clearedBeforeTick !== this.clearedBeforeTick || state.round !== this.round || rollbackTick !== undefined) {
      const newest = this.clearMarks.at(-1);
      // A Clear on the target tick marks the next tick. A newer mark that
      // changed must not become the lower bound of the corrected fade.
      if (rollbackTick !== undefined && newest !== undefined &&
          newest > rollbackTick + 1 && newest !== state.clearedBeforeTick) {
        this.clearMarks.pop();
      }
      // Discard the restored mark and anything newer before recording the corrected mark.
      while (this.clearMarks.length && this.clearMarks.at(-1)! >= state.clearedBeforeTick) {
        this.clearMarks.pop();
      }
      if (state.clearedBeforeTick >= 0) this.clearMarks.push(state.clearedBeforeTick);
    }
    if (state.round !== this.round || state.tick < this.tick ||
        state.trails.length < this.seenTrails || state.clearedBeforeTick !== this.clearedBeforeTick) {
      this.resetGeometry(rollbackTick === undefined);
    }
    this.rollbackTick = undefined;
    this.round = state.round;
    this.tick = state.tick;
    this.clearedBeforeTick = state.clearedBeforeTick;
    this.seenTrails = state.trails.length;
    this.updateClearFade(state);
    for (const batch of this.batches.values()) {
      batch.tip = 0;
      batch.caps.tip = 0;
      delete batch.lastTip;
    }
    // Segments are appended in tick order. A tick's old tip slots become permanent here.
    for (; this.committedPrefix < state.trails.length; this.committedPrefix += 1) {
      const segment = state.trails[this.committedPrefix];
      if (segment.tick >= state.tick) break;
      if (segment.tick >= state.clearedBeforeTick) {
        this.write(segment, state.config.slots[segment.owner]?.color ?? '#ffffff');
      }
    }
    const tips: TrailSegment[] = [];
    for (let i = this.committedPrefix; i < state.trails.length; i += 1) {
      const segment = state.trails[i];
      if (segment.tick !== state.tick || segment.tick < state.clearedBeforeTick) break;
      tips.push(segment);
    }
    // Wrap-around ticks may hold several pieces per worm, so budget the head's path distance across them.
    const budgets = new Map<number, number>();
    for (const segment of tips) {
      const worm = state.worms.find((candidate) => candidate.slot === segment.owner);
      if (!worm) continue;
      const color = state.config.slots[segment.owner]?.color ?? '#ffffff';
      if (state.config.arenaMode !== 'wrap-around') {
        this.write(segment, color, true, this.projectedEnd(segment, interpolatedHead(previous, state, worm, alpha)));
        continue;
      }
      const progress = headProgress(previous, state, worm, alpha);
      if (progress === null) {
        this.write(segment, color, true);
        continue;
      }
      if (!budgets.has(segment.owner)) {
        // A gap ending mid-tick leaves only the end of the tick's path drawn.
        const drawn = tips.reduce((sum, tip) => tip.owner === segment.owner ? sum + pieceLength(tip) : sum, 0);
        const old = previous.worms.find((candidate) => candidate.slot === segment.owner);
        const delta = old ? worm.distance - old.distance : 0;
        const distance = delta > 0 ? delta : worm.speed / TICK_RATE;
        budgets.set(segment.owner, progress * distance - Math.max(0, distance - drawn));
      }
      const budget = budgets.get(segment.owner)!;
      const size = pieceLength(segment);
      this.write(segment, color, true, size === 0 ? 1 : Math.min(1, budget / size));
      budgets.set(segment.owner, budget - size);
    }
    for (const [owner, batch] of this.batches) {
      // The end of the newest stroke moves with the head, so its cap is redrawn like a tip.
      const last = batch.lastTip ?? batch.lastCommitted;
      if (last) this.cap(batch, last, 'end', true);
      const { mesh, committed, tip, caps } = batch;
      mesh.geometry.setDrawRange(0, (committed + tip) * 6);
      caps.mesh.geometry.setDrawRange(0, (caps.committed + caps.tip) * 6);
      const amount = this.amounts.get(owner) ?? 0;
      const material = mesh.material;
      material.color.set(state.config.slots[owner]?.color ?? '#ffffff').lerp(this.grey, amount);
      if (material instanceof MeshStandardMaterial) {
        material.emissive.copy(material.color);
        material.emissiveIntensity = 2 * deathGlow(amount);
      }
    }
  }

  private updateClearFade(state: ReadonlySimState): void {
    const age = state.tick + 1 - state.clearedBeforeTick;
    if (!this.features.effects || state.clearedBeforeTick < 0 || age >= CLEAR_FADE_TICKS) {
      this.releaseBatches(this.fading);
      this.fadeGroup.removeFromParent();
      return;
    }
    if (!this.fadeGroup.parent) {
      this.scene.add(this.fadeGroup);
      const previousMark = this.clearMarks.at(-2) ?? -1;
      for (const segment of state.trails) {
        if (segment.tick >= state.clearedBeforeTick) break;
        if (segment.tick >= previousMark) {
          this.write(segment, state.config.slots[segment.owner]?.color ?? '#ffffff', false, 1, this.fading);
        }
      }
      for (const batch of this.fading.values()) {
        if (batch.lastCommitted) this.cap(batch, batch.lastCommitted, 'end', false);
      }
    }
    const opacity = 1 - Math.max(0, age) / CLEAR_FADE_TICKS;
    for (const { mesh, committed, caps } of this.fading.values()) {
      mesh.geometry.setDrawRange(0, committed * 6);
      caps.mesh.geometry.setDrawRange(0, caps.committed * 6);
      mesh.material.opacity = opacity;
    }
  }

  /** Flash only an existing neon trail; timestamps are in milliseconds. */
  flash(owner: number, now: number): void {
    if (this.features.effects) this.flashes.set(owner, now);
  }

  updateFlashes(now: number): void {
    for (const [owner, start] of this.flashes) {
      const remaining = Math.max(0, Math.min(1, 1 - (now - start) / 400));
      const material = this.batches.get(owner)?.mesh.material;
      if (material instanceof MeshStandardMaterial) {
        material.emissiveIntensity = (2 + 5 * remaining) * deathGlow(this.amounts.get(owner) ?? 0);
      }
      if (remaining === 0) this.flashes.delete(owner);
    }
  }

  private setAttributes(geometry: BufferGeometry, positions: Float32Array): void {
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage));
    // Ribbons lie in the XY plane and face the camera and head lights.
    const normals = new Float32Array(positions.length);
    for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
    geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  }

  private createStrip(material: Batch['mesh']['material']): Strip {
    const mesh = new Mesh(new BufferGeometry(), material);
    mesh.frustumCulled = false;
    const strip = { mesh, positions: new Float32Array(SLOT_FLOATS * 64), committed: 0, tip: 0 };
    this.setAttributes(mesh.geometry, strip.positions);
    return strip;
  }

  /** Flat-wall pieces share one heading per tick, so the head's projection gives the clipped fraction. */
  private projectedEnd(segment: TrailSegment, head: { x: number; y: number }): number {
    const dx = segment.to.x - segment.from.x;
    const dy = segment.to.y - segment.from.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) return 1;
    return Math.min(1, ((head.x - segment.from.x) * dx + (head.y - segment.from.y) * dy) / lengthSquared);
  }

  private write(segment: TrailSegment, color: string, tip = false, end = 1, batches = this.batches): void {
    const dx = segment.to.x - segment.from.x;
    const dy = segment.to.y - segment.from.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0 || end <= 0) return;
    const a = segment.from;
    const bx = end === 1 ? segment.to.x : a.x + dx * end;
    const by = end === 1 ? segment.to.y : a.y + dy * end;
    let batch = batches.get(segment.owner);
    if (!batch) {
      const material = createTrailMaterial(color, this.features);
      batch = { ...this.createStrip(material), caps: this.createStrip(material) };
      batch.mesh.add(batch.caps.mesh);
      batches.set(segment.owner, batch);
      if (batches === this.fading) {
        material.transparent = true;
        material.depthWrite = false;
        this.fadeGroup.add(batch.mesh);
      } else {
        this.scene.add(batch.mesh);
      }
    }
    const previous = tip ? batch.lastTip ?? batch.lastCommitted : batch.lastCommitted;
    const pdx = previous ? previous.to.x - previous.from.x : 0;
    const pdy = previous ? previous.to.y - previous.from.y : 0;
    const join = previous && previous.stroke === segment.stroke &&
      previous.to.x === a.x && previous.to.y === a.y &&
      pdx * dy - pdy * dx !== 0;
    const written = { ...segment, to: { ...segment.to, x: bx, y: by } };
    // A new stroke closes the previous one and opens its own; wrap seams stay within one stroke.
    if (previous?.stroke !== segment.stroke) {
      if (previous) this.cap(batch, previous, 'end', tip);
      this.cap(batch, written, 'start', tip);
    }
    const next = this.reserve(batch, join ? 2 : 1, tip);
    const halfWidthPerUnit = segment.width / (2 * Math.sqrt(lengthSquared));
    const x = -dy * halfWidthPerUnit;
    const y = dx * halfWidthPerUnit;
    batch.positions.set([
      a.x + x, a.y + y, 0.1, a.x - x, a.y - y, 0.1, bx + x, by + y, 0.1,
      bx + x, by + y, 0.1, a.x - x, a.y - y, 0.1, bx - x, by - y, 0.1,
    ], next * SLOT_FLOATS);
    if (join && previous) {
      const previousScale = previous.width / (2 * Math.hypot(pdx, pdy));
      const px = -pdy * previousScale;
      const py = pdx * previousScale;
      // Wind both triangles toward the camera for either turn direction.
      const left = pdx * dy - pdy * dx > 0;
      const ux = left ? px : x;
      const uy = left ? py : y;
      const vx = left ? x : px;
      const vy = left ? y : py;
      // Two bevel triangles fill both sides, including differing adjacent widths.
      batch.positions.set([
        a.x, a.y, 0.1, a.x + ux, a.y + uy, 0.1, a.x + vx, a.y + vy, 0.1,
        a.x, a.y, 0.1, a.x - ux, a.y - uy, 0.1, a.x - vx, a.y - vy, 0.1,
      ], (next + 1) * SLOT_FLOATS);
    }
    if (tip) batch.lastTip = written;
    else batch.lastCommitted = written;
  }

  /** Claim `slots` at the end of the strip, growing its buffer if needed, and return the first one. */
  private reserve(strip: Strip, slots: number, tip: boolean): number {
    const next = strip.committed + strip.tip;
    const needed = (next + slots) * SLOT_FLOATS;
    if (needed > strip.positions.length) {
      const positions = new Float32Array(Math.max(strip.positions.length * 2, needed));
      positions.set(strip.positions);
      strip.positions = positions;
      // Replacing the geometry releases the old GPU buffer.
      const old = strip.mesh.geometry;
      strip.mesh.geometry = new BufferGeometry();
      this.setAttributes(strip.mesh.geometry, positions);
      old.dispose();
    }
    if (tip) strip.tip += slots;
    else strip.committed += slots;
    strip.mesh.geometry.getAttribute('position').needsUpdate = true;
    return next;
  }

  /** Half disc beyond a stroke end: collision rounds every trail end by half its width. */
  private cap(batch: Batch, segment: TrailSegment, side: 'start' | 'end', tip: boolean): void {
    const dx = segment.to.x - segment.from.x;
    const dy = segment.to.y - segment.from.y;
    const scale = (side === 'start' ? -1 : 1) * segment.width / (2 * Math.hypot(dx, dy));
    // (ux, uy) points out of the stroke with the length of the trail's half width.
    const ux = dx * scale;
    const uy = dy * scale;
    const center = side === 'start' ? segment.from : segment.to;
    const rim = (index: number) => {
      const angle = Math.PI * (index / CAP_TRIANGLES - 0.5);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return [center.x + ux * cos - uy * sin, center.y + uy * cos + ux * sin, 0.1];
    };
    const vertices: number[] = [];
    for (let i = 0; i < CAP_TRIANGLES; i += 1) vertices.push(center.x, center.y, 0.1, ...rim(i), ...rim(i + 1));
    const next = this.reserve(batch.caps, CAP_SLOTS, tip);
    batch.caps.positions.set(vertices, next * SLOT_FLOATS);
  }

  private releaseBatches(batches: Map<number, Batch>): void {
    for (const { mesh, caps } of batches.values()) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      caps.mesh.geometry.dispose();
      mesh.material.dispose();
    }
    batches.clear();
  }

  private resetGeometry(clearFlashes = true): void {
    this.releaseBatches(this.batches);
    this.releaseBatches(this.fading);
    this.fadeGroup.removeFromParent();
    if (clearFlashes) this.flashes.clear();
    this.committedPrefix = 0;
    this.seenTrails = 0;
  }

  reset(): void {
    this.resetGeometry();
    this.clearMarks.length = 0;
    this.rollbackTick = undefined;
    this.round = this.tick = this.clearedBeforeTick = -1;
  }

  dispose(): void {
    this.reset();
    this.amounts.clear();
  }
}
