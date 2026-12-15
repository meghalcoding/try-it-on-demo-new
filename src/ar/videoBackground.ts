export interface BackgroundCoverTransform {
  readonly repeatX: number
  readonly repeatY: number
  readonly offsetX: number
  readonly offsetY: number
}

/**
 * Texture repeat/offset that reproduce CSS `object-fit: cover;
 * object-position: center` (and optionally `transform: scaleX(-1)`) for a
 * full-screen background quad, so the video drawn into the WebGL canvas
 * lands on exactly the same pixels as the <video> element would.
 *
 * Texture coordinates are u' = u * repeat + offset. Mirroring uses a negative
 * repeat: u' = (left + width) - u * width.
 */
export function computeBackgroundCoverTransform(
  surfaceWidth: number,
  surfaceHeight: number,
  videoWidth: number,
  videoHeight: number,
  mirrored: boolean,
): BackgroundCoverTransform {
  if (!(surfaceWidth > 0) || !(surfaceHeight > 0) || !(videoWidth > 0) || !(videoHeight > 0)) {
    return { repeatX: mirrored ? -1 : 1, repeatY: 1, offsetX: mirrored ? 1 : 0, offsetY: 0 }
  }

  const surfaceAspect = surfaceWidth / surfaceHeight
  const videoAspect = videoWidth / videoHeight

  // Fraction of the video visible on each axis after cover-cropping.
  const visibleX = videoAspect > surfaceAspect ? surfaceAspect / videoAspect : 1
  const visibleY = videoAspect > surfaceAspect ? 1 : videoAspect / surfaceAspect

  const left = (1 - visibleX) / 2
  const bottom = (1 - visibleY) / 2

  return mirrored
    ? { repeatX: -visibleX, repeatY: visibleY, offsetX: left + visibleX, offsetY: bottom }
    : { repeatX: visibleX, repeatY: visibleY, offsetX: left, offsetY: bottom }
}
