import { describe, expect, it } from 'vitest';
import { formPictureType } from '../../../src/ui/images';

describe('client API v2 pictures', () => {
  it('uses the stored type for form pictures, with name fallback for migrated files', () => {
    expect(formPictureType({ name: 'a.png', content_type: 'image/jpeg; charset=x' })).toBe('image/jpeg');
    expect(formPictureType({ name: 'a.svg', content_type: 'image/svg+xml' })).toBeNull();
    expect(formPictureType({ name: 'a.png', content_type: 'text/html' })).toBeNull();
    // From before the cut-over: served as octet-stream, typed by name.
    expect(formPictureType({ name: 'cover.jpg', content_type: 'application/octet-stream' })).toBe('image/jpeg');
  });
});
