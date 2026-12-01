export type MediaInput = 'camera' | 'microphone';

export function getMediaAccessError(error: unknown, input: MediaInput): string {
  const label = input === 'camera' ? 'Camera' : 'Microphone';
  const name = error instanceof DOMException ? error.name : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return `${label} permission was denied. Allow access in your browser or device settings, then try again.`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `No ${input} was found. Connect or enable a ${input} and try again.`;
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `The ${input} is busy or unavailable. Close other apps using it and try again.`;
  }
  if (name === 'SecurityError') {
    return `${label} access is blocked by browser security settings. Open IntelliCross over HTTPS and try again.`;
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return `This browser cannot use the requested ${input} settings. Try another device or browser.`;
  }
  return `Could not start the ${input}. Check browser permissions and device availability, then try again.`;
}

export function getMediaUnavailableMessage(input: MediaInput, secureContext: boolean): string {
  if (!secureContext) {
    return `${input === 'camera' ? 'Camera' : 'Microphone'} access requires HTTPS. Open the public secure link and try again.`;
  }
  return `This browser does not support ${input} capture. Try a current version of Chrome, Edge, Firefox, or Safari.`;
}