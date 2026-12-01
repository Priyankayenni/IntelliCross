import { describe, expect, it } from 'vitest';
import { getMediaAccessError, getMediaUnavailableMessage } from '../mediaAccess';

describe('media access messages', () => {
  it('distinguishes denied permissions from missing devices', () => {
    expect(getMediaAccessError(new DOMException('', 'NotAllowedError'), 'camera')).toContain('permission was denied');
    expect(getMediaAccessError(new DOMException('', 'NotFoundError'), 'microphone')).toContain('No microphone was found');
  });

  it('explains HTTPS and unsupported browser requirements', () => {
    expect(getMediaUnavailableMessage('camera', false)).toContain('requires HTTPS');
    expect(getMediaUnavailableMessage('microphone', true)).toContain('does not support microphone capture');
  });
});