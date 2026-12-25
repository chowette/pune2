import { Color, Mesh, MeshBasicMaterial, MeshStandardMaterial, PointLight, Scene } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createFixture } from '../../dev/fixtures';
import { DEAD_GREY, DEATH_FADE_MS, DEATH_GREY_MIX, DeathFade, deathGlow } from '../../src/render/fade';
import { Heads } from '../../src/render/heads';
import { lookFeatures } from '../../src/render/look';
import { Trails } from '../../src/render/trails';

describe('death fade', () => {
  it('starts on the first rendered death, clamps, resets on revival and forgets absent slots', () => {
    let now = 100;
    const fade = new DeathFade(() => now);
    const state = createFixture();
    expect(fade.update(state).get(0)).toBe(0);
    state.worms[0].alive = false;
    now = 5000;
    expect(fade.update(state).get(0)).toBe(0);
    now -= 100;
    expect(fade.update(state).get(0)).toBe(0);
    now = 5000 + 750;
    expect(fade.update(state).get(0)).toBe(0.325);
    now = 5000 + 1500;
    expect(fade.update(state).get(0)).toBe(0.65);
    now += 1500;
    expect(fade.update(state).get(0)).toBe(0.65);
    state.worms[0].alive = true;
    expect(fade.update(state).get(0)).toBe(0);
    state.worms[0].alive = false;
    expect(fade.update(state).get(0)).toBe(0);
    const removed = state.worms.shift()!;
    fade.update(state);
    now += 1000;
    state.worms.unshift(removed);
    expect(fade.update(state).get(0)).toBe(0);
  });

  for (const look of ['neon', 'oldschool'] as const) {
    it(`fades heads and trails together in ${look}, including rollback and a new round`, () => {
      let now = 100;
      const state = createFixture();
      const features = lookFeatures(look, 'high');
      const headScene = new Scene();
      const trailScene = new Scene();
      const fade = new DeathFade(() => now);
      const heads = new Heads(headScene, features, fade);
      const trails = new Trails(trailScene, features, fade);
      const render = () => {
        trails.update(state);
        heads.update(state, state, 1);
        trails.updateFlashes(now);
      };
      const head = () => headScene.children[0] as Mesh<never, MeshBasicMaterial>;
      const trail = () => trailScene.children[0] as Mesh<never, MeshBasicMaterial | MeshStandardMaterial>;
      const otherHead = () => headScene.children[1] as Mesh<never, MeshBasicMaterial>;
      const otherTrail = () => trailScene.children[1] as Mesh<never, MeshBasicMaterial | MeshStandardMaterial>;
      const original = new Color(state.config.slots[0].color);
      const other = new Color(state.config.slots[1].color);
      const grey = new Color(DEAD_GREY);
      const colorIs = (actual: Color, expected: Color) => {
        expect(actual.r).toBeCloseTo(expected.r);
        expect(actual.g).toBeCloseTo(expected.g);
        expect(actual.b).toBeCloseTo(expected.b);
      };

      render();
      state.worms[0].alive = false;
      render();
      colorIs(head().material.color, original);
      colorIs(trail().material.color, original);
      now += DEATH_FADE_MS / 2;
      render();
      const halfway = original.clone().lerp(grey, 0.325);
      const final = original.clone().lerp(grey, 0.65);
      colorIs(head().material.color, halfway);
      colorIs(trail().material.color, halfway);
      colorIs(otherHead().material.color, other);
      colorIs(otherTrail().material.color, other);
      if (look === 'neon') {
        const material = trail().material as MeshStandardMaterial;
        colorIs(material.emissive, halfway);
        expect(material.emissiveIntensity).toBeLessThan(2);
        const light = head().getObjectByName('head-light') as PointLight;
        colorIs(light.color, halfway);
        expect(light.intensity).toBeLessThan(150);
      } else {
        expect(trail().material).toBeInstanceOf(MeshBasicMaterial);
        expect(head().getObjectByName('head-light')).toBeUndefined();
        expect('emissive' in trail().material).toBe(false);
      }

      now += DEATH_FADE_MS / 2;
      render();
      colorIs(head().material.color, final);
      colorIs(trail().material.color, final);
      if (look === 'neon') {
        const material = trail().material as MeshStandardMaterial;
        const light = head().getObjectByName('head-light') as PointLight;
        expect(material.emissiveIntensity).toBeCloseTo(2 * deathGlow(0.65));
        expect(light.intensity).toBeCloseTo(150 * deathGlow(0.65));
      }
      now += DEATH_FADE_MS;
      render();
      colorIs(head().material.color, final);
      colorIs(trail().material.color, final);

      state.worms[0].alive = true;
      render();
      colorIs(head().material.color, original);
      colorIs(trail().material.color, original);
      state.worms[0].alive = false;
      render();
      now += DEATH_FADE_MS / 2;
      // Rebuilding trail geometry after rollback must not restart the fade.
      state.tick -= 1;
      render();
      colorIs(trail().material.color, halfway);
      state.round += 1;
      state.worms[0].alive = true;
      render();
      colorIs(head().material.color, original);
      colorIs(trail().material.color, original);
      heads.dispose();
      trails.dispose();
    });

    const nextLook = look === 'neon' ? 'oldschool' : 'neon';
    it.each([
      { phase: 'halfway through the fade', elapsed: DEATH_FADE_MS / 2, amount: 0.325 },
      { phase: 'after the fade', elapsed: DEATH_FADE_MS + 100, amount: 0.65 },
    ])(`keeps the fade on the first frame switching ${look} → ${nextLook} $phase`, ({ elapsed, amount }) => {
      let now = 100;
      const state = createFixture();
      const fade = new DeathFade(() => now);
      const original = new Color(state.config.slots[0].color);
      const expected = original.clone().lerp(new Color(DEAD_GREY), amount).getHexString();
      state.worms[0].alive = false;

      function build(sceneLook: typeof look) {
        const features = lookFeatures(sceneLook, 'high');
        const headScene = new Scene();
        const trailScene = new Scene();
        const heads = new Heads(headScene, features, fade);
        const trails = new Trails(trailScene, features, fade);
        return {
          render() {
            trails.update(state);
            heads.update(state, state, 1);
            return [headScene, trailScene].map((scene) =>
              (scene.children[0] as Mesh<never, MeshBasicMaterial | MeshStandardMaterial>).material.color.getHexString(),
            );
          },
          dispose() {
            trails.dispose();
            heads.dispose();
          },
        };
      }

      const before = build(look);
      before.render();
      now += elapsed;
      expect(before.render()).toEqual([expected, expected]);
      before.dispose();

      const after = build(nextLook);
      expect(after.render()).toEqual([expected, expected]);
      state.round += 1;
      // A death first seen in the new round starts from its slot color.
      const slotColor = original.getHexString();
      expect(after.render()).toEqual([slotColor, slotColor]);
      after.dispose();
    });
  }

  it('preserves the neon death flash while dimming it with the fade', () => {
    let now = 100;
    const state = createFixture();
    const scene = new Scene();
    const trails = new Trails(scene, lookFeatures('neon', 'high'), new DeathFade(() => now));
    state.worms[0].alive = false;
    trails.update(state);
    const material = (scene.children[0] as Mesh<never, MeshStandardMaterial>).material;
    trails.flash(0, now);
    trails.updateFlashes(now);
    expect(material.emissiveIntensity).toBe(7);
    now += 200;
    trails.update(state);
    trails.updateFlashes(now);
    expect(material.emissiveIntensity).toBeCloseTo(4.5 * deathGlow(DEATH_GREY_MIX * 200 / DEATH_FADE_MS));
    now += DEATH_FADE_MS;
    trails.update(state);
    trails.updateFlashes(now);
    expect(material.emissiveIntensity).toBeCloseTo(2 * deathGlow(DEATH_GREY_MIX));
    const mixed = new Color(state.config.slots[0].color).lerp(new Color(DEAD_GREY), DEATH_GREY_MIX);
    expect(material.emissive.getHexString()).toBe(mixed.getHexString());
    trails.dispose();
  });
});
