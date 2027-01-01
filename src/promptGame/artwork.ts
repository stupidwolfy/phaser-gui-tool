import { decodeImage } from '../core/assets';
import { runActorBox, runArtworkRoles, type RunArtwork, type RunArtworkRole, type RunProfile } from '../core/padRun';
import { newId, type ImageAsset } from '../core/schema';
import type { RunGenre } from './protocol';

/** Arcade sizes sprite bodies from their textures. Fit the image inside the
 * existing actor box, with transparent padding, so art never changes a hitbox. */
export async function fitRunArtwork(source: RunArtwork, genre: RunGenre, profile: RunProfile): Promise<RunArtwork> {
  const fitted: RunArtwork = {};
  const byPixels = new Map<string, ImageAsset>();
  for (const role of Object.keys(runArtworkRoles) as RunArtworkRole[]) {
    const asset = source[role];
    if (!asset) continue;
    const { width, height } = runActorBox(genre, role, !!(profile.winScore || profile.loseAtZero));
    const image = await decodeImage(asset.dataUrl, false);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser could not prepare the sprite images.');
    const scale = Math.min(width / asset.width, height / asset.height);
    const w = Math.max(1, Math.round(asset.width * scale));
    const h = Math.max(1, Math.round(asset.height * scale));
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, Math.floor((width - w) / 2), Math.floor((height - h) / 2), w, h);
    const dataUrl = canvas.toDataURL('image/png');
    const shared = byPixels.get(dataUrl) ?? { ...asset, id: newId(), dataUrl, width, height };
    byPixels.set(dataUrl, shared);
    fitted[role] = shared;
  }
  return fitted;
}
