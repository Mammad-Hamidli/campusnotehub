/**
 * Clamps pan offsets so the cropped image always covers the crop frame.
 */
export function clampCropOffset(
  offset: { x: number; y: number },
  imgSize: { width: number; height: number },
  frameSize: { width: number; height: number },
  zoom: number,
): { x: number; y: number } {
  if (imgSize.width <= 0 || imgSize.height <= 0) return { x: 0, y: 0 };
  const baseScale = Math.max(frameSize.width / imgSize.width, frameSize.height / imgSize.height);
  const drawnW = imgSize.width * baseScale * zoom;
  const drawnH = imgSize.height * baseScale * zoom;
  const maxX = Math.max(0, (drawnW - frameSize.width) / 2);
  const maxY = Math.max(0, (drawnH - frameSize.height) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, offset.x)),
    y: Math.min(maxY, Math.max(-maxY, offset.y)),
  };
}
