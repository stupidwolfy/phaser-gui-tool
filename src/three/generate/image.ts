const imageSide = 512;

export async function prepareImage(file: File) {
  if (file.size > 16 * 1024 * 1024) throw new Error('Choose a PNG cutout smaller than 16 MiB.');
  const header = new DataView(await file.slice(0, 24).arrayBuffer());
  if (header.byteLength < 24 || header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a || header.getUint32(12) !== 0x49484452) {
    throw new Error('Choose a PNG with a transparent background.');
  }
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (!width || !height || width > 4096 || height > 4096) {
    throw new Error('Use a PNG up to 4096 pixels on each side.');
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Could not decode this PNG.');
  });
  try {
    const source = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    source.drawImage(bitmap, 0, 0);
    const rgba = source.getImageData(0, 0, width, height).data;
    let left = width, right = -1, top = height, bottom = -1;
    let hasBackground = false;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const alpha = rgba[(y * width + x) * 4 + 3];
        if (alpha === 0) hasBackground = true;
        if (!alpha) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    if (!hasBackground || right < left) throw new Error('Choose a PNG cutout with a visible subject and transparent background.');
    const contentWidth = right - left + 1;
    const contentHeight = bottom - top + 1;
    const scale = imageSide * 0.85 / Math.max(contentWidth, contentHeight);
    const w = contentWidth * scale;
    const h = contentHeight * scale;
    const canvas = new OffscreenCanvas(imageSide, imageSide).getContext('2d', { willReadFrequently: true })!;
    canvas.imageSmoothingQuality = 'high';
    canvas.drawImage(bitmap, left, top, contentWidth, contentHeight, (imageSide - w) / 2, (imageSide - h) / 2, w, h);
    const data = canvas.getImageData(0, 0, imageSide, imageSide).data;
    const pixels = imageSide * imageSide;
    const rgb = new Float32Array(pixels * 3);
    for (let i = 0; i < pixels; i += 1) {
      const alpha = data[i * 4 + 3] / 255;
      for (let channel = 0; channel < 3; channel += 1) {
        rgb[channel * pixels + i] = data[i * 4 + channel] / 255 * alpha + 0.5 * (1 - alpha);
      }
    }
    return rgb;
  } finally {
    bitmap.close();
  }
}
