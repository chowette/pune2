import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync('index.html', 'utf8');
const asset = (path: string) => resolve('assets', path);

describe('installable page', () => {
  it('links the manifest and Apple icon to public assets', () => {
    expect(page).toContain('viewport-fit=cover');
    expect(page).toMatch(/name="theme-color"/);
    expect(page).toMatch(/name="apple-mobile-web-app-capable" content="yes"/);
    expect(page).toMatch(/name="apple-mobile-web-app-status-bar-style"/);
    for (const rel of ['manifest', 'apple-touch-icon']) {
      const href = page.match(new RegExp(`rel="${rel}" href="([^"]+)"`))?.[1];
      expect(href).toBeDefined();
      expect(existsSync(asset(href!))).toBe(true);
    }
  });

  it('has a relative fullscreen manifest with icons at their stated sizes', () => {
    const manifest = JSON.parse(readFileSync(asset('manifest.webmanifest'), 'utf8')) as {
      name: string; short_name: string; start_url: string; scope: string; display: string;
      theme_color: string; background_color: string; icons: { src: string; sizes: string; type: string }[];
    };
    expect(manifest).toMatchObject({
      name: 'Pune 2', short_name: 'Pune 2', start_url: './', scope: './',
      display: 'fullscreen', theme_color: '#111a24', background_color: '#111a24',
    });
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['any', '192x192', '512x512']);
    for (const icon of manifest.icons) expect(existsSync(asset(icon.src))).toBe(true);
    for (const size of [180, 192, 512]) {
      const png = readFileSync(asset(`icons/worm-${size}.png`));
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
  });
});
